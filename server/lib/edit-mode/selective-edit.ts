import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { now, uid, withTransaction, type TxClient } from '../../db.ts';
import { sha256Canonical } from '../canonical-hash.ts';
import { HAS_FFMPEG, ffmpeg, sha256File } from '../media.ts';
import { masterVideo } from '../engine.ts';
import { runStrictMediaQa } from '../qa-verifier.ts';
import { getStorageProvider } from '../storage/index.ts';
import { CLOUD_RENDER_WORKER_CONFIGURED, RENDERING_UNAVAILABLE_MESSAGE } from '../render-capability.ts';
import { PLATFORM_EXPORT_CONFIGS, type SocialPlatformId } from '../create-mode/timeline-exports.ts';
import { resolveAssetToLocalPath } from './footage-intelligence.ts';
import { compileAndApproveManifestTx, resolutionForAspectRatio, type EditStoryboardHierarchy } from './director-storyboard.ts';
import { executeApprovedEditJob } from './editing-engine.ts';
import { executeBoundedEditAgentTx } from './agents.ts';
import { compileEditDependencyGraph, computeDagInvalidationDiff } from './edit-dag.ts';
import { buildPlatformExportFilterComplex } from './worker-reliability.ts';

export interface SelectionTarget {
  sceneIds?: string[];
  clipIds?: string[];
  trackIds?: string[];
  timeRangeSec?: { start: number; end: number } | null;
  playheadSec?: number | null;
  lockedClipIds?: string[];
}

function parseJ<T>(v: unknown, fb: T): T {
  if (v === null || v === undefined) return fb;
  if (typeof v === 'string') {
    try { return JSON.parse(v || JSON.stringify(fb)) as T; } catch { return fb; }
  }
  return v as T;
}

export function validateSelectionCompatibility(selection: SelectionTarget, clips: any[]): string[] {
  const conflicts: string[] = [];
  if (selection.timeRangeSec) {
    if (selection.timeRangeSec.end <= selection.timeRangeSec.start) {
      conflicts.push('Selected time range end must be greater than start.');
    }
  }
  const seen = new Set<string>();
  const lockedSet = new Set(selection.lockedClipIds || []);
  for (const cid of selection.clipIds || []) {
    if (seen.has(cid)) continue;
    seen.add(cid);
    if (lockedSet.has(cid)) {
      conflicts.push(`Clip ${cid} is locked and cannot be edited simultaneously.`);
    }
    if (!clips.some((c) => c.id === cid)) {
      conflicts.push(`Selected clip ${cid} does not exist on active timeline revision.`);
    }
  }
  return conflicts;
}

/**
 * Resolves targeted timeline clip IDs either from explicit Timeline selection (single/multi-clip,
 * scene, track, or time range) or from natural-language temporal references ("first 20 seconds",
 * "ending", "around 01:35", "shot 2", or whole timeline when no selection exists).
 */
