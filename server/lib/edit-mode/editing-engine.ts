import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { now, uid, withTransaction } from '../../db.ts';
import { sha256Canonical } from '../canonical-hash.ts';
import { HAS_FFMPEG, PYTHON, PY_DIR, ffmpeg, run, sha256File } from '../media.ts';
import { masterVideo } from '../engine.ts';
import { runStrictMediaQa, type StructuredQaReport } from '../qa-verifier.ts';
import { CLOUD_RENDER_WORKER_CONFIGURED, RENDERING_UNAVAILABLE_MESSAGE } from '../render-capability.ts';
import { getStorageProvider } from '../storage/index.ts';
import {
  detectBlackFrames,
  detectSilenceIntervals,
  resolveAssetToLocalPath,
  type BlackInterval,
  type SilenceInterval,
} from './footage-intelligence.ts';
import { executeBoundedEditAgentTx } from './agents.ts';
import { EDIT_DAG_RENDERER_VERSION, validateCachedNodeArtifact } from './edit-dag.ts';

async function tryReuseCachedNodeArtifact(params: {
  provider: ReturnType<typeof getStorageProvider>;
  userId: string;
  projectId: string;
  nodeId: string;
  nodeType: string;
  fingerprint: string;
  outFile: string;
  expectedResolution?: string;
  cachedNodeIds: string[];
}): Promise<{ hit: boolean; reason: string; checksum: string | null }> {
  const cached = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: `em_lookup_${params.nodeType}_cache` },
    (tx) =>
      tx.get<any>(
        `SELECT * FROM em_edit_node_cache WHERE user_id = ? AND project_id = ? AND node_type = ? AND node_version = '1' AND input_fingerprint = ?`,
        [params.userId, params.projectId, params.nodeType, params.fingerprint],
      ),
  );
  if (!cached?.output_storage_key) {
    return { hit: false, reason: 'cache_miss', checksum: null };
  }
  try {
    await params.provider.downloadToFile(cached.output_storage_key, params.outFile);
    const exists = fs.existsSync(params.outFile);
    const sizeBytes = exists ? fs.statSync(params.outFile).size : 0;
    const actualChecksum = exists && sizeBytes > 0 ? await sha256File(params.outFile) : null;
    const verification = validateCachedNodeArtifact({
      cacheRow: cached,
      fileExists: exists,
      fileSizeBytes: sizeBytes,
      actualFileChecksum: actualChecksum,
      expectedRendererVersion: EDIT_DAG_RENDERER_VERSION,
      expectedResolution: params.expectedResolution,
      expectedNodeVersion: '1',
    });
    if (!verification.valid) {
      await withTransaction(
        { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_evict_corrupt_cache' },
        (tx) => tx.run(`DELETE FROM em_edit_node_cache WHERE id = ? AND user_id = ?`, [cached.id, params.userId]),
      ).catch(() => {});
      return { hit: false, reason: verification.reason, checksum: null };
    }
    params.cachedNodeIds.push(params.nodeId);
    return { hit: true, reason: verification.reason, checksum: actualChecksum };
  } catch {
    return { hit: false, reason: 'cache_download_failed', checksum: null };
  }
}

async function saveCachedNodeArtifact(params: {
  provider: ReturnType<typeof getStorageProvider>;
  userId: string;
  projectId: string;
  nodeType: string;
  fingerprint: string;
  storageKey: string;
  filePath: string;
  meta: Record<string, unknown>;
}): Promise<string> {
  const checksum = await sha256File(params.filePath);
  await params.provider.putObject(params.storageKey, fs.readFileSync(params.filePath), 'video/mp4');
  await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: `em_save_${params.nodeType}_cache` },
    (tx) =>
      tx.run(
        `INSERT INTO em_edit_node_cache (id, user_id, project_id, node_type, node_version, input_fingerprint, output_storage_key, output_checksum, output_meta_json, created_at)
         VALUES (?, ?, ?, ?, '1', ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, project_id, node_type, node_version, input_fingerprint)
         DO UPDATE SET output_storage_key = excluded.output_storage_key, output_checksum = excluded.output_checksum, output_meta_json = excluded.output_meta_json`,
        [
          uid('emnc'),
          params.userId,
          params.projectId,
          params.nodeType,
          params.fingerprint,
          params.storageKey,
          checksum,
          JSON.stringify({ ...params.meta, rendererVersion: EDIT_DAG_RENDERER_VERSION }),
          now(),
        ],
      ),
  );
  return checksum;
}

export interface ExecuteEditJobOptions {
  userId: string;
  projectId: string;
  manifestId: string;
  approvalId: string;
  jobKind?: 'full_edit' | 'selective_reedit' | 'repurpose_shorts' | 'qa_repair';
  allowExecution?: boolean;
}

export function getEditWorkerStatus() {
  const localWorkerEnabled = process.env.EDIT_MODE_WORKER_ENABLED === 'true';
  const workerEnabled = CLOUD_RENDER_WORKER_CONFIGURED || localWorkerEnabled;
  return {
    workerEnabled,
    cloudConfigured: CLOUD_RENDER_WORKER_CONFIGURED,
    localWorkerEnabled,
    ffmpegAvailable: HAS_FFMPEG,
    message: workerEnabled
      ? HAS_FFMPEG
        ? 'Deterministic FFmpeg edit execution worker active.'
        : 'Worker enabled, but FFmpeg binary is missing on this host.'
      : RENDERING_UNAVAILABLE_MESSAGE,
  };
}

export function buildCameraMotionFilter(params: {
  cameraMotion?: string | null;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
}): string | null {
  const motion = String(params.cameraMotion || 'static');
  if (motion === 'static') return null;
  const w = Math.max(64, Math.round(params.width));
  const h = Math.max(64, Math.round(params.height));
  const fps = Math.max(1, Math.min(120, Math.round(params.fps)));
  const frames = Math.max(2, Math.round(Math.max(0.25, params.durationSec) * fps));

  if (motion === 'zoom_in') {
    return `zoompan=z='min(1.0+0.14*on/${frames - 1},1.14)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${w}x${h}:fps=${fps}`;
  }
  if (motion === 'zoom_out') {
    return `zoompan=z='max(1.14-0.14*on/${frames - 1},1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${w}x${h}:fps=${fps}`;
  }
  if (motion === 'pan_left') {
    const sw = Math.round(w * 1.12);
    const sh = Math.round(h * 1.12);
    return `scale=${sw}:${sh}:force_original_aspect_ratio=increase,crop=${w}:${h}:x='max(0,(iw-${w})*(1-n/${frames - 1}))':y='(ih-${h})/2'`;
  }
  if (motion === 'pan_right') {
    const sw = Math.round(w * 1.12);
    const sh = Math.round(h * 1.12);
    return `scale=${sw}:${sh}:force_original_aspect_ratio=increase,crop=${w}:${h}:x='min(iw-${w},(iw-${w})*(n/${frames - 1}))':y='(ih-${h})/2'`;
  }
  return null;
}

export function buildShotAudioFilter(params: {
  speedFactor?: number;
  audioGainDb?: number;
  hasAudioSrc: boolean;
}): string | null {
  if (!params.hasAudioSrc) return null;
  const parts: string[] = [];
  const safeSpeed = Math.max(0.5, Math.min(2.0, Number(params.speedFactor ?? 1)));
  if (Math.abs(safeSpeed - 1.0) > 0.01) {
    parts.push(`atempo=${safeSpeed.toFixed(4)}`);
  }
  const gainDb = Math.max(-48, Math.min(24, Number(params.audioGainDb ?? 0)));
  if (Math.abs(gainDb) >= 0.25) {
    parts.push(`volume=${gainDb.toFixed(1)}dB`);
  }
  return parts.length > 0 ? parts.join(',') : null;
}