export function resolveTargetClipsFromInstruction(
  selection: SelectionTarget,
  clips: any[],
  instruction: string,
): { targetClipIds: string[]; resolutionReason: string } {
  if (selection.clipIds && selection.clipIds.length > 0) {
    return {
      targetClipIds: Array.from(new Set(selection.clipIds)),
      resolutionReason: `Explicit clip selection (${selection.clipIds.length} clip(s))`,
    };
  }
  if (selection.sceneIds && selection.sceneIds.length > 0) {
    const scSet = new Set(selection.sceneIds);
    return {
      targetClipIds: clips.filter((c) => scSet.has(c.sceneId)).map((c) => c.id),
      resolutionReason: `Selected scene(s)`,
    };
  }
  if (selection.timeRangeSec) {
    const startMs = selection.timeRangeSec.start * 1000;
    const endMs = selection.timeRangeSec.end * 1000;
    return {
      targetClipIds: clips.filter((c) => c.timelineEndMs > startMs && c.timelineStartMs < endMs).map((c) => c.id),
      resolutionReason: `Selected time range ${selection.timeRangeSec.start.toFixed(1)}s–${selection.timeRangeSec.end.toFixed(1)}s`,
    };
  }
  if (selection.trackIds && selection.trackIds.length > 0) {
    if (selection.trackIds.includes('trk_v2_broll')) {
      const bClips = clips.filter((c) => Boolean(c.brollOverlayAssetId));
      if (bClips.length > 0) {
        return { targetClipIds: bClips.map((c) => c.id), resolutionReason: 'Selected B-roll track (V2)' };
      }
    }
    return { targetClipIds: clips.map((c) => c.id), resolutionReason: `Selected track(s): ${selection.trackIds.join(', ')}` };
  }

  // Natural-language targeting without explicit UI selection (EDITMODE §19.3)
  const lower = instruction.toLowerCase();
  const totalDurMs = clips.reduce((mx, c) => Math.max(mx, Number(c.timelineEndMs ?? 0)), 0);

  const firstSecMatch = lower.match(/\b(?:first|opening)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);
  if (firstSecMatch) {
    const capMs = Number(firstSecMatch[1]) * 1000;
    const hits = clips.filter((c) => Number(c.timelineStartMs ?? 0) < capMs).map((c) => c.id);
    if (hits.length > 0) return { targetClipIds: hits, resolutionReason: `Opening ${firstSecMatch[1]}s` };
  }
  if (/\b(?:opening|intro|hook)\b/.test(lower) && clips.length > 0) {
    return { targetClipIds: [clips[0].id], resolutionReason: 'Opening clip / hook' };
  }

  const lastSecMatch = lower.match(/\b(?:last|final)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);
  if (lastSecMatch && totalDurMs > 0) {
    const startMs = Math.max(0, totalDurMs - Number(lastSecMatch[1]) * 1000);
    const hits = clips.filter((c) => Number(c.timelineEndMs ?? 0) > startMs).map((c) => c.id);
    if (hits.length > 0) return { targetClipIds: hits, resolutionReason: `Final ${lastSecMatch[1]}s` };
  }
  if (/\b(?:ending|outro|conclusion)\b/.test(lower) && clips.length > 0) {
    return { targetClipIds: [clips[clips.length - 1].id], resolutionReason: 'Ending segment' };
  }

  const tcMatch = lower.match(/\b(\d{1,2}):(\d{2})\b/) || lower.match(/\b(?:around|at)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);
  if (tcMatch) {
    const targetMs = tcMatch[2] !== undefined ? (Number(tcMatch[1]) * 60 + Number(tcMatch[2])) * 1000 : Number(tcMatch[1]) * 1000;
    const hit = clips.find((c) => targetMs >= Number(c.timelineStartMs ?? 0) && targetMs <= Number(c.timelineEndMs ?? 0));
    if (hit) return { targetClipIds: [hit.id], resolutionReason: `Clip spanning ${Math.round(targetMs / 1000)}s` };
  }

  const shotMatch = lower.match(/\b(?:shot|clip)\s*#?(\d+)\b/);
  if (shotMatch) {
    const num = Number(shotMatch[1]);
    const hit = clips.find((c) => Number(c.shotOrder ?? 0) === num) || clips[num - 1];
    if (hit) return { targetClipIds: [hit.id], resolutionReason: `Shot #${num}` };
  }

  if (/\b(?:repeated b-?roll|replace b-?roll)\b/.test(lower)) {
    const seenB = new Set<string>();
    const dupClips: string[] = [];
    for (const c of clips) {
      if (c.brollOverlayAssetId) {
        if (seenB.has(c.brollOverlayAssetId)) dupClips.push(c.id);
        seenB.add(c.brollOverlayAssetId);
      }
    }
    if (dupClips.length > 0) return { targetClipIds: dupClips, resolutionReason: 'Repeated B-roll segments' };
  }

  return { targetClipIds: clips.map((c) => c.id), resolutionReason: 'Full timeline sequence' };
}

export async function createEditProposalTx(
  tx: TxClient,
  params: {
    userId: string;
    timelineId: string;
    instruction: string;
    selection: SelectionTarget;
  },
) {
  const tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE id = ? AND user_id = ?`, [params.timelineId, params.userId]);
  if (!tl || !tl.current_revision_id) {
    throw Object.assign(new Error('Timeline or current revision not found'), { status: 404 });
  }
  const rev = await tx.get<any>(`SELECT * FROM em_timeline_revisions WHERE id = ? AND user_id = ?`, [tl.current_revision_id, params.userId]);
  if (!rev) throw Object.assign(new Error('Active timeline revision not found'), { status: 404 });

  const clips = parseJ<any[]>(rev.clips_json, []);
  const captions = parseJ<any[]>(rev.captions_json, []);
  const conflicts = validateSelectionCompatibility(params.selection, clips);
  if (conflicts.length > 0) {
    throw Object.assign(new Error(conflicts.join(' ')), { status: 409, code: 'INCOMPATIBLE_SELECTION' });
  }

  const { targetClipIds, resolutionReason } = resolveTargetClipsFromInstruction(params.selection, clips, params.instruction);

  if (targetClipIds.length === 0) {
    throw Object.assign(new Error('Selection did not match any timeline clips or segments.'), { status: 400 });
  }

  const instr = params.instruction.trim();
  const lower = instr.toLowerCase();
  const forwardOps: Array<Record<string, unknown>> = [];
  const inverseOps: Array<Record<string, unknown>> = [];
  const warnings: string[] = [];

  // Fetch alternative best-take & B-roll candidates if swap requested
  const bestSeg = await tx.get<any>(
    `SELECT s.*, a.original_name FROM em_media_segments s JOIN project_assets a ON a.id = s.asset_id
     WHERE s.project_id = ? AND s.user_id = ? AND s.is_best_take = true ORDER BY s.quality_score DESC LIMIT 1`,
    [tl.project_id, params.userId],
  );
  const altBrolls = await tx.all<any>(
    `SELECT asset_id FROM em_project_media WHERE project_id = ? AND user_id = ? AND media_role IN ('b_roll', 'image_graphic') ORDER BY created_at DESC LIMIT 8`,
    [tl.project_id, params.userId],
  );

  for (const cid of targetClipIds) {
    const clip = clips.find((c) => c.id === cid);
    if (!clip) continue;
    const cap = captions.find((ca) => ca.shotId === cid);

    if (/(?:faster|speed up|punchier|quicker)/i.test(lower)) {
      const nextSpeed = Math.min(2.0, Number(((clip.speedFactor || 1) * 1.25).toFixed(2)));
      forwardOps.push({ type: 'set_speed', clipId: cid, speedFactor: nextSpeed });
      inverseOps.push({ type: 'set_speed', clipId: cid, speedFactor: clip.speedFactor || 1.0 });
    } else if (/(?:slower|slow down)/i.test(lower)) {
      const nextSpeed = Math.max(0.5, Number(((clip.speedFactor || 1) * 0.8).toFixed(2)));
      forwardOps.push({ type: 'set_speed', clipId: cid, speedFactor: nextSpeed });
      inverseOps.push({ type: 'set_speed', clipId: cid, speedFactor: clip.speedFactor || 1.0 });
    } else if (/(?:trim|shorten|tighten|cut pause|remove silence)/i.test(lower)) {
      const dur = clip.outSec - clip.inSec;
      const newOut = Number((clip.inSec + Math.max(0.5, dur * 0.7)).toFixed(3));
      forwardOps.push({ type: 'trim_clip', clipId: cid, inSec: clip.inSec, outSec: newOut });
      inverseOps.push({ type: 'trim_clip', clipId: cid, inSec: clip.inSec, outSec: clip.outSec });
    } else if (/(?:crossfade|slide transition|wipe transition|hard cut)/i.test(lower)) {
      const nextTr = /crossfade/i.test(lower) ? 'crossfade' : /slide/i.test(lower) ? 'slide' : /wipe/i.test(lower) ? 'wipe' : 'cut';
      forwardOps.push({ type: 'set_transition', clipId: cid, transition: nextTr });
      inverseOps.push({ type: 'set_transition', clipId: cid, transition: clip.transition || 'cut' });
    } else if (/(?:zoom\s*in|zoom\s*out|pan\s*left|pan\s*right|static camera)/i.test(lower)) {
      const nextCam = /zoom\s*in/i.test(lower)
        ? 'zoom_in'
        : /zoom\s*out/i.test(lower)
          ? 'zoom_out'
          : /pan\s*left/i.test(lower)
            ? 'pan_left'
            : /pan\s*right/i.test(lower)
              ? 'pan_right'
              : 'static';
      forwardOps.push({ type: 'set_camera_motion', clipId: cid, cameraMotion: nextCam });
      inverseOps.push({ type: 'set_camera_motion', clipId: cid, cameraMotion: clip.cameraMotion || 'static' });
    } else if (/(?:louder|boost audio|softer|lower audio|quieter|duck|mute)/i.test(lower)) {
      const curGain = Number(clip.audioGainDb ?? 0);
      const nextGain = /mute/i.test(lower)
        ? -40
        : /(?:softer|lower|quieter|duck)/i.test(lower)
          ? Math.max(-24, curGain - 4)
          : Math.min(12, curGain + 3);
      forwardOps.push({ type: 'set_audio_gain', clipId: cid, audioGainDb: nextGain });
      inverseOps.push({ type: 'set_audio_gain', clipId: cid, audioGainDb: curGain });
    } else if (/(?:remove b-?roll|clear b-?roll)/i.test(lower)) {
      forwardOps.push({ type: 'set_broll', clipId: cid, brollOverlayAssetId: null });
      inverseOps.push({ type: 'set_broll', clipId: cid, brollOverlayAssetId: clip.brollOverlayAssetId ?? null });
    } else if (/(?:b-?roll|cutaway)/i.test(lower) && altBrolls.length > 0) {
      const nextBroll = altBrolls.find((b) => b.asset_id !== clip.brollOverlayAssetId)?.asset_id || altBrolls[0].asset_id;
      forwardOps.push({ type: 'set_broll', clipId: cid, brollOverlayAssetId: nextBroll });
      inverseOps.push({ type: 'set_broll', clipId: cid, brollOverlayAssetId: clip.brollOverlayAssetId ?? null });
    } else if (/(?:remove caption|hide caption|delete subtitle)/i.test(lower)) {
      forwardOps.push({ type: 'set_caption', clipId: cid, text: '' });
      inverseOps.push({ type: 'set_caption', clipId: cid, text: cap?.text ?? '' });
    } else if (/(?:caption|subtitle|headline)/i.test(lower)) {
      const quoted = instr.match(/["']([^"']{2,100})["']/)?.[1] || 'Updated Key Point';
      forwardOps.push({ type: 'set_caption', clipId: cid, text: quoted });
      inverseOps.push({ type: 'set_caption', clipId: cid, text: cap?.text ?? '' });
    } else if (/(?:swap|best take|replace take)/i.test(lower) && bestSeg) {
      forwardOps.push({ type: 'swap_take', clipId: cid, assetId: bestSeg.asset_id, inSec: Number(bestSeg.start_sec), outSec: Number(bestSeg.end_sec) });
      inverseOps.push({ type: 'swap_take', clipId: cid, assetId: clip.assetId, inSec: clip.inSec, outSec: clip.outSec });
    } else if (/(?:reframe|smart\s*crop|center\s*subject|subject\s*left|subject\s*right|letterbox)/i.test(lower)) {
      const nextReframe = /subject\s*left/i.test(lower)
        ? 'subject_left'
        : /subject\s*right/i.test(lower)
          ? 'subject_right'
          : /letterbox/i.test(lower)
            ? 'letterbox'
            : 'smart_crop_center';
      forwardOps.push({ type: 'set_reframe', clipId: cid, reframeMode: nextReframe });
      inverseOps.push({ type: 'set_reframe', clipId: cid, reframeMode: clip.reframeMode || 'letterbox' });
    } else if (/(?:warm|cinematic|cool|contrast|glow|soft|grain|film)/i.test(lower)) {
      const nextEffect = /warm|cinematic/i.test(lower)
        ? 'cinematic_warm'
        : /cool|contrast/i.test(lower)
          ? 'cool_contrast'
          : /glow|soft/i.test(lower)
            ? 'soft_glow'
            : /grain|film/i.test(lower)
              ? 'film_grain'
              : 'none';
      forwardOps.push({ type: 'set_effect', clipId: cid, effectPreset: nextEffect });
      inverseOps.push({ type: 'set_effect', clipId: cid, effectPreset: clip.effectPreset || 'none' });
    } else {
      const nextSpeed = Math.min(2.0, Number(((clip.speedFactor || 1) * 1.15).toFixed(2)));
      forwardOps.push({ type: 'set_speed', clipId: cid, speedFactor: nextSpeed });
      inverseOps.push({ type: 'set_speed', clipId: cid, speedFactor: clip.speedFactor || 1.0 });
      warnings.push(`Applied subtle pacing tighten (1.15x) to targeted clip ${clip.label} (${resolutionReason}).`);
    }
  }

  const simulated = applyOpsToTimelineData(clips, captions, forwardOps);
  const candidateOps = simulated.clips.map((c: any) => ({
    shotId: c.id,
    sceneId: c.sceneId,
    assetId: c.assetId,
    inSec: c.inSec,
    outSec: c.outSec,
    speedFactor: c.speedFactor || 1,
    transition: c.transition || 'cut',
    cameraMotion: c.cameraMotion || 'static',
    audioGainDb: Number(c.audioGainDb ?? 0),
    reframeMode: c.reframeMode || 'letterbox',
    effectPreset: c.effectPreset || 'none',
    brollOverlayAssetId: c.brollOverlayAssetId ?? null,
    brollMode: c.brollMode || 'cutaway',
    brollInSec: c.brollInSec ?? 0,
    brollOutSec: c.brollOutSec ?? undefined,
  }));
  const latestManifest = tl.manifest_id
    ? await tx.get<any>(`SELECT * FROM em_edit_manifests WHERE id = ? AND user_id = ?`, [tl.manifest_id, params.userId])
    : null;
  const latestGraph = tl.manifest_id
    ? await tx.get<any>(`SELECT nodes_json FROM em_edit_graphs WHERE manifest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [tl.manifest_id, params.userId])
    : null;
  const prevNodes = parseJ<any[]>(latestGraph?.nodes_json, []);
  const mAudio = parseJ<Record<string, any>>(latestManifest?.audio_plan_json, {});
  const mChecksums = parseJ<Record<string, string>>(latestManifest?.source_asset_checksums_json, {});
  const cacheRows = await tx.all<any>(
    `SELECT node_type, input_fingerprint FROM em_edit_node_cache WHERE project_id = ? AND user_id = ?`,
    [tl.project_id, params.userId],
  );
  const cacheSet = new Set(cacheRows.map((r) => `${r.node_type}:${r.input_fingerprint}`));
  let dirtyNodes = targetClipIds.map((id) => `node_trim_${id}`);
  if (prevNodes.length > 0) {
    const candidateDag = compileEditDependencyGraph({
      operations: candidateOps,
      captionCues: simulated.captions.map((c: any) => ({ shotId: c.shotId, text: c.text })),
      audioPlan: mAudio,
      colorGrade: mAudio?.colorGrade || {},
      resolution: tl.resolution || '720x1280',
      fps: Number(tl.fps || 30),
      aspectRatio: tl.aspect_ratio || '9:16',
      checksumMap: mChecksums,
    });
    const diff = computeDagInvalidationDiff({
      previousNodes: prevNodes,
      nextNodes: candidateDag.nodes,
      availableCacheFingerprints: cacheSet,
    });
    dirtyNodes = diff.affectedNodeIds;
  } else {
    dirtyNodes.push('node_compose_master', 'node_audio_mix', 'node_caption_overlay', 'node_encode_loudnorm', 'node_qa_verify');
  }

  const proposalId = uid('emprop');
  const ts = now();
  await tx.run(
    `INSERT INTO em_edit_proposals
     (id, user_id, project_id, timeline_id, base_revision_id, target_selection_json, instruction, operations_json, inverse_operations_json, estimated_affected_nodes_json, conflict_warnings_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?)`,
    [
      proposalId,
      params.userId,
      tl.project_id,
      tl.id,
      rev.id,
      JSON.stringify(params.selection),
      instr,
      JSON.stringify(forwardOps),
      JSON.stringify(inverseOps),
      JSON.stringify(dirtyNodes),
      JSON.stringify(warnings),
      ts,
    ],
  );

  await executeBoundedEditAgentTx({
    tx,
    userId: params.userId,
    projectId: tl.project_id,
    orchestratorRunId: uid('eor'),
    agentName: 'SelectiveEditPlannerAgent',
    input: { timelineId: tl.id, targetClips: targetClipIds.length, instruction: instr },
    executor: async () => ({
      output: { proposalId, dirtyNodesCount: dirtyNodes.length, preservedClipNodes: clips.length - targetClipIds.length },
      tokensUsed: 90,
    }),
  });

  return tx.get<any>(`SELECT * FROM em_edit_proposals WHERE id = ?`, [proposalId]);
}

function applyOpsToTimelineData(
  clipsIn: any[],
  captionsIn: any[],
  ops: Array<Record<string, any>>,
): { clips: any[]; captions: any[]; durationMs: number } {
  const clips = clipsIn.map((c) => ({ ...c }));
  const captions = captionsIn.map((c) => ({ ...c }));

  for (const op of ops) {
    const clip = clips.find((c) => c.id === op.clipId);
    if (!clip) continue;
    if (op.type === 'set_speed') {
      clip.speedFactor = Math.max(0.5, Math.min(2.0, Number(op.speedFactor || 1)));
    } else if (op.type === 'trim_clip') {
      clip.inSec = Number(op.inSec ?? clip.inSec);
      clip.outSec = Number(op.outSec ?? clip.outSec);
    } else if (op.type === 'swap_take') {
      clip.assetId = op.assetId;
      clip.inSec = Number(op.inSec ?? 0);
      clip.outSec = Number(op.outSec ?? 3);
    } else if (op.type === 'set_transition') {
      clip.transition = op.transition || 'cut';
    } else if (op.type === 'set_camera_motion') {
      clip.cameraMotion = op.cameraMotion || 'static';
    } else if (op.type === 'set_audio_gain') {
      clip.audioGainDb = Math.max(-48, Math.min(24, Number(op.audioGainDb ?? 0)));
    } else if (op.type === 'set_broll') {
      clip.brollOverlayAssetId = op.brollOverlayAssetId ?? null;
    } else if (op.type === 'set_reframe') {
      clip.reframeMode = op.reframeMode || 'letterbox';
    } else if (op.type === 'set_effect') {
      clip.effectPreset = op.effectPreset || 'none';
    } else if (op.type === 'set_caption') {
      const cap = captions.find((ca) => ca.shotId === op.clipId);
      if (cap) {
        cap.text = String(op.text ?? '');
      } else if (op.text) {
        captions.push({
          id: uid('cap'),
          trackId: 'trk_t1_captions',
          shotId: op.clipId,
          text: String(op.text),
          startMs: clip.timelineStartMs,
          endMs: clip.timelineEndMs,
        });
      }
    }
  }

  let cursorMs = 0;
  for (const c of clips) {
    const durMs = Math.max(350, Math.round(((Number(c.outSec) - Number(c.inSec)) / Math.max(0.5, Number(c.speedFactor || 1))) * 1000));
    c.timelineStartMs = cursorMs;
    c.timelineEndMs = cursorMs + durMs;
    const cap = captions.find((ca) => ca.shotId === c.id);
    if (cap) {
      cap.startMs = cursorMs;
      cap.endMs = cursorMs + durMs;
    }
    cursorMs += durMs;
  }

  return { clips, captions: captions.filter((ca) => String(ca.text || '').trim().length > 0), durationMs: cursorMs };
}