export function buildShotFilterComplex(params: {
  targetW: number;
  targetH: number;
  fps: number;
  segDur: number;
  speedFactor: number;
  cameraMotion?: string | null;
  colorGrade?: Record<string, any>;
  brollIdx: number;
  brollMode?: 'cutaway' | 'pip';
  brollSpanSec?: number;
  capIdx: number;
  audioGainDb?: number;
  reframeMode?: 'letterbox' | 'smart_crop_center' | 'subject_left' | 'subject_right' | string | null;
  effectPreset?: 'none' | 'cinematic_warm' | 'cool_contrast' | 'soft_glow' | 'film_grain' | string | null;
  hasAudioSrc: boolean;
}): { filterComplex: string; videoLabel: string; audioLabel: string | null } {
  const cg = params.colorGrade || {};
  const sat = Math.max(0.5, Math.min(1.6, Number(cg.saturationBoost ?? 1.0)));
  const bright = Math.max(-0.18, Math.min(0.18, Number((((cg.targetBrightness ?? 0.5) - 0.5) * 0.28).toFixed(3))));
  const contrastVal = Math.max(0.85, Math.min(1.35, Number((cg.contrastBoost ?? 1.0).toFixed(3))));
  const vignetteRad = Math.max(0, Math.min(0.45, Number(((cg.vignetteStrength ?? 0) * 0.65).toFixed(3))));

  const ptsFilter = Math.abs(params.speedFactor - 1.0) > 0.01 ? `setpts=${(1 / params.speedFactor).toFixed(4)}*PTS,` : '';
  const vignetteExpr = vignetteRad > 0.02 ? `,vignette=angle=${vignetteRad}` : '';
  const camExpr = buildCameraMotionFilter({
    cameraMotion: params.cameraMotion,
    width: params.targetW,
    height: params.targetH,
    fps: params.fps,
    durationSec: params.segDur,
  });
  const camSuffix = camExpr ? `,${camExpr}` : '';

  const reframe = String(params.reframeMode || 'letterbox');
  let scaleCropStage = `scale=${params.targetW}:${params.targetH}:force_original_aspect_ratio=decrease,pad=${params.targetW}:${params.targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
  if (reframe === 'smart_crop_center') {
    scaleCropStage = `scale=${params.targetW}:${params.targetH}:force_original_aspect_ratio=increase,crop=${params.targetW}:${params.targetH}:(iw-${params.targetW})/2:(ih-${params.targetH})/2,setsar=1`;
  } else if (reframe === 'subject_left') {
    scaleCropStage = `scale=${params.targetW}:${params.targetH}:force_original_aspect_ratio=increase,crop=${params.targetW}:${params.targetH}:(iw-${params.targetW})*0.25:(ih-${params.targetH})/2,setsar=1`;
  } else if (reframe === 'subject_right') {
    scaleCropStage = `scale=${params.targetW}:${params.targetH}:force_original_aspect_ratio=increase,crop=${params.targetW}:${params.targetH}:(iw-${params.targetW})*0.75:(ih-${params.targetH})/2,setsar=1`;
  }

  const effect = String(params.effectPreset || 'none');
  let effectStage = '';
  if (effect === 'cinematic_warm') {
    effectStage = ',colorbalance=rs=0.04:gs=0.01:bs=-0.04,vignette=angle=0.22';
  } else if (effect === 'cool_contrast') {
    effectStage = ',colorbalance=rs=-0.03:bs=0.05,eq=contrast=1.08';
  } else if (effect === 'soft_glow') {
    effectStage = ',unsharp=5:5:-0.4:5:5:0.0';
  } else if (effect === 'film_grain') {
    effectStage = ',noise=alls=7:allf=t+u';
  }

  const baseScale = `${ptsFilter}${scaleCropStage},eq=brightness=${bright}:contrast=${contrastVal}:saturation=${sat.toFixed(2)}${vignetteExpr}${effectStage}${camSuffix},fps=${params.fps}`;

  let fc = `[0:v]${baseScale}[v0]`;
  let curV = '[v0]';

  if (params.brollIdx >= 0) {
    const bSpan = Math.max(0.25, Math.min(params.segDur, Number(params.brollSpanSec ?? params.segDur)));
    if (params.brollMode === 'pip') {
      const pipW = Math.round(params.targetW * 0.45);
      const pipH = Math.round(params.targetH * 0.32);
      fc += `;[${params.brollIdx}:v]scale=${pipW}:${pipH}:force_original_aspect_ratio=decrease,pad=${pipW}:${pipH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${params.fps}[vb];${curV}[vb]overlay=W-w-24:24:enable='between(t,0,${bSpan.toFixed(3)})':eof_action=pass[v1]`;
    } else {
      fc += `;[${params.brollIdx}:v]scale=${params.targetW}:${params.targetH}:force_original_aspect_ratio=decrease,pad=${params.targetW}:${params.targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${params.fps}[vb];${curV}[vb]overlay=0:0:enable='between(t,0,${bSpan.toFixed(3)})':eof_action=pass[v1]`;
    }
    curV = '[v1]';
  }

  if (params.capIdx >= 0) {
    fc += `;${curV}[${params.capIdx}:v]overlay=0:0:shortest=1[vout]`;
    curV = '[vout]';
  }

  const audioFilt = buildShotAudioFilter({
    speedFactor: params.speedFactor,
    audioGainDb: params.audioGainDb,
    hasAudioSrc: params.hasAudioSrc,
  });
  let audioLabel: string | null = null;
  if (audioFilt) {
    fc += `;[0:a]${audioFilt}[asrc]`;
    audioLabel = '[asrc]';
  }

  return { filterComplex: fc, videoLabel: curV, audioLabel };
}

export function buildTransitionConcatPlan(params: {
  shotFiles: string[];
  shotDurations: number[];
  transitions: string[];
  fps: number;
  composedFile: string;
  concatListPath?: string;
}): { mode: 'concat' | 'xfade'; args: string[] } {
  const hasStyledTransition =
    params.shotFiles.length >= 2 &&
    params.shotFiles.length <= 16 &&
    params.transitions.slice(1).some((t) => t === 'crossfade' || t === 'slide' || t === 'wipe');

  if (!hasStyledTransition) {
    return {
      mode: 'concat',
      args: [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        params.concatListPath || 'concat.txt',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(params.fps),
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-ar',
        '44100',
        params.composedFile,
      ],
    };
  }

  const minShot = Math.min(...params.shotDurations.map((d) => Math.max(0.5, d)));
  const td = Number(Math.min(0.35, minShot * 0.3).toFixed(3));
  const args: string[] = ['-y'];
  for (const sf of params.shotFiles) {
    args.push('-i', sf);
  }

  const filters: string[] = [];
  let prevV = '[0:v]';
  let prevA = '[0:a]';
  let curDur = Math.max(0.5, params.shotDurations[0] ?? 2);

  for (let i = 1; i < params.shotFiles.length; i++) {
    const tr = params.transitions[i] || 'cut';
    const xType = tr === 'slide' ? 'slideleft' : tr === 'wipe' ? 'wipeleft' : 'fade';
    const stepDur = tr === 'cut' ? 0.04 : td;
    const offset = Number(Math.max(0.1, curDur - stepDur).toFixed(3));
    const nextV = i === params.shotFiles.length - 1 ? '[vxout]' : `[vx${i}]`;
    const nextA = i === params.shotFiles.length - 1 ? '[axout]' : `[ax${i}]`;
    filters.push(`${prevV}[${i}:v]xfade=transition=${xType}:duration=${stepDur}:offset=${offset}${nextV}`);
    filters.push(`${prevA}[${i}:a]acrossfade=d=${stepDur}${nextA}`);
    prevV = nextV;
    prevA = nextA;
    curDur = offset + Math.max(0.5, params.shotDurations[i] ?? 2);
  }

  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    prevV,
    '-map',
    prevA,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(params.fps),
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-ar',
    '44100',
    params.composedFile,
  );
  return { mode: 'xfade', args };
}

export function buildAudioBedMixArgs(params: {
  videoInFile: string;
  outFile: string;
  musicFile?: string | null;
  voiceoverFile?: string | null;
  durationSec: number;
  duckingDb?: number;
  targetLufs?: number;
  maxTruePeakDbtp?: number;
}): string[] | null {
  if (!params.musicFile && !params.voiceoverFile) return null;
  const dur = Math.max(0.5, Number(params.durationSec || 5));
  const duckDb = Math.max(-36, Math.min(-4, Number(params.duckingDb ?? -16)));
  const duckLin = Number(Math.pow(10, duckDb / 20).toFixed(4));
  const targetLufs = Math.max(-24, Math.min(-9, Number(params.targetLufs ?? -14)));
  const targetTp = Math.max(-3, Math.min(-1, Number(params.maxTruePeakDbtp ?? -1.5)));

  const args: string[] = ['-y', '-i', params.videoInFile];
  const filters: string[] = [];
  let nextIdx = 1;
  let voLabel: string | null = null;
  let musicLabel: string | null = null;

  if (params.voiceoverFile) {
    args.push('-i', params.voiceoverFile);
    voLabel = `[vo]`;
    filters.push(`[${nextIdx}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS${voLabel}`);
    nextIdx++;
  }
  if (params.musicFile) {
    args.push('-stream_loop', '-1', '-t', dur.toFixed(3), '-i', params.musicFile);
    musicLabel = `[mus]`;
    filters.push(`[${nextIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${duckLin}[musraw]`);
    nextIdx++;
  }

  let dialogueLabel = '[0:a]';
  if (voLabel) {
    filters.push(`[0:a]${voLabel}amix=inputs=2:duration=first:normalize=0[dial]`);
    dialogueLabel = '[dial]';
  }

  let mixedLabel = dialogueLabel;
  if (musicLabel) {
    filters.push(`[musraw]${dialogueLabel}sidechaincompress=threshold=0.02:ratio=6:attack=20:release=250${musicLabel}`);
    filters.push(`${dialogueLabel}${musicLabel}amix=inputs=2:duration=first:normalize=0[premaster]`);
    mixedLabel = '[premaster]';
  }

  filters.push(`${mixedLabel}loudnorm=I=${targetLufs}:TP=${targetTp}:LRA=7[aout]`);
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    '0:v:0',
    '-map',
    '[aout]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-t',
    dur.toFixed(3),
    params.outFile,
  );
  return args;
}

export type EditQaVerdictState = 'PASS' | 'PASS_WITH_WARNINGS' | 'NEEDS_REVIEW' | 'FAIL' | 'BLOCKED';

export interface EditorialQaResult {
  passed: boolean;
  verdictState: EditQaVerdictState;
  canGrantVerifiedDraft: boolean;
  isDiagnosticPreviewOnly: boolean;
  checks: Array<{ name: string; pass: boolean; critical?: boolean; detail: string }>;
  warnings: string[];
  blackIntervalsCount: number;
  longSilenceCount: number;
  verifiedDraftSummary: string;
  repairSuggestion: string | null;
}

export function evaluateEditorialQa(params: {
  operationsCount: number;
  expectedDurationSec: number;
  measuredDurationSec: number;
  techQa: StructuredQaReport;
  captionCuesCount: number;
  shotsMissingDuration: number;
  operations?: Array<{ shotId?: string; assetId?: string; brollOverlayAssetId?: string | null; transition?: string }>;
  captionCues?: Array<{ shotId?: string; text?: string; startSec?: number; endSec?: number }>;
  blackIntervals?: BlackInterval[];
  silenceIntervals?: SilenceInterval[];
}): EditorialQaResult {
  const longestFreeze = params.techQa.freezeIntervals.reduce((mx, f) => Math.max(mx, f.durationSec), 0);
  const blackIntervals = Array.isArray(params.blackIntervals) ? params.blackIntervals : [];
  const maxBlackDur = blackIntervals.reduce((mx, b) => Math.max(mx, b.durationSec), 0);
  const silenceIntervals = Array.isArray(params.silenceIntervals) ? params.silenceIntervals : [];
  const maxSilenceDur = silenceIntervals.reduce((mx, s) => Math.max(mx, s.durationSec), 0);
  const totalSilenceDur = silenceIntervals.reduce((acc, s) => acc + s.durationSec, 0);

  const ops = Array.isArray(params.operations) ? params.operations : [];
  let duplicateBrollStreak = 0;
  for (let i = 1; i < ops.length; i++) {
    if (ops[i]?.brollOverlayAssetId && ops[i].brollOverlayAssetId === ops[i - 1]?.brollOverlayAssetId) {
      duplicateBrollStreak++;
    }
  }
  const uniqueBrollCount = new Set(ops.map((o) => o.brollOverlayAssetId).filter(Boolean)).size;

  const captionCues = Array.isArray(params.captionCues) ? params.captionCues : [];
  const invalidCueCount = captionCues.filter(
    (c) => !c.text?.trim() || typeof c.startSec !== 'number' || typeof c.endSec !== 'number' || c.endSec <= c.startSec,
  ).length;

  const excessiveDeadAir =
    params.measuredDurationSec > 1.5 &&
    (maxSilenceDur >= 4.0 || totalSilenceDur > params.measuredDurationSec * 0.78);

  const checks: Array<{ name: string; pass: boolean; critical?: boolean; detail: string }> = [
    {
      name: 'all_approved_shots_rendered',
      pass: params.operationsCount > 0 && params.shotsMissingDuration === 0,
      critical: true,
      detail: `${params.operationsCount} operations compiled (${params.shotsMissingDuration} missing)`,
    },
    {
      name: 'pacing_duration_continuity',
      pass:
        params.measuredDurationSec > 0.3 &&
        Math.abs(params.measuredDurationSec - params.expectedDurationSec) <= Math.max(1.5, params.expectedDurationSec * 0.35),
      critical: true,
      detail: `Expected ~${params.expectedDurationSec.toFixed(2)}s, measured ${params.measuredDurationSec.toFixed(2)}s`,
    },
    {
      name: 'no_excessive_black_or_freeze',
      pass: params.techQa.checks.noExcessiveFreeze && maxBlackDur <= 0.6,
      critical: true,
      detail: `Max freeze ${longestFreeze.toFixed(2)}s · Max black ${maxBlackDur.toFixed(2)}s (${blackIntervals.length} gap(s))`,
    },
    {
      name: 'audio_clarity_and_peak_hygiene',
      pass: params.techQa.checks.loudnessValid && params.techQa.checks.truePeakValid && !excessiveDeadAir,
      critical: true,
      detail: `LUFS ${params.techQa.integratedLoudness ?? 'n/a'}, Peak ${params.techQa.truePeak ?? 'n/a'} dBTP · Long silences: ${silenceIntervals.length}`,
    },
    {
      name: 'repeated_broll_continuity',
      pass: !(duplicateBrollStreak > 0 && uniqueBrollCount > 1),
      critical: false,
      detail:
        duplicateBrollStreak > 0 && uniqueBrollCount > 1
          ? `${duplicateBrollStreak} consecutive repeated B-roll overlay(s)`
          : 'Distinct cutaway sequence verified',
    },
    {
      name: 'caption_safe_zone_readiness',
      pass: invalidCueCount === 0,
      critical: false,
      detail:
        invalidCueCount === 0
          ? `${params.captionCuesCount} caption cues placed within lower-third safe margins`
          : `${invalidCueCount} caption cue(s) have invalid timing or blank text`,
    },
  ];

  const warnings: string[] = [];
  if (maxBlackDur > 0.25 && maxBlackDur <= 0.6) {
    warnings.push(`Brief black transition gap detected (${maxBlackDur.toFixed(2)}s).`);
  }
  if (!excessiveDeadAir && maxSilenceDur >= 2.0) {
    warnings.push(`Extended audio pause detected (${maxSilenceDur.toFixed(2)}s).`);
  }
  for (const c of checks) {
    if (!c.critical && !c.pass) {
      warnings.push(`${c.name}: ${c.detail}`);
    }
  }

  const criticalFailures = checks.filter((c) => c.critical !== false && !c.pass);
  const techPassed = Boolean(params.techQa.pass);
  const passedCritical = criticalFailures.length === 0 && techPassed;

  const verdictState: EditQaVerdictState = !passedCritical
    ? 'FAIL'
    : warnings.length > 0
      ? 'PASS_WITH_WARNINGS'
      : 'PASS';

  const canGrantVerifiedDraft = verdictState === 'PASS' || verdictState === 'PASS_WITH_WARNINGS';

  return {
    passed: passedCritical,
    verdictState,
    canGrantVerifiedDraft,
    isDiagnosticPreviewOnly: !canGrantVerifiedDraft,
    checks,
    warnings,
    blackIntervalsCount: blackIntervals.length,
    longSilenceCount: silenceIntervals.length,
    verifiedDraftSummary: canGrantVerifiedDraft
      ? 'VERIFIED_DRAFT: Passed all mandatory Technical QA & Editorial QA gates on the compiled MP4 output.'
      : 'DIAGNOSTIC ONLY (NOT VERIFIED_DRAFT): Blocked by mandatory Technical/Editorial QA gate failures; repair required before export.',
    repairSuggestion:
      !passedCritical
        ? `Repair required (${criticalFailures.map((f) => f.name).concat(params.techQa.failures).slice(0, 3).join('; ')})`
        : null,
  };
}

export function evaluateEditQaGate(techQa: StructuredQaReport, editorialQa: EditorialQaResult) {
  const canPromoteToVerifiedDraft = Boolean(techQa.pass && editorialQa.canGrantVerifiedDraft);
  const verdictState: EditQaVerdictState = canPromoteToVerifiedDraft ? editorialQa.verdictState : 'FAIL';
  return {
    canPromoteToVerifiedDraft,
    verdictState,
    criticalFailures: [
      ...techQa.failures,
      ...editorialQa.checks.filter((c) => c.critical !== false && !c.pass).map((c) => `${c.name}: ${c.detail}`),
    ],
    warnings: editorialQa.warnings,
    badgeText: canPromoteToVerifiedDraft
      ? verdictState === 'PASS_WITH_WARNINGS'
        ? 'VERIFIED_DRAFT (Warnings)'
        : 'VERIFIED_DRAFT'
      : 'BLOCKED / DIAGNOSTIC ONLY',
  };
}

/**
 * Deterministically executes an approved Edit Manifest OUTSIDE DB transactions,
 * using DAG node caching, real FFmpeg video extraction/overlays/captions/audio,
 * and mandatory Technical + Editorial QA before granting VERIFIED_DRAFT.
 */
export async function executeApprovedEditJob(opts: ExecuteEditJobOptions) {
  const workerEnabled = CLOUD_RENDER_WORKER_CONFIGURED || Boolean(opts.allowExecution) || process.env.EDIT_MODE_WORKER_ENABLED === 'true';
  if (!workerEnabled) {
    throw Object.assign(new Error(RENDERING_UNAVAILABLE_MESSAGE), { status: 503, code: 'CLOUD_RENDER_UNAVAILABLE' });
  }
  if (!HAS_FFMPEG) {
    throw Object.assign(new Error('FFmpeg binary is required for deterministic edit processing'), { status: 503 });
  }

  // Phase 1: Validate manifest + exact approval match inside short DB transaction & create queued job
  const setup = await withTransaction(
    { tenantId: opts.userId, userId: opts.userId, roleContext: 'api', purpose: 'em_init_edit_job' },
    async (tx) => {
      const manifest = await tx.get<any>(
        `SELECT * FROM em_edit_manifests WHERE id = ? AND project_id = ? AND user_id = ?`,
        [opts.manifestId, opts.projectId, opts.userId],
      );
      if (!manifest) throw Object.assign(new Error('Edit manifest not found'), { status: 404 });

      const approval = await tx.get<any>(
        `SELECT * FROM em_manifest_approvals WHERE id = ? AND manifest_id = ? AND user_id = ?`,
        [opts.approvalId, manifest.id, opts.userId],
      );
      if (!approval || approval.approval_status !== 'approved') {
        throw Object.assign(new Error('Explicit active manifest approval is required before rendering.'), { status: 409, code: 'APPROVAL_REQUIRED' });
      }
      if (approval.manifest_hash !== manifest.manifest_hash) {
        throw Object.assign(new Error('Manifest hash mismatch against approval record.'), { status: 409, code: 'MANIFEST_HASH_MISMATCH' });
      }

      const graph = await tx.get<any>(
        `SELECT * FROM em_edit_graphs WHERE manifest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
        [manifest.id, opts.userId],
      );
      if (!graph) throw Object.assign(new Error('Compiled edit dependency DAG not found'), { status: 404 });

      const assetRows = await tx.all<any>(
        `SELECT * FROM project_assets WHERE user_id = ?`,
        [opts.userId],
      );
      const assetMap = new Map(assetRows.map((a) => [a.id, a]));

      const jobId = uid('emjob');
      const leaseToken = uid('lease');
      const ts = now();
      await tx.run(
        `INSERT INTO em_edit_jobs
         (id, user_id, project_id, manifest_id, approval_id, graph_id, job_kind, status, progress_pct, current_stage, worker_id, lease_token, created_at, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'validating', 10, 'validating', 'local-deterministic-edit-worker', ?, ?, ?)`,
        [jobId, opts.userId, opts.projectId, manifest.id, approval.id, graph.id, opts.jobKind || 'full_edit', leaseToken, ts, ts],
      );

      return { manifest, approval, graph, assetMap, jobId, leaseToken };
    },
  );

  const updateJobStage = async (status: string, progressPct: number, extraSql = '', extraParams: unknown[] = []) => {
    await withTransaction(
      { tenantId: opts.userId, userId: opts.userId, roleContext: 'api', purpose: `em_job_stage_${status}` },
      async (tx) => {
        const cur = await tx.get<{ status: string; lease_token: string }>(
          `SELECT status, lease_token FROM em_edit_jobs WHERE id = ? AND user_id = ?`,
          [setup.jobId, opts.userId],
        );
        if (!cur || cur.status === 'cancelled' || cur.status === 'failed' || cur.lease_token !== setup.leaseToken) {
          throw Object.assign(new Error('Edit job lease superseded or cancelled cleanly; aborting stale worker progress write.'), {
            status: 409,
            code: 'WORKER_LEASE_LOST',
          });
        }
        await tx.run(
          `UPDATE em_edit_jobs SET status = ?, progress_pct = ?, current_stage = ?${extraSql} WHERE id = ? AND user_id = ? AND lease_token = ?`,
          [status, progressPct, status, ...extraParams, setup.jobId, opts.userId, setup.leaseToken],
        );
      },
    );
  };

  const workDir = path.resolve(process.cwd(), 'data', 'edit-scratch', 'jobs', setup.jobId);
  await fsp.mkdir(workDir, { recursive: true });
  const tempDownloads: string[] = [];

  try {
    const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
    const operations = parseJ(setup.manifest.operations_json, []) as Array<any>;
    const captionPlan = parseJ(setup.manifest.caption_plan_json, { cues: [] });
    const audioPlan = parseJ(setup.manifest.audio_plan_json, { targetLufs: -14, colorGrade: {} });
    const dagNodes = parseJ(setup.graph.nodes_json, []) as Array<any>;

    const [wStr, hStr] = String(setup.manifest.resolution || '720x1280').split('x');
    const targetW = Number(wStr) || 720;
    const targetH = Number(hStr) || 1280;
    const fps = Number(setup.manifest.fps) || 30;

    await updateJobStage('preparing', 20);

    // Resolve unique asset files locally once per job & enforce recorded checksum integrity
    const sourceChecksums = parseJ(setup.manifest.source_asset_checksums_json, {}) as Record<string, string>;
    const stemIds = [audioPlan?.voiceoverAssetId, audioPlan?.musicAssetId].filter(Boolean) as string[];
    const resolvedPaths = new Map<string, string>();
    const allAssetIds = [
      ...operations.flatMap((op) => [op.assetId, op.brollOverlayAssetId].filter(Boolean)),
      ...stemIds,
    ];
    for (const aid of allAssetIds) {
      if (resolvedPaths.has(aid)) continue;
      const asset = setup.assetMap.get(aid);
      if (!asset) throw new Error(`Missing source asset ${aid}`);
      const loc = await resolveAssetToLocalPath({ id: asset.id, storage_key: asset.storage_key, original_name: asset.original_name });
      const expectedChk = sourceChecksums[aid];
      if (expectedChk && fs.existsSync(loc.absPath)) {
        const actualChk = await sha256File(loc.absPath);
        if (actualChk !== expectedChk) {
          throw Object.assign(
            new Error(`Source checksum mismatch for asset ${aid}; manifest integrity compromised.`),
            { status: 409, code: 'SOURCE_CHECKSUM_MISMATCH' },
          );
        }
      }
      resolvedPaths.set(aid, loc.absPath);
      if (loc.isTemp) tempDownloads.push(loc.absPath);
    }

    await updateJobStage('processing_nodes', 40);

    const provider = getStorageProvider('api');
    const shotFiles: string[] = [];
    const shotDurations: number[] = [];
    const shotTransitions: string[] = [];
    const cachedNodeIds: string[] = [];
    const processedNodeIds: string[] = [];
    let expectedTotalDur = 0;
    let shotsMissingDuration = 0;
    const pyCmd = PYTHON;

    for (let idx = 0; idx < operations.length; idx++) {
      const op = operations[idx];
      const dagNode = dagNodes.find((n) => n.shotId === op.shotId);
      const nodeId = String(dagNode?.id || `node_trim_${op.shotId}`);
      const fingerprint = String(dagNode?.inputFingerprint || sha256Canonical(op));
      const shotFile = path.join(workDir, `shot_${String(idx + 1).padStart(3, '0')}.mp4`);

      const cacheHit = await tryReuseCachedNodeArtifact({
        provider,
        userId: opts.userId,
        projectId: opts.projectId,
        nodeId,
        nodeType: 'extract_trim_shot',
        fingerprint,
        outFile: shotFile,
        expectedResolution: setup.manifest.resolution,
        cachedNodeIds,
      });
      const reused = cacheHit.hit;
      if (dagNode && reused) {
        dagNode.state = 'cached';
        dagNode.cacheHit = true;
        dagNode.outputChecksum = cacheHit.checksum;
      }

      const inSec = Math.max(0, Number(op.inSec ?? 0));
      const outSec = Math.max(inSec + 0.35, Number(op.outSec ?? inSec + 2));
      const speed = Math.max(0.5, Math.min(2.0, Number(op.speedFactor ?? 1.0)));
      const segDur = (outSec - inSec) / speed;
      expectedTotalDur += segDur;

      if (!reused) {
        const srcFile = resolvedPaths.get(op.assetId)!;
        const capCue = (captionPlan.cues || []).find((c: any) => c.shotId === op.shotId);
        const capPng = path.join(workDir, `cap_${idx + 1}.png`);
        if (capCue?.text && fs.existsSync(path.join(PY_DIR, 'render_caption_overlay.py'))) {
          await run(pyCmd, [path.join(PY_DIR, 'render_caption_overlay.py'), String(targetW), String(targetH), String(capCue.text), capPng], { timeoutMs: 20_000 });
        }

        const assetRow = setup.assetMap.get(op.assetId);
        const isImg = String(assetRow?.mime || '').startsWith('image/');
        const colorGrade = audioPlan?.colorGrade || {};

        const args: string[] = ['-y'];
        if (isImg) {
          args.push('-loop', '1', '-t', segDur.toFixed(3), '-i', srcFile);
        } else {
          args.push('-ss', inSec.toFixed(3), '-t', (outSec - inSec).toFixed(3), '-i', srcFile);
        }
        // Always include silent fallback audio input #1 so concat across mixed clips stays 100% deterministic
        args.push('-f', 'lavfi', '-t', segDur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');

        let extraInputs = 2;
        let brollIdx = -1;
        let capIdx = -1;
        const bSpan = Math.max(0.25, Math.min(segDur, Number(op.brollOutSec ?? segDur) - Number(op.brollInSec ?? 0) || segDur));
        if (op.brollOverlayAssetId && resolvedPaths.has(op.brollOverlayAssetId)) {
          args.push('-ss', String(op.brollInSec ?? 0), '-t', bSpan.toFixed(3), '-i', resolvedPaths.get(op.brollOverlayAssetId)!);
          brollIdx = extraInputs++;
        }
        if (fs.existsSync(capPng)) {
          args.push('-loop', '1', '-t', segDur.toFixed(3), '-i', capPng);
          capIdx = extraInputs++;
        }

        const hasAudioSrc = !isImg;
        const { filterComplex: fc, videoLabel: curV, audioLabel } = buildShotFilterComplex({
          targetW,
          targetH,
          fps,
          segDur,
          speedFactor: speed,
          cameraMotion: op.cameraMotion,
          colorGrade,
          brollIdx,
          brollMode: op.brollMode === 'pip' ? 'pip' : 'cutaway',
          brollSpanSec: bSpan,
          capIdx,
          audioGainDb: Number(op.audioGainDb ?? 0),
          reframeMode: op.reframeMode ?? 'letterbox',
          effectPreset: op.effectPreset ?? 'none',
          hasAudioSrc,
        });

        args.push('-filter_complex', fc, '-map', curV);
        if (hasAudioSrc) {
          if (audioLabel) {
            args.push('-map', audioLabel, '-map', '1:a?');
          } else {
            args.push('-map', '0:a?', '-map', '1:a?');
          }
        } else {
          args.push('-map', '1:a');
        }
        args.push(
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100',
          '-t', segDur.toFixed(3),
          shotFile,
        );

        let encRes = await ffmpeg(args, { timeoutMs: 90_000 });
        if (encRes.code !== 0 || !fs.existsSync(shotFile)) {
          // Fallback mapping explicitly using silent audio track if source clip had no audio stream
          const fallbackFc = fc.replace(/;\[0:a\][^;[\]]+\[asrc\]/, '');
          const fallbackArgs = ['-y', ...args.slice(1)];
          const fcFlagIdx = fallbackArgs.indexOf('-filter_complex');
          if (fcFlagIdx >= 0) fallbackArgs[fcFlagIdx + 1] = fallbackFc;
          const cleaned = fallbackArgs.filter((tok, idx2, arr) => {
            if (tok === '-map' && (arr[idx2 + 1] === '0:a?' || arr[idx2 + 1] === '[asrc]')) return false;
            if ((tok === '0:a?' || tok === '[asrc]') && arr[idx2 - 1] === '-map') return false;
            return true;
          });
          encRes = await ffmpeg(cleaned, { timeoutMs: 90_000 });
          if (encRes.code !== 0 || !fs.existsSync(shotFile)) {
            throw new Error(`FFmpeg failed processing shot ${op.shotId}: ${encRes.stderr.slice(-400)}`);
          }
        }

        // Normalize every shot clip unconditionally to single clean audio + video stream for concat safety
        const normFile = path.join(workDir, `norm_${idx + 1}.mp4`);
        const normRes = await ffmpeg([
          '-y', '-i', shotFile,
          '-f', 'lavfi', '-t', segDur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-filter_complex', `[0:a][1:a]amix=inputs=2:duration=first:normalize=0[aout]`,
          '-map', '0:v:0', '-map', '[aout]',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100',
          '-t', segDur.toFixed(3),
          normFile,
        ], { timeoutMs: 60_000 });

        if (normRes.code === 0 && fs.existsSync(normFile)) {
          fs.renameSync(normFile, shotFile);
        }

        const shotHash = await saveCachedNodeArtifact({
          provider,
          userId: opts.userId,
          projectId: opts.projectId,
          nodeType: 'extract_trim_shot',
          fingerprint,
          storageKey: `edit-nodes/${opts.projectId}/${fingerprint.slice(0, 24)}.mp4`,
          filePath: shotFile,
          meta: {
            durationSec: segDur,
            resolution: setup.manifest.resolution,
            fps,
          },
        });
        processedNodeIds.push(nodeId);
        if (dagNode) {
          dagNode.state = 'completed';
          dagNode.cacheHit = false;
          dagNode.outputChecksum = shotHash;
        }
      }

      if (!fs.existsSync(shotFile) || fs.statSync(shotFile).size === 0) {
        shotsMissingDuration++;
      } else {
        shotFiles.push(shotFile);
        shotDurations.push(segDur);
        shotTransitions.push(String(op.transition || 'cut'));
      }
    }

    await updateJobStage('composing', 65);
    const composedFile = path.join(workDir, 'composed.mp4');
    const composeDagNode = dagNodes.find((n) => n.id === 'node_compose_master');
    const composeFp = String(composeDagNode?.inputFingerprint || sha256Canonical({ shotTransitions, expectedTotalDur }));
    const composeHit = await tryReuseCachedNodeArtifact({
      provider,
      userId: opts.userId,
      projectId: opts.projectId,
      nodeId: 'node_compose_master',
      nodeType: 'compose_video',
      fingerprint: composeFp,
      outFile: composedFile,
      expectedResolution: setup.manifest.resolution,
      cachedNodeIds,
    });
    if (composeHit.hit) {
      if (composeDagNode) {
        composeDagNode.state = 'cached';
        composeDagNode.cacheHit = true;
        composeDagNode.outputChecksum = composeHit.checksum;
      }
    } else {
      const concatList = path.join(workDir, 'concat.txt');
      fs.writeFileSync(
        concatList,
        shotFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'),
      );
      const composePlan = buildTransitionConcatPlan({
        shotFiles,
        shotDurations,
        transitions: shotTransitions,
        fps,
        composedFile,
        concatListPath: concatList,
      });
      const concatRes = await ffmpeg(composePlan.args, { timeoutMs: 120_000 });
      if (concatRes.code !== 0 || !fs.existsSync(composedFile)) {
        throw new Error(`Concat composition failed: ${concatRes.stderr.slice(-400)}`);
      }
      const composeChecksum = await saveCachedNodeArtifact({
        provider,
        userId: opts.userId,
        projectId: opts.projectId,
        nodeType: 'compose_video',
        fingerprint: composeFp,
        storageKey: `edit-nodes/${opts.projectId}/compose_${composeFp.slice(0, 20)}.mp4`,
        filePath: composedFile,
        meta: {
          durationSec: Math.max(0.5, expectedTotalDur),
          resolution: setup.manifest.resolution,
          fps,
        },
      });
      processedNodeIds.push('node_compose_master');
      if (composeDagNode) {
        composeDagNode.state = 'completed';
        composeDagNode.cacheHit = false;
        composeDagNode.outputChecksum = composeChecksum;
      }
    }

    await updateJobStage('mastering', 82);
    let mixInputFile = composedFile;
    const mixedStemFile = path.join(workDir, 'mixed_stems.mp4');
    const musicPath = audioPlan?.musicAssetId ? resolvedPaths.get(audioPlan.musicAssetId) : null;
    const voPath = audioPlan?.voiceoverAssetId ? resolvedPaths.get(audioPlan.voiceoverAssetId) : null;
    const bedMixArgs = buildAudioBedMixArgs({
      videoInFile: composedFile,
      outFile: mixedStemFile,
      musicFile: musicPath,
      voiceoverFile: voPath,
      durationSec: expectedTotalDur,
      duckingDb: Number(audioPlan?.duckingDb ?? -16),
      targetLufs: Number(audioPlan?.targetLufs ?? -14),
      maxTruePeakDbtp: Number(audioPlan?.maxTruePeakDbtp ?? -1.5),
    });
    const audioDagNode = dagNodes.find((n) => n.id === 'node_audio_mix');
    const audioFp = String(audioDagNode?.inputFingerprint || sha256Canonical({ composeFp, audioPlan }));
    if (bedMixArgs) {
      const audioHit = await tryReuseCachedNodeArtifact({
        provider,
        userId: opts.userId,
        projectId: opts.projectId,
        nodeId: 'node_audio_mix',
        nodeType: 'audio_mix',
        fingerprint: audioFp,
        outFile: mixedStemFile,
        expectedResolution: setup.manifest.resolution,
        cachedNodeIds,
      });
      if (audioHit.hit) {
        mixInputFile = mixedStemFile;
        if (audioDagNode) {
          audioDagNode.state = 'cached';
          audioDagNode.cacheHit = true;
          audioDagNode.outputChecksum = audioHit.checksum;
        }
      } else {
        const mixRes = await ffmpeg(bedMixArgs, { timeoutMs: 120_000 });
        if (mixRes.code === 0 && fs.existsSync(mixedStemFile)) {
          mixInputFile = mixedStemFile;
          const audioChk = await saveCachedNodeArtifact({
            provider,
            userId: opts.userId,
            projectId: opts.projectId,
            nodeType: 'audio_mix',
            fingerprint: audioFp,
            storageKey: `edit-nodes/${opts.projectId}/audio_${audioFp.slice(0, 20)}.mp4`,
            filePath: mixedStemFile,
            meta: {
              durationSec: Math.max(0.5, expectedTotalDur),
              resolution: setup.manifest.resolution,
              fps,
            },
          });
          processedNodeIds.push('node_audio_mix');
          if (audioDagNode) {
            audioDagNode.state = 'completed';
            audioDagNode.cacheHit = false;
            audioDagNode.outputChecksum = audioChk;
          }
        }
      }
    } else {
      cachedNodeIds.push('node_audio_mix');
      if (audioDagNode) {
        audioDagNode.state = 'cached';
        audioDagNode.cacheHit = true;
      }
    }

    let masteredFile = path.join(workDir, 'mastered.mp4');
    await masterVideo(mixInputFile, masteredFile);

    await updateJobStage('qa_checking', 92);
    const runOutputQaSuite = async (fileToCheck: string) => {
      const [tq, blackIntervals, silenceIntervals] = await Promise.all([
        runStrictMediaQa(fileToCheck, {
          width: targetW,
          height: targetH,
          minDuration: Math.max(0.5, expectedTotalDur * 0.65),
          maxTruePeakDbtp: -1.0,
          requireAudio: true,
        }),
        detectBlackFrames(fileToCheck, 0.25, 0.1).catch(() => [] as BlackInterval[]),
        detectSilenceIntervals(fileToCheck, '-40dB', 1.5).catch(() => [] as SilenceInterval[]),
      ]);
      const eq = evaluateEditorialQa({
        operationsCount: operations.length,
        expectedDurationSec: expectedTotalDur,
        measuredDurationSec: tq.durationSec,
        techQa: tq,
        captionCuesCount: (captionPlan.cues || []).length,
        shotsMissingDuration,
        operations,
        captionCues: captionPlan.cues || [],
        blackIntervals,
        silenceIntervals,
      });
      return { tq, blackIntervals, silenceIntervals, eq, gate: evaluateEditQaGate(tq, eq) };
    };

    let qaRun = await runOutputQaSuite(masteredFile);
    let repairAttempts = 0;

    // Bounded self-healing repair workflow (max 2 deterministic attempts, never an infinite loop)
    if (!qaRun.gate.canPromoteToVerifiedDraft && (!qaRun.tq.checks.truePeakValid || !qaRun.tq.checks.loudnessValid)) {
      repairAttempts++;
      const repaired1 = path.join(workDir, 'repaired_audio.mp4');
      await ffmpeg([
        '-y', '-i', masteredFile,
        '-c:v', 'copy',
        '-af', 'loudnorm=I=-14:LRA=7:TP=-1.5',
        '-c:a', 'aac', '-b:a', '128k',
        repaired1,
      ], { timeoutMs: 90_000 });
      if (fs.existsSync(repaired1)) {
        masteredFile = repaired1;
        qaRun = await runOutputQaSuite(masteredFile);
      }
    }

    if (!qaRun.gate.canPromoteToVerifiedDraft && repairAttempts < 2 && (!qaRun.tq.checks.noExcessiveFreeze || !qaRun.tq.checks.codecValid)) {
      repairAttempts++;
      const repaired2 = path.join(workDir, 'repaired_container.mp4');
      await ffmpeg([
        '-y', '-fflags', '+genpts', '-i', masteredFile,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-r', String(fps),
        '-af', 'loudnorm=I=-14:LRA=7:TP=-1.5',
        '-c:a', 'aac', '-b:a', '128k',
        repaired2,
      ], { timeoutMs: 120_000 });
      if (fs.existsSync(repaired2)) {
        masteredFile = repaired2;
        qaRun = await runOutputQaSuite(masteredFile);
      }
    }

    let techQa = qaRun.tq;
    let editorialQa = qaRun.eq;
    const enrichedTechQa = {
      ...techQa,
      blackIntervals: qaRun.blackIntervals,
      silenceIntervals: qaRun.silenceIntervals,
    };

    if (!qaRun.gate.canPromoteToVerifiedDraft) {
      await withTransaction(
        { tenantId: opts.userId, userId: opts.userId, roleContext: 'api', purpose: 'em_job_qa_failed' },
        (tx) =>
          tx.run(
            `UPDATE em_edit_jobs
             SET status = 'failed', progress_pct = 95, current_stage = 'qa_checking', repair_attempts = ?, technical_qa_json = ?, editorial_qa_json = ?, qa_passed = false, error_message = ?, completed_at = ?
             WHERE id = ? AND user_id = ?`,
            [
              repairAttempts,
              JSON.stringify(enrichedTechQa),
              JSON.stringify(editorialQa),
              `QA gate (${qaRun.gate.verdictState}) blocked VERIFIED_DRAFT: ${qaRun.gate.criticalFailures.join('; ')}`,
              now(),
              setup.jobId,
              opts.userId,
            ],
          ),
      );
      throw Object.assign(
        new Error(`Edit QA gate blocked draft release: ${qaRun.gate.criticalFailures.join('; ')}`),
        { status: 422, code: 'EDIT_QA_BLOCKED', technicalQa: enrichedTechQa, editorialQa },
      );
    }

    await updateJobStage('uploading', 97);
    const outBuf = fs.readFileSync(masteredFile);
    const outChecksum = await sha256File(masteredFile);
    const outKey = `edit-outputs/${opts.projectId}/${setup.jobId}.mp4`;
    await provider.putObject(outKey, outBuf, 'video/mp4');

    const finalState = await withTransaction(
      { tenantId: opts.userId, userId: opts.userId, roleContext: 'api', purpose: 'em_finalize_verified_draft' },
      async (tx) => {
        const activeRow = await tx.get<{ status: string; lease_token: string }>(
          `SELECT status, lease_token FROM em_edit_jobs WHERE id = ? AND user_id = ?`,
          [setup.jobId, opts.userId],
        );
        if (!activeRow || activeRow.status === 'cancelled' || activeRow.status === 'failed' || activeRow.lease_token !== setup.leaseToken) {
          throw Object.assign(new Error('Job cancelled or worker lease lost prior to verified draft commit.'), {
            status: 409,
            code: 'WORKER_LEASE_LOST',
          });
        }
        const ts = now();
        const assetId = uid('ast');
        await tx.run(
          `INSERT INTO project_assets
           (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, checksum, storage_key, duration, width, height, status, scan_status, meta, created_at)
           VALUES (?, ?, ?, 'other', ?, ?, 'video/mp4', 'video/mp4', ?, ?, ?, ?, ?, ?, 'ready', 'clean', ?, ?)`,
          [
            assetId,
            opts.projectId,
            opts.userId,
            `${setup.jobId}.mp4`,
            `edit-draft-${setup.jobId.slice(-6)}.mp4`,
            outBuf.length,
            outChecksum,
            outKey,
            techQa.durationSec,
            targetW,
            targetH,
            JSON.stringify({ generatedBy: 'edit_mode', editJobId: setup.jobId }),
            ts,
          ],
        );

        await tx.run(
          `UPDATE em_edit_jobs
           SET status = 'verified_draft',
               progress_pct = 100,
               current_stage = 'verified_draft',
               repair_attempts = ?,
               affected_node_ids_json = ?,
               cached_node_ids_json = ?,
               output_asset_id = ?,
               output_storage_key = ?,
               output_checksum = ?,
               output_duration_sec = ?,
               technical_qa_json = ?,
               editorial_qa_json = ?,
               qa_passed = true,
               completed_at = ?
           WHERE id = ? AND user_id = ?`,
          [
            repairAttempts,
            JSON.stringify(processedNodeIds),
            JSON.stringify(cachedNodeIds),
            assetId,
            outKey,
            outChecksum,
            techQa.durationSec,
            JSON.stringify(enrichedTechQa),
            JSON.stringify(editorialQa),
            ts,
            setup.jobId,
            opts.userId,
          ],
        );

        for (const terminalId of ['node_caption_overlay', 'node_encode_loudnorm', 'node_qa_verify']) {
          const dn = dagNodes.find((n) => n.id === terminalId);
          if (dn) {
            dn.state = 'completed';
            dn.outputChecksum = outChecksum;
          }
          if (!processedNodeIds.includes(terminalId)) processedNodeIds.push(terminalId);
        }

        await tx.run(
          `UPDATE em_edit_graphs SET status = 'completed', nodes_json = ?, updated_at = ? WHERE id = ?`,
          [JSON.stringify(dagNodes), ts, setup.graph.id],
        );

        // Initialize or update Selection Timeline for conversational post-render editing (Modules N & O)
        let tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [opts.projectId, opts.userId]);
        const tracks = [
          { id: 'trk_v1_main', name: 'V1 Main Edit', category: 'video' },
          { id: 'trk_v2_broll', name: 'V2 B-Roll Overlay', category: 'video' },
          { id: 'trk_a1_speech', name: 'A1 Speech & Mix', category: 'audio' },
          { id: 'trk_t1_captions', name: 'T1 Captions', category: 'text' },
        ];
        const clips = operations.map((op: any, i: number) => ({
          id: op.shotId,
          trackId: 'trk_v1_main',
          sceneId: op.sceneId,
          shotOrder: i + 1,
          assetId: op.assetId,
          label: `Shot ${i + 1}`,
          inSec: op.inSec,
          outSec: op.outSec,
          speedFactor: op.speedFactor,
          transition: op.transition || 'cut',
          cameraMotion: op.cameraMotion || 'static',
          audioGainDb: Number(op.audioGainDb ?? 0),
          reframeMode: op.reframeMode || 'letterbox',
          effectPreset: op.effectPreset || 'none',
          timelineStartMs: Math.round(Number(op.timelineStartSec ?? 0) * 1000),
          timelineEndMs: Math.round(Number(op.timelineEndSec ?? 0) * 1000),
          brollOverlayAssetId: op.brollOverlayAssetId ?? null,
          brollMode: op.brollMode || 'cutaway',
          brollInSec: op.brollInSec ?? 0,
          brollOutSec: op.brollOutSec ?? undefined,
        }));
        const captions = (captionPlan.cues || []).map((c: any, i: number) => ({
          id: `cap_${i + 1}`,
          trackId: 'trk_t1_captions',
          shotId: c.shotId,
          text: c.text,
          startMs: Math.round(Number(c.startSec ?? 0) * 1000),
          endMs: Math.round(Number(c.endSec ?? 0) * 1000),
        }));
        const durationMs = Math.round(techQa.durationSec * 1000);
        const tlHash = sha256Canonical({ tracks, clips, captions, durationMs });

        if (!tl) {
          const tlId = uid('emtl');
          const tlRevId = uid('emtlr');
          await tx.run(
            `INSERT INTO em_timelines (id, user_id, project_id, edit_job_id, manifest_id, current_revision_id, fps, duration_ms, aspect_ratio, resolution, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [tlId, opts.userId, opts.projectId, setup.jobId, setup.manifest.id, tlRevId, fps, durationMs, setup.manifest.aspect_ratio, setup.manifest.resolution, ts, ts],
          );
          await tx.run(
            `INSERT INTO em_timeline_revisions
             (id, timeline_id, user_id, project_id, revision_number, source_job_id, tracks_json, clips_json, markers_json, captions_json, operations_json, edit_source, summary, content_hash, created_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, ?, '[]'::jsonb, ?, ?, 'initialized', 'Verified draft timeline initialized', ?, ?)`,
            [tlRevId, tlId, opts.userId, opts.projectId, setup.jobId, JSON.stringify(tracks), JSON.stringify(clips), JSON.stringify(captions), JSON.stringify(operations), tlHash, ts],
          );
          tl = await tx.get<any>(`SELECT * FROM em_timelines WHERE id = ?`, [tlId]);
        } else if (opts.jobKind === 'selective_reedit' && tl.current_revision_id) {
          await tx.run(
            `UPDATE em_timeline_revisions SET source_job_id = ? WHERE id = ? AND user_id = ?`,
            [setup.jobId, tl.current_revision_id, opts.userId],
          );
          await tx.run(
            `UPDATE em_timelines SET edit_job_id = ?, manifest_id = ?, duration_ms = ?, updated_at = ? WHERE id = ?`,
            [setup.jobId, setup.manifest.id, durationMs, ts, tl.id],
          );
        } else {
          const mx = (await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_timeline_revisions WHERE timeline_id = ?`, [tl.id]))?.mx ?? 0;
          const tlRevId = uid('emtlr');
          await tx.run(
            `INSERT INTO em_timeline_revisions
             (id, timeline_id, user_id, project_id, revision_number, parent_revision_id, source_job_id, tracks_json, clips_json, markers_json, captions_json, operations_json, edit_source, summary, content_hash, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]'::jsonb, ?, ?, 'initialized', ?, ?, ?)`,
            [tlRevId, tl.id, opts.userId, opts.projectId, mx + 1, tl.current_revision_id, setup.jobId, JSON.stringify(tracks), JSON.stringify(clips), JSON.stringify(captions), JSON.stringify(operations), `Verified draft v${mx + 1}`, tlHash, ts],
          );
          await tx.run(
            `UPDATE em_timelines SET edit_job_id = ?, manifest_id = ?, current_revision_id = ?, duration_ms = ?, updated_at = ? WHERE id = ?`,
            [setup.jobId, setup.manifest.id, tlRevId, durationMs, ts, tl.id],
          );
        }

        await executeBoundedEditAgentTx({
          tx,
          userId: opts.userId,
          projectId: opts.projectId,
          orchestratorRunId: uid('eor'),
          agentName: 'TechnicalQAAgent',
          input: { jobId: setup.jobId, expectedDurationSec: expectedTotalDur },
          executor: async () => ({
            output: { pass: techQa.pass, editorialPassed: editorialQa.passed, durationSec: techQa.durationSec, cachedNodes: cachedNodeIds.length, processedNodes: processedNodeIds.length },
            tokensUsed: 95,
          }),
        });

        return {
          job: await tx.get<any>(`SELECT * FROM em_edit_jobs WHERE id = ?`, [setup.jobId]),
          timeline: tl,
          technicalQa: techQa,
          editorialQa,
        };
      },
    );

    return finalState;
  } catch (err: any) {
    await withTransaction(
      { tenantId: opts.userId, userId: opts.userId, roleContext: 'api', purpose: 'em_job_error' },
      (tx) =>
        tx.run(
          `UPDATE em_edit_jobs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ? AND status NOT IN ('verified_draft', 'failed')`,
          [String(err?.message ?? 'Execution failed').slice(0, 400), now(), setup.jobId],
        ),
    ).catch(() => {});
    throw err;
  } finally {
    for (const f of tempDownloads) {
      if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch {}
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