export async function applyTimelineOpsTx(
  tx: TxClient,
  params: {
    userId: string;
    userEmail: string;
    timelineId: string;
    proposalId?: string | null;
    ops: Array<Record<string, any>>;
    overrideSnapshot?: { clips: any[]; captions: any[]; durationMs: number };
    editSource: 'composer_proposal' | 'undo' | 'redo' | 'restore';
    summary: string;
    requireReapproval?: boolean;
  },
) {
  const tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE id = ? AND user_id = ?`, [params.timelineId, params.userId]);
  if (!tl) throw Object.assign(new Error('Timeline not found'), { status: 404 });
  const curRev = await tx.get<any>(`SELECT * FROM em_timeline_revisions WHERE id = ? AND user_id = ?`, [tl.current_revision_id, params.userId]);
  if (!curRev) throw Object.assign(new Error('Current timeline revision not found'), { status: 404 });

  const oldClips = parseJ<any[]>(curRev.clips_json, []);
  const oldCaptions = parseJ<any[]>(curRev.captions_json, []);
  const tracks = parseJ<any[]>(curRev.tracks_json, []);
  const ratioOp = params.ops.find((o) => o.type === 'set_aspect_ratio');
  const nextAspectRatio = ratioOp?.aspectRatio ? String(ratioOp.aspectRatio) : String(tl.aspect_ratio || '9:16');
  const nextResolution = ratioOp?.resolution
    ? String(ratioOp.resolution)
    : ratioOp?.aspectRatio
      ? resolutionForAspectRatio(String(ratioOp.aspectRatio))
      : String(tl.resolution || '720x1280');
  const { clips, captions, durationMs } = params.overrideSnapshot
    ? params.overrideSnapshot
    : applyOpsToTimelineData(
        ratioOp?.reframeMode
          ? oldClips.map((c) => ({ ...c, reframeMode: ratioOp.reframeMode }))
          : oldClips,
        oldCaptions,
        params.ops,
      );

  const mx = (await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_timeline_revisions WHERE timeline_id = ?`, [tl.id]))?.mx ?? 0;
  const revId = uid('emtlr');
  const ts = now();
  const contentHash = sha256Canonical({ tracks, clips, captions, durationMs, aspectRatio: nextAspectRatio, resolution: nextResolution });

  await tx.run(
    `INSERT INTO em_timeline_revisions
     (id, timeline_id, user_id, project_id, revision_number, parent_revision_id, applied_proposal_id, source_job_id, tracks_json, clips_json, markers_json, captions_json, operations_json, edit_source, summary, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]'::jsonb, ?, ?, ?, ?, ?, ?)`,
    [
      revId,
      tl.id,
      params.userId,
      tl.project_id,
      mx + 1,
      curRev.id,
      params.proposalId ?? null,
      curRev.source_job_id,
      JSON.stringify(tracks),
      JSON.stringify(clips),
      JSON.stringify(captions),
      JSON.stringify(params.ops),
      params.editSource,
      params.summary,
      contentHash,
      ts,
    ],
  );
  await tx.run(
    `UPDATE em_timelines SET current_revision_id = ?, duration_ms = ?, aspect_ratio = ?, resolution = ?, updated_at = ? WHERE id = ?`,
    [revId, durationMs, nextAspectRatio, nextResolution, ts, tl.id],
  );
  if (ratioOp?.aspectRatio) {
    await tx.run(`UPDATE projects SET aspect_ratio = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [nextAspectRatio, ts, tl.project_id, params.userId]);
    await tx.run(`UPDATE conversations SET aspect_ratio = ?, updated_at = ? WHERE project_id = ? AND user_id = ?`, [nextAspectRatio, ts, tl.project_id, params.userId]);
    await tx.run(`UPDATE em_edit_briefs SET aspect_ratio = ?, updated_at = ? WHERE project_id = ? AND user_id = ?`, [nextAspectRatio, ts, tl.project_id, params.userId]);
  }

  // Sync a matching storyboard revision & approve updated manifest so selective DAG execution can reuse unchanged shot nodes!
  const hierarchy: EditStoryboardHierarchy = {
    videoTitle: params.summary,
    aspectRatio: nextAspectRatio as any,
    resolution: nextResolution,
    fps: tl.fps || 30,
    totalDurationSec: Number((durationMs / 1000).toFixed(3)),
    sourceMode: 'multi_clip',
    shotsCount: clips.length,
    sequences: [
      {
        id: 'eseq_timeline',
        order: 1,
        title: 'Timeline Revision Sequence',
        scenes: [
          {
            id: clips[0]?.sceneId || 'escn_timeline',
            order: 1,
            title: 'Active Edited Timeline',
            durationSec: Number((durationMs / 1000).toFixed(3)),
            locked: false,
            notes: params.summary,
            shots: clips.map((c, idx) => {
              const cap = captions.find((ca) => ca.shotId === c.id);
              return {
                id: c.id,
                order: idx + 1,
                title: c.label,
                assetId: c.assetId,
                originalName: c.label,
                mediaRole: 'raw_footage',
                inSec: c.inSec,
                outSec: c.outSec,
                durationSec: Number(((c.timelineEndMs - c.timelineStartMs) / 1000).toFixed(3)),
                speedFactor: c.speedFactor || 1,
                transition: (c.transition || 'cut') as 'cut' | 'crossfade' | 'slide' | 'wipe',
                cameraMotion: (c.cameraMotion || 'static') as 'static' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right',
                brollOverlayAssetId: c.brollOverlayAssetId ?? null,
                brollInSec: c.brollInSec ?? 0,
                brollOutSec: c.brollOutSec ?? undefined,
                captionText: cap?.text ?? '',
                audioGainDb: Number(c.audioGainDb ?? 0),
                reframeMode: c.reframeMode || 'letterbox',
                effectPreset: c.effectPreset || 'none',
                locked: false,
              };
            }),
          },
        ],
      },
    ],
  };

  let sb = await tx.get<any>(`SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [tl.project_id, params.userId]);
  if (!sb) {
    sb = { id: uid('emsb'), style_recipe_id: null };
    await tx.run(
      `INSERT INTO em_edit_storyboards (id, user_id, project_id, status, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?)`,
      [sb.id, params.userId, tl.project_id, ts, ts],
    );
  }
  const sbMx = (await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_edit_storyboard_revisions WHERE storyboard_id = ?`, [sb.id]))?.mx ?? 0;
  const sbRevId = uid('emsbrev');
  const sbHash = sha256Canonical({ hierarchy, fromTimelineRev: revId });
  await tx.run(
    `INSERT INTO em_edit_storyboard_revisions
     (id, storyboard_id, user_id, project_id, revision_number, source_mode, hierarchy_json, locked_node_ids_json, change_summary, edit_source, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, 'multi_clip', ?, '[]'::jsonb, ?, 'composer_patch', ?, ?)`,
    [sbRevId, sb.id, params.userId, tl.project_id, sbMx + 1, JSON.stringify(hierarchy), params.summary, sbHash, ts],
  );
  await tx.run(`UPDATE em_edit_storyboards SET current_revision_id = ?, updated_at = ? WHERE id = ?`, [sbRevId, ts, sb.id]);

  let manifestId: string | null = null;
  let approvalId: string | null = null;
  if (params.requireReapproval) {
    // Aspect-ratio / framing changes invalidate existing approvals and graphs; require explicit re-approval before render
    await tx.run(
      `UPDATE em_manifest_approvals SET approval_status = 'superseded' WHERE project_id = ? AND user_id = ? AND approval_status = 'approved'`,
      [tl.project_id, params.userId],
    );
    await tx.run(
      `UPDATE em_edit_storyboards SET approved_revision_id = NULL, status = 'draft', updated_at = ? WHERE id = ?`,
      [ts, sb.id],
    );
    await tx.run(
      `UPDATE em_edit_graphs SET status = 'invalidated', updated_at = ? WHERE project_id = ? AND user_id = ? AND status IN ('compiled', 'completed')`,
      [ts, tl.project_id, params.userId],
    );
  } else {
    const compiled = await compileAndApproveManifestTx(tx, {
      userId: params.userId,
      userEmail: params.userEmail,
      projectId: tl.project_id,
      storyboardRevisionId: sbRevId,
      storyboardHash: sbHash,
      note: params.summary,
    });
    manifestId = compiled.manifest.id;
    approvalId = compiled.approval.id;
  }

  if (params.proposalId) {
    await tx.run(
      `UPDATE em_edit_proposals SET status = ?, resulting_revision_id = ?, applied_at = ? WHERE id = ?`,
      [params.editSource === 'undo' ? 'reverted' : 'applied', revId, ts, params.proposalId],
    );
  }

  return {
    timelineId: tl.id,
    revision: await tx.get<any>(`SELECT * FROM em_timeline_revisions WHERE id = ?`, [revId]),
    manifestId,
    approvalId,
  };
}

export async function applyProposalAndOptionallyRender(params: {
  userId: string;
  userEmail: string;
  proposalId: string;
  executeSelective?: boolean;
  allowExecution?: boolean;
}) {
  const prep = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_apply_proposal' },
    async (tx) => {
      const prop = await tx.get<any>(`SELECT * FROM em_edit_proposals WHERE id = ? AND user_id = ?`, [params.proposalId, params.userId]);
      if (!prop) throw Object.assign(new Error('Edit proposal not found'), { status: 404 });
      if (prop.status === 'applied') throw Object.assign(new Error('Edit proposal already applied'), { status: 409 });

      const ops = parseJ<any[]>(prop.operations_json, []);
      const applied = await applyTimelineOpsTx(tx, {
        userId: params.userId,
        userEmail: params.userEmail,
        timelineId: prop.timeline_id,
        proposalId: prop.id,
        ops,
        editSource: 'composer_proposal',
        summary: `Applied Composer edit: ${prop.instruction.slice(0, 100)}`,
      });
      return { projectId: prop.project_id, proposalId: prop.id, ...applied };
    },
  );

  let selectiveRenderResult: any = null;
  if (params.executeSelective) {
    if (!prep.manifestId || !prep.approvalId) {
      throw Object.assign(
        new Error('Selective re-edit requires both a compiled manifest and an approved revision.'),
        { status: 409 },
      );
    }
    selectiveRenderResult = await executeApprovedEditJob({
      userId: params.userId,
      projectId: prep.projectId,
      manifestId: prep.manifestId,
      approvalId: prep.approvalId,
      jobKind: 'selective_reedit',
      allowExecution: params.allowExecution,
    });
    if (selectiveRenderResult?.job?.id) {
      await withTransaction(
        { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_link_prop_job' },
        (tx) =>
          tx.run(`UPDATE em_edit_proposals SET resulting_job_id = ? WHERE id = ?`, [selectiveRenderResult.job.id, prep.proposalId]),
      );
    }
  }

  return { ...prep, selectiveRenderResult };
}

export async function undoTimelineRevisionAndOptionallyRender(params: {
  userId: string;
  userEmail: string;
  timelineId: string;
  executeSelective?: boolean;
  allowExecution?: boolean;
}) {
  const prep = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_undo_timeline' },
    async (tx) => {
      const tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE id = ? AND user_id = ?`, [params.timelineId, params.userId]);
      if (!tl || !tl.current_revision_id) throw Object.assign(new Error('Timeline not found'), { status: 404 });
      const curRev = await tx.get<any>(`SELECT * FROM em_timeline_revisions WHERE id = ?`, [tl.current_revision_id]);
      if (!curRev?.parent_revision_id) {
        throw Object.assign(new Error('Already at earliest timeline revision — nothing to undo'), { status: 409 });
      }
      const prop = curRev.applied_proposal_id && curRev.edit_source !== 'undo'
        ? await tx.get<any>(`SELECT * FROM em_edit_proposals WHERE id = ?`, [curRev.applied_proposal_id])
        : null;
      const inverseOps = prop ? parseJ<any[]>(prop.inverse_operations_json, []) : [];
      if (inverseOps.length > 0 && curRev.edit_source !== 'undo') {
        const isRatioUndo = inverseOps.some((o) => o?.type === 'set_aspect_ratio');
        return {
          projectId: tl.project_id,
          ...(await applyTimelineOpsTx(tx, {
            userId: params.userId,
            userEmail: params.userEmail,
            timelineId: tl.id,
            proposalId: prop?.id ?? null,
            ops: inverseOps,
            editSource: 'undo',
            summary: `Undo: ${curRev.summary}`,
            requireReapproval: isRatioUndo,
          })),
        };
      }
      const parentRev = await tx.get<any>(`SELECT * FROM em_timeline_revisions WHERE id = ?`, [curRev.parent_revision_id]);
      if (!parentRev) throw Object.assign(new Error('Parent revision missing'), { status: 404 });

      const clips = parseJ<any[]>(parentRev.clips_json, []);
      const captions = parseJ<any[]>(parentRev.captions_json, []);
      const durMs = clips.reduce((acc, c) => Math.max(acc, Number(c.timelineEndMs ?? 0)), 0);
      return {
        projectId: tl.project_id,
        ...(await applyTimelineOpsTx(tx, {
          userId: params.userId,
          userEmail: params.userEmail,
          timelineId: tl.id,
          proposalId: null,
          ops: [],
          overrideSnapshot: { clips, captions, durationMs: durMs },
          editSource: 'undo',
          summary: `Undo back to v${parentRev.revision_number}`,
        })),
      };
    },
  );

  let selectiveRenderResult: any = null;
  if (params.executeSelective && prep.manifestId && prep.approvalId) {
    selectiveRenderResult = await executeApprovedEditJob({
      userId: params.userId,
      projectId: prep.projectId,
      manifestId: prep.manifestId,
      approvalId: prep.approvalId,
      jobKind: 'selective_reedit',
      allowExecution: params.allowExecution,
    });
  }
  return { ...prep, selectiveRenderResult };
}

export async function redoTimelineRevisionAndOptionallyRender(params: {
  userId: string;
  userEmail: string;
  timelineId: string;
  executeSelective?: boolean;
  allowExecution?: boolean;
}) {
  const prep = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_redo_timeline' },
    async (tx) => {
      const tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE id = ? AND user_id = ?`, [params.timelineId, params.userId]);
      if (!tl || !tl.current_revision_id) throw Object.assign(new Error('Timeline not found'), { status: 404 });
      const curRev = await tx.get<any>(`SELECT * FROM em_timeline_revisions WHERE id = ?`, [tl.current_revision_id]);
      if (!curRev || curRev.edit_source !== 'undo' || !curRev.applied_proposal_id) {
        throw Object.assign(new Error('No undone edit available to redo on current timeline branch'), { status: 409 });
      }
      const prop = await tx.get<any>(`SELECT * FROM em_edit_proposals WHERE id = ? AND user_id = ?`, [curRev.applied_proposal_id, params.userId]);
      if (!prop) throw Object.assign(new Error('Proposal to redo not found'), { status: 404 });
      const forwardOps = parseJ<any[]>(prop.operations_json, []);
      return {
        projectId: tl.project_id,
        ...(await applyTimelineOpsTx(tx, {
          userId: params.userId,
          userEmail: params.userEmail,
          timelineId: tl.id,
          proposalId: prop.id,
          ops: forwardOps,
          editSource: 'redo',
          summary: `Redo: ${prop.instruction.slice(0, 100)}`,
        })),
      };
    },
  );

  let selectiveRenderResult: any = null;
  if (params.executeSelective && prep.manifestId && prep.approvalId) {
    selectiveRenderResult = await executeApprovedEditJob({
      userId: params.userId,
      projectId: prep.projectId,
      manifestId: prep.manifestId,
      approvalId: prep.approvalId,
      jobKind: 'selective_reedit',
      allowExecution: params.allowExecution,
    });
  }
  return { ...prep, selectiveRenderResult };
}

export async function applyAspectRatioChangeTx(
  tx: TxClient,
  params: {
    userId: string;
    userEmail: string;
    projectId: string;
    aspectRatio: '16:9' | '9:16' | '1:1';
    reframeMode: string;
    baseRevisionId?: string | null;
  },
) {
  const proj = await tx.get<any>(
    `SELECT id, aspect_ratio FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [params.projectId, params.userId],
  );
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  const activeJob = await tx.get<any>(
    `SELECT id, status FROM em_edit_jobs
     WHERE project_id = ? AND user_id = ?
       AND status IN ('queued','validating','preparing','processing_nodes','composing','mixing','mastering','qa_checking','uploading')
     ORDER BY created_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  if (activeJob) {
    throw Object.assign(
      new Error(`Cannot change aspect ratio while job ${activeJob.id} is ${activeJob.status}.`),
      { status: 409, code: 'JOB_RUNNING' },
    );
  }

  const nextRatio = params.aspectRatio;
  const nextResolution = resolutionForAspectRatio(nextRatio);
  const ts = now();
  const tl = await tx.get<any>(
    `SELECT * FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  const prevRatio = String(tl?.aspect_ratio || proj.aspect_ratio || '9:16');
  const prevResolution = String(tl?.resolution || resolutionForAspectRatio(prevRatio));

  const mediaCountRow = await tx.get<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM em_project_media WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const mediaCount = Number(mediaCountRow?.cnt ?? 0);
  const exportsCountRow = await tx.get<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM em_platform_exports WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const staleExportsCount = Number(exportsCountRow?.cnt ?? 0);

  if (!tl || !tl.current_revision_id) {
    await tx.run(`UPDATE projects SET aspect_ratio = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [nextRatio, ts, params.projectId, params.userId]);
    await tx.run(`UPDATE conversations SET aspect_ratio = ?, updated_at = ? WHERE project_id = ? AND user_id = ?`, [nextRatio, ts, params.projectId, params.userId]);
    await tx.run(`UPDATE em_edit_briefs SET aspect_ratio = ?, updated_at = ? WHERE project_id = ? AND user_id = ?`, [nextRatio, ts, params.projectId, params.userId]);
    return {
      previousAspectRatio: prevRatio,
      aspectRatio: nextRatio,
      resolution: nextResolution,
      reframeMode: params.reframeMode,
      revision: null,
      affectedNodes: [],
      staleExportsCount,
      qaReset: true,
      requiresReapproval: true,
      noMediaAffected: mediaCount === 0,
    };
  }

  if (params.baseRevisionId && params.baseRevisionId !== tl.current_revision_id) {
    throw Object.assign(
      new Error('The timeline revision changed since this confirmation opened. Reload and review before applying.'),
      { status: 409, code: 'STALE_REVISION' },
    );
  }

  const curRev = await tx.get<any>(
    `SELECT * FROM em_timeline_revisions WHERE id = ? AND user_id = ?`,
    [tl.current_revision_id, params.userId],
  );
  if (!curRev) throw Object.assign(new Error('Current timeline revision not found'), { status: 404 });

  const oldClips = parseJ<any[]>(curRev.clips_json, []);
  const oldCaptions = parseJ<any[]>(curRev.captions_json, []);
  const forwardOps: Array<Record<string, any>> = [
    { type: 'set_aspect_ratio', aspectRatio: nextRatio, resolution: nextResolution, reframeMode: params.reframeMode },
  ];
  const prevReframe = oldClips[0]?.reframeMode || 'letterbox';
  const inverseOps: Array<Record<string, any>> = [
    { type: 'set_aspect_ratio', aspectRatio: prevRatio, resolution: prevResolution, reframeMode: prevReframe },
  ];

  // Compute DAG invalidation diff cleanly (audio_mix remains preserved)
  let affectedNodes: string[] = ['node_compose_master', 'node_caption_overlay', 'node_encode_loudnorm', 'node_qa_verify'];
  const latestManifest = tl.manifest_id
    ? await tx.get<any>(`SELECT * FROM em_edit_manifests WHERE id = ? AND user_id = ?`, [tl.manifest_id, params.userId])
    : null;
  const latestGraph = tl.manifest_id
    ? await tx.get<any>(`SELECT nodes_json FROM em_edit_graphs WHERE manifest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [tl.manifest_id, params.userId])
    : null;
  const prevNodes = parseJ<any[]>(latestGraph?.nodes_json, []);
  if (prevNodes.length > 0 && oldClips.length > 0) {
    const mAudio = parseJ<Record<string, any>>(latestManifest?.audio_plan_json, {});
    const mChecksums = parseJ<Record<string, string>>(latestManifest?.source_asset_checksums_json, {});
    const cacheRows = await tx.all<any>(
      `SELECT node_type, input_fingerprint FROM em_edit_node_cache WHERE project_id = ? AND user_id = ?`,
      [params.projectId, params.userId],
    );
    const cacheSet = new Set(cacheRows.map((r) => `${r.node_type}:${r.input_fingerprint}`));
    const candidateDag = compileEditDependencyGraph({
      operations: oldClips.map((c: any) => ({
        shotId: c.id,
        sceneId: c.sceneId,
        assetId: c.assetId,
        inSec: c.inSec,
        outSec: c.outSec,
        speedFactor: c.speedFactor || 1,
        transition: c.transition || 'cut',
        cameraMotion: c.cameraMotion || 'static',
        audioGainDb: Number(c.audioGainDb ?? 0),
        reframeMode: params.reframeMode,
        effectPreset: c.effectPreset || 'none',
        brollOverlayAssetId: c.brollOverlayAssetId ?? null,
      })),
      captionCues: oldCaptions.map((c: any) => ({ shotId: c.shotId, text: c.text })),
      audioPlan: mAudio,
      colorGrade: mAudio?.colorGrade || {},
      resolution: nextResolution,
      fps: Number(tl.fps || 30),
      aspectRatio: nextRatio,
      checksumMap: mChecksums,
    });
    const diff = computeDagInvalidationDiff({
      previousNodes: prevNodes,
      nextNodes: candidateDag.nodes,
      availableCacheFingerprints: cacheSet,
    });
    affectedNodes = diff.affectedNodeIds;
  }

  const proposalId = uid('emprop');
  const instruction = `Change aspect ratio from ${prevRatio} to ${nextRatio} (${params.reframeMode})`;
  await tx.run(
    `INSERT INTO em_edit_proposals
     (id, user_id, project_id, timeline_id, base_revision_id, target_selection_json, instruction, operations_json, inverse_operations_json, estimated_affected_nodes_json, conflict_warnings_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, '{}'::jsonb, ?, ?, ?, ?, '[]'::jsonb, 'proposed', ?)`,
    [
      proposalId,
      params.userId,
      params.projectId,
      tl.id,
      curRev.id,
      instruction,
      JSON.stringify(forwardOps),
      JSON.stringify(inverseOps),
      JSON.stringify(affectedNodes),
      ts,
    ],
  );

  const applied = await applyTimelineOpsTx(tx, {
    userId: params.userId,
    userEmail: params.userEmail,
    timelineId: tl.id,
    proposalId,
    ops: forwardOps,
    editSource: 'composer_proposal',
    summary: instruction,
    requireReapproval: true,
  });

  return {
    previousAspectRatio: prevRatio,
    aspectRatio: nextRatio,
    resolution: nextResolution,
    reframeMode: params.reframeMode,
    revision: applied.revision,
    affectedNodes,
    staleExportsCount,
    qaReset: true,
    requiresReapproval: true,
    noMediaAffected: mediaCount === 0,
  };
}

export async function rejectEditProposalTx(
  tx: TxClient,
  params: { userId: string; proposalId: string },
) {
  const prop = await tx.get<any>(
    `SELECT * FROM em_edit_proposals WHERE id = ? AND user_id = ?`,
    [params.proposalId, params.userId],
  );
  if (!prop) throw Object.assign(new Error('Edit proposal not found'), { status: 404 });
  if (prop.status === 'applied') {
    throw Object.assign(new Error('Cannot reject an already applied proposal; use Undo Revision instead.'), { status: 409 });
  }
  await tx.run(`UPDATE em_edit_proposals SET status = 'rejected' WHERE id = ? AND user_id = ?`, [
    params.proposalId,
    params.userId,
  ]);
  return tx.get<any>(`SELECT * FROM em_edit_proposals WHERE id = ?`, [params.proposalId]);
}

export async function restoreTimelineRevisionAndOptionallyRender(params: {
  userId: string;
  userEmail: string;
  timelineId: string;
  targetRevisionId: string;
  executeSelective?: boolean;
  allowExecution?: boolean;
}) {
  const prep = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_restore_timeline_revision' },
    async (tx) => {
      const tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE id = ? AND user_id = ?`, [params.timelineId, params.userId]);
      if (!tl) throw Object.assign(new Error('Timeline not found'), { status: 404 });
      const targetRev = await tx.get<any>(
        `SELECT * FROM em_timeline_revisions WHERE id = ? AND timeline_id = ? AND user_id = ?`,
        [params.targetRevisionId, tl.id, params.userId],
      );
      if (!targetRev) throw Object.assign(new Error('Target timeline revision not found'), { status: 404 });

      const clips = parseJ<any[]>(targetRev.clips_json, []);
      const captions = parseJ<any[]>(targetRev.captions_json, []);
      const durMs = clips.reduce((acc, c) => Math.max(acc, Number(c.timelineEndMs ?? 0)), 0);
      return {
        projectId: tl.project_id,
        ...(await applyTimelineOpsTx(tx, {
          userId: params.userId,
          userEmail: params.userEmail,
          timelineId: tl.id,
          proposalId: null,
          ops: [],
          overrideSnapshot: { clips, captions, durationMs: durMs },
          editSource: 'restore',
          summary: `Restored timeline snapshot from v${targetRev.revision_number}`,
        })),
      };
    },
  );
  let selectiveRenderResult: any = null;
  if (params.executeSelective && prep.manifestId && prep.approvalId) {
    selectiveRenderResult = await executeApprovedEditJob({
      userId: params.userId,
      projectId: prep.projectId,
      manifestId: prep.manifestId,
      approvalId: prep.approvalId,
      jobKind: 'selective_reedit',
      allowExecution: params.allowExecution,
    });
  }
  return { ...prep, selectiveRenderResult };
}

export async function repurposeLongVideoToShortsTx(
  tx: TxClient,
  params: { userId: string; projectId: string; count?: number; aspectRatio?: '9:16' | '16:9' | '1:1'; clipDurationSec?: number },
) {
  const count = Math.max(1, Math.min(8, Number(params.count ?? 3)));
  const ratio: '9:16' | '16:9' | '1:1' = params.aspectRatio || '9:16';
  const targetClipDur = Math.max(1.5, Math.min(60, Number(params.clipDurationSec ?? 4)));

  const segments = await tx.all<any>(
    `SELECT s.*, a.original_name, m.media_role
     FROM em_media_segments s
     JOIN project_assets a ON a.id = s.asset_id
     JOIN em_project_media m ON m.id = s.media_id
     WHERE s.project_id = ? AND s.user_id = ? AND s.segment_kind <> 'silence'
     ORDER BY (s.energy_score * 0.5 + s.quality_score * 0.5) DESC, s.duration_sec DESC`,
    [params.projectId, params.userId],
  );
  if (segments.length === 0) {
    throw Object.assign(new Error('No analyzed footage segments found to repurpose into Shorts.'), { status: 400 });
  }

  const picked = segments.slice(0, count);
  const candidates = picked.map((seg, i) => {
    const startSec = Number(seg.start_sec);
    const endSec = Number(Math.min(Number(seg.end_sec), startSec + targetClipDur).toFixed(3));
    return {
      id: uid('emshort'),
      rank: i + 1,
      title: `Short Clip #${i + 1} · ${seg.original_name}`,
      assetId: seg.asset_id,
      inSec: startSec,
      outSec: Math.max(startSec + 0.8, endSec),
      durationSec: Number((Math.max(startSec + 0.8, endSec) - startSec).toFixed(3)),
      aspectRatio: ratio,
      score: Number(((Number(seg.energy_score ?? 0.7) + Number(seg.quality_score ?? 0.7)) / 2).toFixed(3)),
      reason: `Top-ranked moment (${seg.segment_kind}) · score ${Number(seg.quality_score ?? 0.7).toFixed(2)}`,
    };
  });

  return { count: candidates.length, aspectRatio: ratio, candidates };
}

export async function createAndExecutePlatformExport(params: {
  userId: string;
  projectId: string;
  platform: SocialPlatformId;
  editJobId?: string | null;
  trimStartSec?: number;
  trimEndSec?: number | null;
  cropStrategy?: 'smart_center' | 'scale_pad';
  allowExecution?: boolean;
}) {
  const cfg = PLATFORM_EXPORT_CONFIGS[params.platform];
  if (!cfg) throw Object.assign(new Error(`Unsupported export platform: ${params.platform}`), { status: 400 });

  const workerEnabled = CLOUD_RENDER_WORKER_CONFIGURED || Boolean(params.allowExecution) || process.env.EDIT_MODE_WORKER_ENABLED === 'true';
  if (!workerEnabled) {
    throw Object.assign(new Error(RENDERING_UNAVAILABLE_MESSAGE), { status: 503, code: 'CLOUD_RENDER_UNAVAILABLE' });
  }
  if (!HAS_FFMPEG) throw Object.assign(new Error('FFmpeg binary missing'), { status: 503 });

  const init = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_init_export' },
    async (tx) => {
      const job = params.editJobId
        ? await tx.get<any>(
            `SELECT * FROM em_edit_jobs WHERE id = ? AND project_id = ? AND user_id = ? AND status = 'verified_draft' AND qa_passed = true`,
            [params.editJobId, params.projectId, params.userId],
          )
        : await tx.get<any>(
            `SELECT * FROM em_edit_jobs WHERE project_id = ? AND user_id = ? AND status = 'verified_draft' AND qa_passed = true ORDER BY completed_at DESC LIMIT 1`,
            [params.projectId, params.userId],
          );
      if (!job || !job.output_asset_id) {
        throw Object.assign(new Error('A QA-verified draft render is required before exporting social versions.'), { status: 409 });
      }
      const asset = await tx.get<any>(`SELECT * FROM project_assets WHERE id = ? AND user_id = ?`, [job.output_asset_id, params.userId]);
      if (!asset) throw Object.assign(new Error('Verified draft asset missing'), { status: 404 });

      const wmMedia = await tx.get<any>(
        `SELECT a.id, a.storage_key, a.original_name
         FROM em_project_media m
         JOIN project_assets a ON a.id = m.asset_id
         WHERE m.project_id = ? AND m.user_id = ? AND m.media_role = 'logo_watermark'
         ORDER BY m.created_at DESC LIMIT 1`,
        [params.projectId, params.userId],
      );

      const tl = await tx.get<any>(`SELECT current_revision_id FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [params.projectId, params.userId]);
      const exportId = uid('emexp');
      const ts = now();
      await tx.run(
        `INSERT INTO em_platform_exports
         (id, user_id, project_id, edit_job_id, timeline_revision_id, platform, config_version, aspect_ratio, resolution, max_duration_sec, title_safe_zone_json, caption_safe_zone_json, crop_strategy, trim_start_sec, trim_end_sec, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?)`,
        [
          exportId,
          params.userId,
          params.projectId,
          job.id,
          tl?.current_revision_id ?? null,
          cfg.platform,
          cfg.configVersion,
          cfg.aspectRatio,
          cfg.resolution,
          cfg.maxDurationSec,
          JSON.stringify(cfg.titleSafeZone),
          JSON.stringify(cfg.captionPlacement),
          params.cropStrategy || cfg.cropStrategy,
          params.trimStartSec ?? 0,
          params.trimEndSec ?? null,
          ts,
        ],
      );
      return {
        exportId,
        job,
        asset,
        wmAsset: wmMedia ?? null,
        cropStrategy: params.cropStrategy || cfg.cropStrategy,
      };
    },
  );

  const workDir = path.resolve(process.cwd(), 'data', 'edit-scratch', 'exports', init.exportId);
  await fsp.mkdir(workDir, { recursive: true });
  let localSrc: { absPath: string; isTemp: boolean } | null = null;
  let localWm: { absPath: string; isTemp: boolean } | null = null;

  try {
    localSrc = await resolveAssetToLocalPath({
      id: init.asset.id,
      storage_key: init.asset.storage_key,
      original_name: init.asset.original_name,
    });
    if (init.asset.checksum && fs.existsSync(localSrc.absPath)) {
      const actualSrcChk = await sha256File(localSrc.absPath);
      if (actualSrcChk !== init.asset.checksum) {
        throw Object.assign(new Error('Verified draft source checksum mismatch; export aborted for integrity safety.'), {
          status: 409,
          code: 'EXPORTS_SOURCE_CHECKSUM_MISMATCH',
        });
      }
    }
    if (init.wmAsset) {
      localWm = await resolveAssetToLocalPath({
        id: init.wmAsset.id,
        storage_key: init.wmAsset.storage_key,
        original_name: init.wmAsset.original_name,
      }).catch(() => null);
    }

    const rawOut = path.join(workDir, 'raw_reframed.mp4');
    const masteredOut = path.join(workDir, `${cfg.platform}.mp4`);

    const { filterComplex, outputLabel } = buildPlatformExportFilterComplex({
      cfg,
      cropStrategy: init.cropStrategy === 'scale_pad' ? 'scale_pad' : 'smart_center',
      hasWatermark: Boolean(localWm && fs.existsSync(localWm.absPath)),
    });

    const trimArgs: string[] = [];
    if ((params.trimStartSec ?? 0) > 0) trimArgs.push('-ss', String(params.trimStartSec));
    if (params.trimEndSec && params.trimEndSec > (params.trimStartSec ?? 0)) {
      trimArgs.push('-t', String(Math.min(cfg.maxDurationSec, params.trimEndSec - (params.trimStartSec ?? 0))));
    } else {
      trimArgs.push('-t', String(cfg.maxDurationSec));
    }

    const ffArgs: string[] = ['-y', ...trimArgs, '-i', localSrc.absPath];
    if (localWm && fs.existsSync(localWm.absPath)) {
      ffArgs.push('-i', localWm.absPath);
    }
    ffArgs.push(
      '-filter_complex', filterComplex,
      '-map', outputLabel,
      '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100',
      rawOut,
    );
    const encRes = await ffmpeg(ffArgs, { timeoutMs: 120_000 });

    if (encRes.code !== 0 || !fs.existsSync(rawOut)) {
      throw new Error(`Export encoding failed for ${cfg.platform}: ${encRes.stderr.slice(-400)}`);
    }

    await masterVideo(rawOut, masteredOut);
    const qa = await runStrictMediaQa(masteredOut, {
      width: cfg.width,
      height: cfg.height,
      minDuration: 0.4,
      maxTruePeakDbtp: -1.0,
      requireAudio: true,
    });
    if (!qa.pass) {
      throw new Error(`Platform export QA failed: ${qa.failures.join('; ')}`);
    }
    if (qa.durationSec > cfg.maxDurationSec) {
      throw new Error(`Exported duration (${qa.durationSec.toFixed(1)}s) exceeds ${cfg.platform} max duration (${cfg.maxDurationSec}s).`);
    }

    const outBuf = fs.readFileSync(masteredOut);
    const checksum = await sha256File(masteredOut);
    const outKey = `edit-exports/${params.projectId}/${init.exportId}-${cfg.platform}.mp4`;
    const provider = getStorageProvider('api');
    await provider.putObject(outKey, outBuf, 'video/mp4');

    return withTransaction(
      { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_finalize_export' },
      async (tx) => {
        const ts = now();
        const outAssetId = uid('ast');
        await tx.run(
          `INSERT INTO project_assets
           (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, checksum, storage_key, duration, width, height, status, scan_status, meta, created_at)
           VALUES (?, ?, ?, 'other', ?, ?, 'video/mp4', 'video/mp4', ?, ?, ?, ?, ?, ?, 'ready', 'clean', ?, ?)`,
          [
            outAssetId,
            params.projectId,
            params.userId,
            `${cfg.platform}.mp4`,
            `${cfg.platform}-${cfg.resolution}.mp4`,
            outBuf.length,
            checksum,
            outKey,
            qa.durationSec,
            cfg.width,
            cfg.height,
            JSON.stringify({ platform: cfg.platform, exportId: init.exportId }),
            ts,
          ],
        );

        await tx.run(
          `UPDATE em_platform_exports
           SET output_asset_id = ?, output_storage_key = ?, output_checksum = ?, metadata_json = ?, qa_report_json = ?, status = 'completed', completed_at = ?
           WHERE id = ? AND user_id = ?`,
          [
            outAssetId,
            outKey,
            checksum,
            JSON.stringify({ platform: cfg.platform, aspectRatio: cfg.aspectRatio, resolution: cfg.resolution, safeZones: cfg.titleSafeZone }),
            JSON.stringify(qa),
            ts,
            init.exportId,
            params.userId,
          ],
        );
        return tx.get<any>(`SELECT * FROM em_platform_exports WHERE id = ?`, [init.exportId]);
      },
    );
  } catch (err: any) {
    await withTransaction(
      { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_export_failed' },
      (tx) =>
        tx.run(
          `UPDATE em_platform_exports SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ? AND user_id = ?`,
          [String(err?.message ?? 'Export failed').slice(0, 350), now(), init.exportId, params.userId],
        ),
    ).catch(() => {});
    throw err;
  } finally {
    if (localSrc?.isTemp && fs.existsSync(localSrc.absPath)) try { fs.unlinkSync(localSrc.absPath); } catch {}
    if (localWm?.isTemp && fs.existsSync(localWm.absPath)) try { fs.unlinkSync(localWm.absPath); } catch {}
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export async function createBatchPlatformExports(params: {
  userId: string;
  projectId: string;
  platforms: SocialPlatformId[];
  editJobId?: string | null;
  trimStartSec?: number;
  trimEndSec?: number | null;
  cropStrategy?: 'smart_center' | 'scale_pad';
  allowExecution?: boolean;
}) {
  const uniquePlatforms = Array.from(new Set(params.platforms)).slice(0, 9);
  const results: Array<{
    platform: SocialPlatformId;
    status: 'completed' | 'failed';
    exportRecord?: any;
    error?: string;
  }> = [];

  for (const platform of uniquePlatforms) {
    try {
      const exportRecord = await createAndExecutePlatformExport({
        userId: params.userId,
        projectId: params.projectId,
        platform,
        editJobId: params.editJobId,
        trimStartSec: params.trimStartSec,
        trimEndSec: params.trimEndSec,
        cropStrategy: params.cropStrategy,
        allowExecution: params.allowExecution,
      });
      results.push({ platform, status: 'completed', exportRecord });
    } catch (err: any) {
      results.push({
        platform,
        status: 'failed',
        error: String(err?.message || 'Export failed').slice(0, 320),
      });
    }
  }

  return {
    totalRequested: uniquePlatforms.length,
    succeededCount: results.filter((r) => r.status === 'completed').length,
    failedCount: results.filter((r) => r.status === 'failed').length,
    results,
  };
}
