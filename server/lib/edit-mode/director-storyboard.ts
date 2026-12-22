import { now, uid, type TxClient } from '../../db.ts';
import { sha256Canonical } from '../canonical-hash.ts';
import { loadPinnedReStyleForProjectTx } from '../reverse-engineering/foundry-service.ts';
import { executeBoundedEditAgentTx } from './agents.ts';
import { compileEditDependencyGraph } from './edit-dag.ts';

export const EDIT_RENDERER_CAPABILITIES = {
  engineId: 'framora-edit-ffmpeg@1.0',
  videoOps: ['trim', 'concat', 'scale_crop_reframe', 'overlay_broll', 'speed_pts', 'color_eq', 'crossfade_cut'],
  audioOps: ['loudnorm_ebur128', 'sidechain_ducking', 'volume_gain', 'music_bed'],
  captionOps: ['drawtext_safe_zone'],
  maxSpeedFactor: 2.0,
  minSpeedFactor: 0.5,
  supportedAspectRatios: ['9:16', '16:9', '1:1', '4:5'] as const,
} as const;

const CUE_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'your', 'into', 'about',
  'what', 'have', 'just', 'then', 'when', 'here', 'there', 'video', 'clip',
  'file', 'mp4', 'mov', 'webm', 'png', 'jpg', 'jpeg', 'wav', 'mp3', 'make',
  'edit', 'add', 'use', 'show', 'some', 'more', 'very', 'over', 'after',
]);

export function tokenizeCueText(text: string | null | undefined): string[] {
  if (!text) return [];
  const raw = String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter((tok) => tok.length >= 3 && !CUE_STOP_WORDS.has(tok));
  return Array.from(new Set(raw));
}

export interface BrollCandidateInput {
  mediaId: string;
  assetId: string;
  originalName: string;
  mediaRole: string;
  durationSec: number | null;
  subjectSummary?: string | null;
  notes?: string | null;
  cameraType?: string | null;
  stabilityScore?: number | null;
  sharpnessScore?: number | null;
  transcriptText?: string | null;
  segments: Array<{
    id: string;
    startSec: number;
    endSec: number;
    durationSec: number;
    visualSummary: string;
    cameraFraming: string;
    tags: string[];
    qualityScore: number;
    energyScore: number;
    isBestTake: boolean;
  }>;
}

export interface ScoredBrollMatch {
  assetId: string;
  mediaId: string;
  name: string;
  segmentId: string | null;
  suggestedInSec: number;
  suggestedOutSec: number;
  score: number;
  reason: string;
  matchedKeywords: string[];
  cameraFraming: string | null;
  qualityScore: number;
}

/**
 * Multi-signal semantic B-roll & visual cutaway matcher (EDITMODE §8).
 * Never matches on filename alone: evaluates spoken transcript cues, visual tags,
 * segment summaries, camera framing complementarity, clip quality/stability, duration fit,
 * and repetition penalty.
 */
export function scoreBrollCandidatesForShot(params: {
  shotCueText: string;
  shotFraming?: string | null;
  targetDurationSec: number;
  candidates: BrollCandidateInput[];
  usedAssetCounts?: Record<string, number>;
  lastUsedAssetId?: string | null;
}): ScoredBrollMatch[] {
  const cueTokens = new Set(tokenizeCueText(params.shotCueText));
  const usedCounts = params.usedAssetCounts || {};
  const results: ScoredBrollMatch[] = [];

  for (const cand of params.candidates) {
    const segPool =
      cand.segments.length > 0
        ? cand.segments
        : [
            {
              id: '',
              startSec: 0,
              endSec: Math.max(1.5, Math.min(Number(cand.durationSec ?? params.targetDurationSec), params.targetDurationSec)),
              durationSec: Math.max(1.5, Number(cand.durationSec ?? params.targetDurationSec)),
              visualSummary: cand.subjectSummary || cand.notes || 'Visual cutaway footage',
              cameraFraming: cand.cameraType || 'medium',
              tags: [],
              qualityScore: 0.72,
              energyScore: 0.55,
              isBestTake: false,
            },
          ];

    let bestSegMatch: ScoredBrollMatch | null = null;
    for (const seg of segPool) {
      // Deliberately omit cand.originalName from semantic matching corpus (no filename-only matching)
      const semanticText = [
        cand.subjectSummary || '',
        cand.notes || '',
        cand.cameraType || '',
        cand.transcriptText || '',
        seg.visualSummary || '',
        seg.cameraFraming || '',
        ...(Array.isArray(seg.tags) ? seg.tags : []),
      ].join(' ');
      const candTokens = tokenizeCueText(semanticText);
      const matchedKeywords = candTokens.filter((t) => cueTokens.has(t));

      const lexicalScore = Math.min(4.8, matchedKeywords.length * 1.45);
      const framingDiffBonus =
        params.shotFraming && seg.cameraFraming && seg.cameraFraming !== params.shotFraming ? 1.15 : 0.45;
      const qualityBonus =
        Math.max(0, Math.min(1, Number(seg.qualityScore ?? 0.7))) * 1.9 +
        Math.max(0, Math.min(1, Number(cand.stabilityScore ?? 0.65))) * 0.65 +
        (seg.isBestTake ? 0.55 : 0);
      const durationFit =
        seg.durationSec >= Math.min(1.2, params.targetDurationSec * 0.6) ? 0.85 : -0.9;
      const usedBefore = usedCounts[cand.assetId] ?? 0;
      const repetitionPenalty =
        usedBefore * 2.1 + (params.lastUsedAssetId === cand.assetId ? 2.5 : 0);

      const rawScore = 1.6 + lexicalScore + framingDiffBonus + qualityBonus + durationFit - repetitionPenalty;
      const clampedScore = Number(Math.max(0.5, Math.min(9.9, rawScore)).toFixed(2));
      const clipSpan = Math.min(
        Math.max(0.6, params.targetDurationSec),
        Math.max(0.6, seg.endSec - seg.startSec || params.targetDurationSec),
      );
      const inSec = Number(Math.max(0, seg.startSec).toFixed(2));
      const outSec = Number((inSec + clipSpan).toFixed(2));

      const reasonParts: string[] = [];
      if (matchedKeywords.length > 0) {
        reasonParts.push(`Matched cues [${matchedKeywords.slice(0, 3).join(', ')}]`);
      } else {
        reasonParts.push(`Complementary ${seg.cameraFraming || 'medium'} cutaway`);
      }
      reasonParts.push(`quality ${(Number(seg.qualityScore ?? 0.7) * 100).toFixed(0)}%`);
      if (usedBefore === 0) reasonParts.push('fresh unused clip');

      const candidateMatch: ScoredBrollMatch = {
        assetId: cand.assetId,
        mediaId: cand.mediaId,
        name: cand.originalName,
        segmentId: seg.id || null,
        suggestedInSec: inSec,
        suggestedOutSec: outSec,
        score: clampedScore,
        reason: reasonParts.join(' · '),
        matchedKeywords: matchedKeywords.slice(0, 6),
        cameraFraming: seg.cameraFraming || null,
        qualityScore: Math.max(0, Math.min(1, Number(seg.qualityScore ?? 0.7))),
      };
      if (!bestSegMatch || candidateMatch.score > bestSegMatch.score) {
        bestSegMatch = candidateMatch;
      }
    }
    if (bestSegMatch) results.push(bestSegMatch);
  }

  results.sort((a, b) => b.score - a.score || a.assetId.localeCompare(b.assetId));
  return results;
}

export interface EditStoryboardShot {
  id: string;
  order: number;
  title: string;
  assetId: string;
  originalName: string;
  mediaRole: string;
  inSec: number;
  outSec: number;
  durationSec: number;
  speedFactor: number;
  transition: 'cut' | 'crossfade' | 'slide' | 'wipe';
  cameraMotion: 'static' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right';
  brollOverlayAssetId?: string | null;
  brollInSec?: number;
  brollOutSec?: number;
  captionText: string;
  audioGainDb: number;
  reframeMode?: 'letterbox' | 'smart_crop_center' | 'subject_left' | 'subject_right';
  effectPreset?: 'none' | 'cinematic_warm' | 'cool_contrast' | 'soft_glow' | 'film_grain';
  locked: boolean;
}

export interface EditStoryboardScene {
  id: string;
  order: number;
  title: string;
  durationSec: number;
  locked: boolean;
  notes: string;
  shots: EditStoryboardShot[];
}

export interface EditStoryboardHierarchy {
  videoTitle: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  resolution: string;
  fps: number;
  totalDurationSec: number;
  sourceMode: 'native_project' | 'flattened_video' | 'multi_clip';
  shotsCount: number;
  sequences: Array<{
    id: string;
    order: number;
    title: string;
    scenes: EditStoryboardScene[];
  }>;
}

export function resolutionForAspectRatio(aspectRatio: string): string {
  if (aspectRatio === '16:9') return '1280x720';
  if (aspectRatio === '1:1') return '1080x1080';
  if (aspectRatio === '4:5') return '1080x1350';
  return '720x1280';
}

async function computeBriefClarificationsTx(
  tx: TxClient,
  params: { userId: string; projectId: string; editingGoal: string },
): Promise<string[]> {
  const media = await tx.all<{ media_role: string; inspection_status: string }>(
    `SELECT media_role, inspection_status FROM em_project_media WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const clarifications: string[] = [];
  if (media.length === 0) {
    clarifications.push('Upload at least one raw footage, B-roll, or existing video asset before generating cuts.');
    return clarifications;
  }
  const hasPrimary = media.some((m) => ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(m.media_role));
  const hasBroll = media.some((m) => ['b_roll', 'image_graphic'].includes(m.media_role));
  const hasMusic = media.some((m) => m.media_role === 'music');
  const goalLower = params.editingGoal.toLowerCase();

  if (!hasPrimary) {
    clarifications.push('No A-roll / primary video clip is tagged yet; upload raw footage or mark one video as Primary Footage.');
  }
  if (/\b(b-?roll|cutaway)\b/.test(goalLower) && !hasBroll) {
    clarifications.push('Editing goal requests B-roll cutaways, but no B-roll or graphic assets are uploaded yet.');
  }
  if (/\b(music|soundtrack|beat)\b/.test(goalLower) && !hasMusic) {
    clarifications.push('Editing goal requests background music; upload an audio track tagged Music to include a ducked music bed.');
  }
  if (/\b(caption|subtitle)\b/.test(goalLower)) {
    const readyTr = await tx.get<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM em_transcripts WHERE project_id = ? AND user_id = ? AND status = 'ready'`,
      [params.projectId, params.userId],
    );
    if ((readyTr?.c ?? 0) === 0) {
      clarifications.push('No ready transcript or .srt/.vtt caption track is attached yet; attach captions or transcribe speech for synced subtitles.');
    }
  }
  return clarifications;
}

export async function createEditBriefTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    styleRecipeId?: string | null;
    title: string;
    editingGoal: string;
    targetPlatform?: string;
    aspectRatio?: string;
    targetDurationSec?: number;
    captionStyle?: string;
    colorDirection?: string;
    audioDirection?: string;
    constraints?: Record<string, unknown>;
  },
) {
  const proj = await tx.get<any>(`SELECT id, aspect_ratio FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [params.projectId, params.userId]);
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  let styleRevId: string | null = null;
  if (params.styleRecipeId) {
    const sty = await tx.get<any>(`SELECT id, current_revision_id FROM em_style_recipes WHERE id = ? AND user_id = ?`, [params.styleRecipeId, params.userId]);
    if (!sty) throw Object.assign(new Error('Style recipe not found'), { status: 404 });
    styleRevId = sty.current_revision_id ?? null;
  }

  const clarifications = await computeBriefClarificationsTx(tx, {
    userId: params.userId,
    projectId: params.projectId,
    editingGoal: params.editingGoal,
  });

  const ts = now();
  const id = uid('ebrf');
  await tx.run(
    `INSERT INTO em_edit_briefs
     (id, user_id, project_id, style_recipe_id, style_revision_id, title, editing_goal, target_platform, aspect_ratio, target_duration_sec, caption_style, color_direction, audio_direction, constraints_json, clarification_questions_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.userId,
      params.projectId,
      params.styleRecipeId ?? null,
      styleRevId,
      params.title,
      params.editingGoal,
      params.targetPlatform || 'youtube_shorts',
      params.aspectRatio || proj.aspect_ratio || '9:16',
      params.targetDurationSec ?? 45,
      params.captionStyle || 'bold_clean',
      params.colorDirection || 'neutral_balanced',
      params.audioDirection || 'voice_forward_ducking',
      JSON.stringify(params.constraints ?? {}),
      JSON.stringify(clarifications),
      clarifications.length > 0 ? 'draft' : 'ready',
      ts,
      ts,
    ],
  );
  return tx.get<any>(`SELECT * FROM em_edit_briefs WHERE id = ?`, [id]);
}

export async function updateEditBriefTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    briefId: string;
    title?: string;
    editingGoal?: string;
    targetPlatform?: string;
    aspectRatio?: string;
    targetDurationSec?: number;
    captionStyle?: string;
    colorDirection?: string;
    audioDirection?: string;
    styleRecipeId?: string | null;
    constraints?: Record<string, unknown>;
  },
) {
  const existing = await tx.get<any>(
    `SELECT * FROM em_edit_briefs WHERE id = ? AND project_id = ? AND user_id = ?`,
    [params.briefId, params.projectId, params.userId],
  );
  if (!existing) throw Object.assign(new Error('EditBrief not found'), { status: 404 });

  let nextStyleId = existing.style_recipe_id as string | null;
  let nextStyleRevId = existing.style_revision_id as string | null;
  if (params.styleRecipeId !== undefined) {
    if (params.styleRecipeId) {
      const sty = await tx.get<any>(
        `SELECT id, current_revision_id FROM em_style_recipes WHERE id = ? AND user_id = ?`,
        [params.styleRecipeId, params.userId],
      );
      if (!sty) throw Object.assign(new Error('Style recipe not found'), { status: 404 });
      nextStyleId = sty.id;
      nextStyleRevId = sty.current_revision_id ?? null;
    } else {
      nextStyleId = null;
      nextStyleRevId = null;
    }
  }

  const nextGoal = params.editingGoal ?? existing.editing_goal;
  const clarifications = await computeBriefClarificationsTx(tx, {
    userId: params.userId,
    projectId: params.projectId,
    editingGoal: nextGoal,
  });
  const ts = now();
  await tx.run(
    `UPDATE em_edit_briefs
     SET style_recipe_id = ?, style_revision_id = ?, title = ?, editing_goal = ?, target_platform = ?, aspect_ratio = ?, target_duration_sec = ?, caption_style = ?, color_direction = ?, audio_direction = ?, constraints_json = ?, clarification_questions_json = ?, status = ?, updated_at = ?
     WHERE id = ? AND project_id = ? AND user_id = ?`,
    [
      nextStyleId,
      nextStyleRevId,
      params.title ?? existing.title,
      nextGoal,
      params.targetPlatform ?? existing.target_platform,
      params.aspectRatio ?? existing.aspect_ratio,
      params.targetDurationSec ?? existing.target_duration_sec,
      params.captionStyle ?? existing.caption_style,
      params.colorDirection ?? existing.color_direction,
      params.audioDirection ?? existing.audio_direction,
      JSON.stringify(
        params.constraints ??
          (typeof existing.constraints_json === 'string'
            ? JSON.parse(existing.constraints_json || '{}')
            : existing.constraints_json ?? {}),
      ),
      JSON.stringify(clarifications),
      clarifications.length > 0 ? 'draft' : 'ready',
      ts,
      params.briefId,
      params.projectId,
      params.userId,
    ],
  );
  return tx.get<any>(`SELECT * FROM em_edit_briefs WHERE id = ?`, [params.briefId]);
}

export async function generateEditStoryboardTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    editBriefId?: string | null;
    styleRecipeId?: string | null;
    goal?: string;
    aspectRatio?: '9:16' | '16:9' | '1:1';
    targetDurationSec?: number;
    removeSilences?: boolean;
  },
) {
  const proj = await tx.get<any>(`SELECT id, COALESCE(title, name) AS name, aspect_ratio FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [params.projectId, params.userId]);
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  const media = await tx.all<any>(
    `SELECT m.*, a.original_name, a.mime
     FROM em_project_media m
     JOIN project_assets a ON a.id = m.asset_id
     WHERE m.project_id = ? AND m.user_id = ?
     ORDER BY m.created_at ASC`,
    [params.projectId, params.userId],
  );
  if (media.length === 0) {
    throw Object.assign(new Error('Register and analyze at least one media asset in Edit Studio before generating an Edit Storyboard.'), { status: 400 });
  }

  const segments = await tx.all<any>(
    `SELECT s.*, m.media_role, a.original_name
     FROM em_media_segments s
     JOIN em_project_media m ON m.id = s.media_id
     JOIN project_assets a ON a.id = s.asset_id
     WHERE s.project_id = ? AND s.user_id = ?
     ORDER BY s.quality_score DESC, s.segment_index ASC`,
    [params.projectId, params.userId],
  );

  const transcripts = await tx.all<any>(
    `SELECT * FROM em_transcripts WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const activeBrief = params.editBriefId
    ? await tx.get<any>(`SELECT * FROM em_edit_briefs WHERE id = ? AND project_id = ? AND user_id = ?`, [
        params.editBriefId,
        params.projectId,
        params.userId,
      ])
    : await tx.get<any>(
        `SELECT * FROM em_edit_briefs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [params.projectId, params.userId],
      );
  if (params.editBriefId && !activeBrief) {
    throw Object.assign(new Error('EditBrief not found'), { status: 404 });
  }

  const trByAsset = new Map(transcripts.map((t) => [t.asset_id, t]));
  const effectiveStyleRecipeIdPre: string | null = params.styleRecipeId ?? activeBrief?.style_recipe_id ?? null;

  const pinnedRe = !effectiveStyleRecipeIdPre
    ? await loadPinnedReStyleForProjectTx(tx, params.userId, params.projectId)
    : null;
  const fallbackRecipe = !effectiveStyleRecipeIdPre
    ? (pinnedRe?.style?.linked_em_recipe_id
        ? await tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ? AND user_id = ?`, [pinnedRe.style.linked_em_recipe_id, params.userId])
        : await tx.get<any>(
            `SELECT * FROM em_style_recipes WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) AND is_archived = FALSE ORDER BY updated_at DESC LIMIT 1`,
            [params.userId, params.projectId],
          ))
    : null;
  const effectiveStyleRecipeId: string | null = effectiveStyleRecipeIdPre ?? fallbackRecipe?.id ?? null;

  let styleRev: any = null;
  if (effectiveStyleRecipeId) {
    const sty = await tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ? AND user_id = ?`, [effectiveStyleRecipeId, params.userId]);
    if (sty?.current_revision_id) {
      styleRev = await tx.get<any>(`SELECT * FROM em_style_recipe_revisions WHERE id = ?`, [sty.current_revision_id]);
    }
  }

  const hasNative = media.some((m) => m.source_origin === 'native_framora_project');
  const hasFlattened = media.some((m) => Boolean(m.is_flattened_warning) || m.source_origin === 'flattened_import');
  const sourceMode: 'native_project' | 'flattened_video' | 'multi_clip' =
    hasNative ? 'native_project' : hasFlattened ? 'flattened_video' : 'multi_clip';

  const ratio: '9:16' | '16:9' | '1:1' = (params.aspectRatio || activeBrief?.aspect_ratio || proj.aspect_ratio || '9:16') as any;
  const targetSec = Math.max(2, Math.min(300, Number(params.targetDurationSec ?? activeBrief?.target_duration_sec ?? 15)));
  const effectiveGoal = params.goal || activeBrief?.editing_goal || '';

  const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
  const pacingRules = parseJ(styleRev?.pacing_rules_json, { avgShotSec: 2.5, silenceGapMaxSec: 0.35 });
  const transRules = parseJ(styleRev?.transition_rules_json, { primary: 'cut' });
  const brollFreqRules = parseJ(styleRev?.broll_frequency_json, { intervalSec: 4.5, minCoverageRatio: 0.35 });

  const aRollMedia = media.filter((m) => ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(m.media_role));
  const bRollMedia = media.filter((m) => ['b_roll', 'image_graphic'].includes(m.media_role));
  const primaryList = aRollMedia.length > 0 ? aRollMedia : media.filter((m) => String(m.mime).startsWith('video/'));

  const brollCandidates: BrollCandidateInput[] = bRollMedia.map((bm) => {
    const bmProbe = parseJ(bm.probe_json, {});
    const bmTr = trByAsset.get(bm.asset_id);
    const bmSegs = segments
      .filter((s) => s.media_id === bm.id || s.asset_id === bm.asset_id)
      .map((s) => ({
        id: String(s.id),
        startSec: Number(s.start_sec ?? 0),
        endSec: Number(s.end_sec ?? 0),
        durationSec: Number(s.duration_sec ?? 0),
        visualSummary: String(s.visual_summary || ''),
        cameraFraming: String(s.camera_framing || 'medium'),
        tags: parseJ(s.tags_json, []),
        qualityScore: Number(s.quality_score ?? 0.65),
        energyScore: Number(s.energy_score ?? 0.5),
        isBestTake: Boolean(s.is_best_take),
      }));
    return {
      mediaId: String(bm.id),
      assetId: String(bm.asset_id),
      originalName: String(bm.original_name || bm.asset_id),
      mediaRole: String(bm.media_role || 'b_roll'),
      durationSec: typeof bmProbe.duration === 'number' ? Number(bmProbe.duration) : bm.duration ?? null,
      subjectSummary: bm.subject_summary ?? null,
      notes: bm.notes ?? null,
      cameraType: bm.camera_type ?? null,
      stabilityScore: typeof bm.stability_score === 'number' ? bm.stability_score : null,
      sharpnessScore: typeof bm.sharpness_score === 'number' ? bm.sharpness_score : null,
      transcriptText: bmTr?.full_text ?? null,
      segments: bmSegs,
    };
  });

  const cutDecisions: Array<Record<string, unknown>> = [];
  const brollMatches: Array<Record<string, unknown>> = [];
  const missingFootage: Array<string> = [];
  const shots: EditStoryboardShot[] = [];

  if (primaryList.length === 0) {
    missingFootage.push('No video footage found; upload MP4/MOV/WebM footage for editing cuts.');
  }

  let accumulatedSec = 0;
  let order = 1;
  const usedBrollCounts: Record<string, number> = {};
  let lastUsedBrollAssetId: string | null = null;
  const avgShotTargetSec = Math.max(1.0, Number(pacingRules.avgShotSec ?? 2.5));
  const brollCadence = Math.max(1, Math.min(4, Math.round(Number(brollFreqRules.intervalSec ?? 4.5) / avgShotTargetSec)));

  for (const m of primaryList) {
    const probe = parseJ(m.probe_json, {});
    const totalDur = Math.max(0.8, Number(probe.duration ?? 4));
    const silences = parseJ(m.silence_intervals_json, []) as Array<{ startSec: number; endSec: number; durationSec: number }>;
    const tr = trByAsset.get(m.asset_id);
    const trWords = parseJ(tr?.words_json, []) as Array<{ word: string; startSec: number; endSec: number }>;
    const assetSegs = segments.filter((s) => s.asset_id === m.asset_id);

    // Build speech-active keep ranges excluding leading/trailing silence if removeSilences !== false
    let keepRanges: Array<{ startSec: number; endSec: number; reason: string }> = [];
    if (params.removeSilences !== false && silences.length > 0 && totalDur > 1.2) {
      let cur = 0;
      for (const s of silences) {
        if (s.startSec - cur >= 0.6) {
          keepRanges.push({ startSec: cur, endSec: s.startSec, reason: 'Speech / active action before pause' });
        }
        if (s.durationSec >= 0.45) {
          cutDecisions.push({
            assetId: m.asset_id,
            action: 'trim_silence',
            removedRangeSec: [s.startSec, s.endSec],
            reason: `Removed ${s.durationSec.toFixed(2)}s silence interval per pacing rule`,
          });
        }
        cur = Math.min(totalDur, s.endSec);
      }
      if (totalDur - cur >= 0.6) {
        keepRanges.push({ startSec: cur, endSec: totalDur, reason: 'Remaining active segment' });
      }
    }
    if (keepRanges.length === 0) {
      if (assetSegs.length > 0) {
        keepRanges = assetSegs.slice(0, 4).map((s) => ({
          startSec: Number(s.start_sec),
          endSec: Number(s.end_sec),
          reason: s.is_best_take ? 'Best-take ranked segment' : 'Detected shot segment',
        }));
      } else {
        keepRanges = [{ startSec: 0, endSec: Math.min(totalDur, Math.max(1, targetSec - accumulatedSec)), reason: 'Full source clip bounded to target duration' }];
      }
    }

    for (const kr of keepRanges) {
      if (accumulatedSec >= targetSec) break;
      const inSec = Number(Math.max(0, kr.startSec).toFixed(3));
      const rawOut = Math.min(totalDur, kr.endSec, inSec + avgShotTargetSec);
      const outSec = Number(Math.max(inSec + 0.5, rawOut).toFixed(3));
      const dur = Number((outSec - inSec).toFixed(3));
      if (dur <= 0.3) continue;

      const wordsInWin = trWords.filter((w) => w.startSec >= inSec && w.startSec <= outSec).map((w) => w.word);
      const overlappingSeg = assetSegs.find((s) => Number(s.start_sec) <= outSec && Number(s.end_sec) >= inSec);
      const overlapTags = overlappingSeg ? parseJ(overlappingSeg.tags_json, []) : [];
      const shotCueText = [
        wordsInWin.join(' '),
        tr?.full_text && wordsInWin.length === 0 ? String(tr.full_text).slice(0, 220) : '',
        overlappingSeg?.visual_summary || '',
        ...(Array.isArray(overlapTags) ? overlapTags : []),
        m.subject_summary || '',
        effectiveGoal,
      ].join(' ');

      const shotId = uid('esht');
      const shotTitle = `Shot ${order} · ${m.original_name}`;
      let selectedBroll: ScoredBrollMatch | null = null;
      if (brollCandidates.length > 0 && (order % Math.max(2, brollCadence) === 0 || (order === 2 && primaryList.length === 1))) {
        const ranked = scoreBrollCandidatesForShot({
          shotCueText,
          shotFraming: overlappingSeg?.camera_framing || m.camera_type || 'medium',
          targetDurationSec: Math.min(dur, 2.5),
          candidates: brollCandidates,
          usedAssetCounts: usedBrollCounts,
          lastUsedAssetId: lastUsedBrollAssetId,
        });
        if (ranked.length > 0) {
          selectedBroll = ranked[0];
          usedBrollCounts[selectedBroll.assetId] = (usedBrollCounts[selectedBroll.assetId] ?? 0) + 1;
          lastUsedBrollAssetId = selectedBroll.assetId;
          brollMatches.push({
            shotOrder: order,
            shotId,
            shotTitle,
            targetInSec: inSec,
            targetOutSec: outSec,
            brollAssetId: selectedBroll.assetId,
            brollName: selectedBroll.name,
            brollInSec: selectedBroll.suggestedInSec,
            brollOutSec: selectedBroll.suggestedOutSec,
            relevanceScore: selectedBroll.score,
            reason: selectedBroll.reason,
            alternatives: ranked.slice(1, 4).map((alt) => ({
              assetId: alt.assetId,
              name: alt.name,
              score: alt.score,
              reason: alt.reason,
              suggestedInSec: alt.suggestedInSec,
              suggestedOutSec: alt.suggestedOutSec,
            })),
          });
        }
      }

      const captionText =
        wordsInWin.slice(0, 7).join(' ') || (order === 1 ? (proj.name || 'Highlight') : '');

      shots.push({
        id: shotId,
        order,
        title: shotTitle,
        assetId: m.asset_id,
        originalName: m.original_name,
        mediaRole: m.media_role,
        inSec,
        outSec,
        durationSec: dur,
        speedFactor: 1.0,
        transition: transRules.primary === 'crossfade' && order > 1 ? 'crossfade' : 'cut',
        cameraMotion: order === 1 ? 'zoom_in' : 'static',
        brollOverlayAssetId: selectedBroll?.assetId ?? null,
        brollInSec: selectedBroll ? selectedBroll.suggestedInSec : undefined,
        brollOutSec: selectedBroll ? selectedBroll.suggestedOutSec : undefined,
        captionText,
        audioGainDb: 0,
        reframeMode: ratio === '9:16' || ratio === '1:1' ? 'smart_crop_center' : 'letterbox',
        effectPreset: 'none',
        locked: false,
      });
      cutDecisions.push({
        kind: kr.reason.toLowerCase().includes('speech') ? 'keep' : 'pace_slice',
        shotId,
        assetId: m.asset_id,
        inSec,
        outSec,
        reason: kr.reason,
      });
      accumulatedSec += dur;
      order++;
    }
  }

  if (accumulatedSec < targetSec * 0.5 && bRollMedia.length === 0) {
    missingFootage.push(
      `Available usable footage (${accumulatedSec.toFixed(1)}s) is shorter than requested target duration (${targetSec}s); upload additional clips or shorten target.`,
    );
  }
  if (/\b(b-?roll|cutaway|overlay)\b/i.test(effectiveGoal) && bRollMedia.length === 0) {
    missingFootage.push('B-roll requested in Edit Brief, but no B-roll or graphic clips are attached to cover talking-head sections.');
  }
  if (/\b(caption|subtitle)\b/i.test(effectiveGoal) && trByAsset.size === 0) {
    missingFootage.push('Captions requested, but no transcripts or .srt/.vtt subtitle files are ready yet.');
  }

  const hierarchy: EditStoryboardHierarchy = {
    videoTitle: proj.name || 'Edited Video',
    aspectRatio: ratio,
    resolution: resolutionForAspectRatio(ratio),
    fps: 30,
    totalDurationSec: Number(accumulatedSec.toFixed(3)),
    sourceMode,
    shotsCount: shots.length,
    sequences: [
      {
        id: uid('eseq'),
        order: 1,
        title: 'Main Edit Sequence',
        scenes: [
          {
            id: uid('escn'),
            order: 1,
            title: 'Opening Hook & Core Edit',
            durationSec: Number(accumulatedSec.toFixed(3)),
            locked: false,
            notes: hasFlattened
              ? 'Flattened import mode: surface cuts, overlays, color, captions, and audio applied non-destructively.'
              : 'Multi-clip non-destructive edit grounded in analyzed source timestamps.',
            shots,
          },
        ],
      },
    ],
  };

  const existingSb = await tx.get<any>(
    `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  const ts = now();
  const sbId = existingSb?.id || uid('emsb');
  const maxRev = existingSb
    ? ((await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_edit_storyboard_revisions WHERE storyboard_id = ?`, [sbId]))?.mx ?? 0)
    : 0;
  const revNum = maxRev + 1;
  const revId = uid('emsbrev');
  const contentHash = sha256Canonical({ hierarchy, cutDecisions, brollMatches, sourceMode });

  if (!existingSb) {
    await tx.run(
      `INSERT INTO em_edit_storyboards (id, user_id, project_id, edit_brief_id, style_recipe_id, current_revision_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      [sbId, params.userId, params.projectId, params.editBriefId ?? null, effectiveStyleRecipeId, revId, ts, ts],
    );
  }

  await tx.run(
    `INSERT INTO em_edit_storyboard_revisions
     (id, storyboard_id, user_id, project_id, revision_number, parent_revision_id, source_mode, hierarchy_json, cut_decisions_json, broll_matches_json, missing_footage_json, locked_node_ids_json, qa_notes_json, change_summary, edit_source, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]'::jsonb, ?, ?, 'generated', ?, ?)`,
    [
      revId,
      sbId,
      params.userId,
      params.projectId,
      revNum,
      existingSb?.current_revision_id ?? null,
      sourceMode,
      JSON.stringify(hierarchy),
      JSON.stringify(cutDecisions),
      JSON.stringify(brollMatches),
      JSON.stringify(missingFootage),
      JSON.stringify(hasFlattened ? ['Flattened source video layer warning acknowledged'] : []),
      params.goal ? `Generated from goal: ${params.goal.slice(0, 120)}` : `Generated storyboard v${revNum}`,
      contentHash,
      ts,
    ],
  );

  await tx.run(
    `UPDATE em_edit_storyboards SET current_revision_id = ?, edit_brief_id = COALESCE(?, edit_brief_id), style_recipe_id = COALESCE(?, style_recipe_id), status = 'draft', updated_at = ? WHERE id = ?`,
    [revId, activeBrief?.id ?? params.editBriefId ?? null, effectiveStyleRecipeId, ts, sbId],
  );

  await executeBoundedEditAgentTx({
    tx,
    userId: params.userId,
    projectId: params.projectId,
    orchestratorRunId: uid('eor'),
    agentName: 'EditDirectorAgent',
    input: { shotsCount: shots.length, sourceMode, totalDurationSec: hierarchy.totalDurationSec },
    executor: async () => ({
      output: { sbId, revId, contentHash, shotsCount: shots.length, missingFootage },
      tokensUsed: 140,
    }),
  });

  return {
    storyboard: await tx.get<any>(`SELECT * FROM em_edit_storyboards WHERE id = ?`, [sbId]),
    revision: await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [revId]),
  };
}

export async function updateEditStoryboardRevisionTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    hierarchy: EditStoryboardHierarchy;
    lockedNodeIds?: string[];
    changeSummary?: string;
    editSource?: 'manual_edit' | 'composer_patch' | 'restore';
  },
) {
  const sb = await tx.get<any>(
    `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  if (!sb) throw Object.assign(new Error('Edit storyboard not found'), { status: 404 });

  const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
  const curRev = await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id]);
  const prevLocks: string[] = curRev ? parseJ(curRev.locked_node_ids_json, []) : [];
  const nextLocks = params.lockedNodeIds ?? prevLocks;

  if (prevLocks.length > 0 && curRev) {
    const prevHierarchy: EditStoryboardHierarchy = parseJ(curRev.hierarchy_json, {});
    const mapShots = (h: EditStoryboardHierarchy) => {
      const m = new Map<string, EditStoryboardShot>();
      for (const seq of h.sequences || []) for (const scn of seq.scenes || []) for (const sh of scn.shots || []) m.set(sh.id, sh);
      return m;
    };
    const mapScenes = (h: EditStoryboardHierarchy) => {
      const m = new Map<string, EditStoryboardScene>();
      for (const seq of h.sequences || []) for (const scn of seq.scenes || []) m.set(scn.id, scn);
      return m;
    };
    const oldShots = mapShots(prevHierarchy);
    const newShots = mapShots(params.hierarchy);
    const oldScenes = mapScenes(prevHierarchy);
    const newScenes = mapScenes(params.hierarchy);
    const isPureLockToggle =
      params.lockedNodeIds !== undefined &&
      sha256Canonical({
        sequences: (prevHierarchy.sequences || []).map((sq) => ({
          ...sq,
          scenes: (sq.scenes || []).map((sc) => ({
            ...sc,
            locked: false,
            shots: (sc.shots || []).map((sh) => ({ ...sh, locked: false })),
          })),
        })),
      }) ===
        sha256Canonical({
          sequences: (params.hierarchy.sequences || []).map((sq) => ({
            ...sq,
            scenes: (sq.scenes || []).map((sc) => ({
              ...sc,
              locked: false,
              shots: (sc.shots || []).map((sh) => ({ ...sh, locked: false })),
            })),
          })),
        });

    if (!isPureLockToggle) {
      for (const lid of prevLocks) {
        const oldScn = oldScenes.get(lid);
        if (oldScn) {
          const newScn = newScenes.get(lid);
          const normScn = (sc: EditStoryboardScene) => ({
            ...sc,
            locked: false,
            shots: (sc.shots || []).map((sh) => ({ ...sh, locked: false })),
          });
          if (!newScn || sha256Canonical(normScn(oldScn)) !== sha256Canonical(normScn(newScn))) {
            throw Object.assign(new Error(`Scene ${lid} is locked. Unlock before modifying.`), {
              status: 409,
              code: 'LOCKED_STORYBOARD_NODE',
            });
          }
        }
        const oldS = oldShots.get(lid);
        const newS = newShots.get(lid);
        if (oldS && (!newS || sha256Canonical({ ...oldS, locked: false }) !== sha256Canonical({ ...newS, locked: false }))) {
          throw Object.assign(new Error(`Shot/Scene ${lid} is locked. Unlock before modifying.`), {
            status: 409,
            code: 'LOCKED_STORYBOARD_NODE',
          });
        }
      }
    }
  }

  // Validate asset grounding & duration bounds against em_project_media
  const projMedia = await tx.all<{ asset_id: string; probe_json: unknown; duration: number | null }>(
    `SELECT m.asset_id, m.probe_json, a.duration FROM em_project_media m JOIN project_assets a ON a.id = m.asset_id WHERE m.project_id = ? AND m.user_id = ?`,
    [params.projectId, params.userId],
  );
  const allowedAssets = new Set(projMedia.map((r) => r.asset_id));
  const durationByAsset = new Map<string, number>();
  for (const pm of projMedia) {
    const pr = parseJ(pm.probe_json, {});
    const dur = typeof pr.duration === 'number' && pr.duration > 0 ? pr.duration : typeof pm.duration === 'number' ? pm.duration : 0;
    if (dur > 0) durationByAsset.set(pm.asset_id, dur);
  }

  let totalSec = 0;
  let shotsCount = 0;
  let globalShotOrder = 1;
  for (const seq of params.hierarchy.sequences || []) {
    for (const [sIdx, scn] of (seq.scenes || []).entries()) {
      scn.order = sIdx + 1;
      scn.locked = nextLocks.includes(scn.id);
      let scDur = 0;
      for (const sh of scn.shots || []) {
        if (!allowedAssets.has(sh.assetId)) {
          throw Object.assign(new Error(`Storyboard shot references unregistered asset ${sh.assetId}`), { status: 400 });
        }
        if (sh.brollOverlayAssetId && !allowedAssets.has(sh.brollOverlayAssetId)) {
          throw Object.assign(new Error(`Storyboard shot B-roll references unregistered asset ${sh.brollOverlayAssetId}`), { status: 400 });
        }
        sh.inSec = Number(Math.max(0, Number(sh.inSec || 0)).toFixed(3));
        const maxDur = durationByAsset.get(sh.assetId);
        if (maxDur && sh.outSec > maxDur + 0.25) {
          throw Object.assign(
            new Error(`Shot ${sh.id} outSec (${sh.outSec}s) exceeds source asset duration (${maxDur.toFixed(2)}s)`),
            { status: 400 },
          );
        }
        sh.outSec = Number(Math.max(sh.inSec + 0.25, Number(sh.outSec || sh.inSec + 1)).toFixed(3));
        sh.order = globalShotOrder++;
        sh.locked = nextLocks.includes(sh.id) || scn.locked;
        sh.durationSec = Number(Math.max(0.25, (sh.outSec - sh.inSec) / Math.max(0.5, Math.min(2.0, sh.speedFactor || 1))).toFixed(3));
        scDur += sh.durationSec;
        shotsCount++;
      }
      scn.durationSec = Number(scDur.toFixed(3));
      totalSec += scDur;
    }
  }
  params.hierarchy.totalDurationSec = Number(totalSec.toFixed(3));
  params.hierarchy.shotsCount = shotsCount;

  const mx = (await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_edit_storyboard_revisions WHERE storyboard_id = ?`, [sb.id]))?.mx ?? 0;
  const revId = uid('emsbrev');
  const prevCuts = curRev ? parseJ(curRev.cut_decisions_json, []) : [];
  const prevBroll = curRev ? parseJ(curRev.broll_matches_json, []) : [];
  const prevMissing = curRev ? parseJ(curRev.missing_footage_json, []) : [];
  const contentHash = sha256Canonical({ hierarchy: params.hierarchy, locks: nextLocks, cutDecisions: prevCuts, brollMatches: prevBroll });
  const ts = now();

  await tx.run(
    `INSERT INTO em_edit_storyboard_revisions
     (id, storyboard_id, user_id, project_id, revision_number, parent_revision_id, source_mode, hierarchy_json, cut_decisions_json, broll_matches_json, missing_footage_json, locked_node_ids_json, qa_notes_json, change_summary, edit_source, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]'::jsonb, ?, ?, ?, ?)`,
    [
      revId,
      sb.id,
      params.userId,
      params.projectId,
      mx + 1,
      sb.current_revision_id,
      params.hierarchy.sourceMode,
      JSON.stringify(params.hierarchy),
      JSON.stringify(prevCuts),
      JSON.stringify(prevBroll),
      JSON.stringify(prevMissing),
      JSON.stringify(nextLocks),
      params.changeSummary || `Revision v${mx + 1}`,
      params.editSource || 'manual_edit',
      contentHash,
      ts,
    ],
  );
  await tx.run(`UPDATE em_edit_storyboards SET current_revision_id = ?, status = 'draft', updated_at = ? WHERE id = ?`, [revId, ts, sb.id]);
  return tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [revId]);
}

export async function restoreEditStoryboardRevisionTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    targetRevisionId: string;
  },
) {
  const targetRev = await tx.get<any>(
    `SELECT * FROM em_edit_storyboard_revisions WHERE id = ? AND project_id = ? AND user_id = ?`,
    [params.targetRevisionId, params.projectId, params.userId],
  );
  if (!targetRev) throw Object.assign(new Error('Target storyboard revision not found'), { status: 404 });

  const sb = await tx.get<any>(
    `SELECT * FROM em_edit_storyboards WHERE id = ? AND project_id = ? AND user_id = ?`,
    [targetRev.storyboard_id, params.projectId, params.userId],
  );
  if (!sb) throw Object.assign(new Error('Storyboard not found'), { status: 404 });

  const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
  const hierarchy = parseJ(targetRev.hierarchy_json, {});
  const cutDecisions = parseJ(targetRev.cut_decisions_json, []);
  const brollMatches = parseJ(targetRev.broll_matches_json, []);
  const missingFootage = parseJ(targetRev.missing_footage_json, []);
  const lockedNodeIds = parseJ(targetRev.locked_node_ids_json, []);

  const mx =
    (await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_edit_storyboard_revisions WHERE storyboard_id = ?`, [sb.id]))?.mx ?? 0;
  const revId = uid('emsbrev');
  const ts = now();
  const contentHash = sha256Canonical({ hierarchy, locks: lockedNodeIds, cutDecisions, brollMatches });

  await tx.run(
    `INSERT INTO em_edit_storyboard_revisions
     (id, storyboard_id, user_id, project_id, revision_number, parent_revision_id, source_mode, hierarchy_json, cut_decisions_json, broll_matches_json, missing_footage_json, locked_node_ids_json, qa_notes_json, change_summary, edit_source, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]'::jsonb, ?, 'restore', ?, ?)`,
    [
      revId,
      sb.id,
      params.userId,
      params.projectId,
      mx + 1,
      sb.current_revision_id,
      targetRev.source_mode,
      JSON.stringify(hierarchy),
      JSON.stringify(cutDecisions),
      JSON.stringify(brollMatches),
      JSON.stringify(missingFootage),
      JSON.stringify(lockedNodeIds),
      `Restored snapshot from v${targetRev.revision_number}`,
      contentHash,
      ts,
    ],
  );
  await tx.run(`UPDATE em_edit_storyboards SET current_revision_id = ?, status = 'draft', updated_at = ? WHERE id = ?`, [revId, ts, sb.id]);

  return {
    storyboard: await tx.get<any>(`SELECT * FROM em_edit_storyboards WHERE id = ?`, [sb.id]),
    revision: await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [revId]),
  };
}

export async function applyPromptStoryboardPatchTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    prompt: string;
    selectionContext?: Record<string, unknown>;
  },
) {
  const sb = await tx.get<any>(
    `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  if (!sb || !sb.current_revision_id) return null;

  const curRev = await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id]);
  if (!curRev) return null;

  const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
  const hierarchy: EditStoryboardHierarchy = parseJ(curRev.hierarchy_json, {});
  let nextLocks: string[] = parseJ(curRev.locked_node_ids_json, []);
  const allShots: Array<{ scn: EditStoryboardScene; sh: EditStoryboardShot }> = [];
  for (const seq of hierarchy.sequences || []) {
    for (const scn of seq.scenes || []) {
      for (const sh of scn.shots || []) allShots.push({ scn, sh });
    }
  }
  if (allShots.length === 0) return null;

  const lower = params.prompt.toLowerCase();
  const shotMatch = lower.match(/\bshot\s*#?(\d+)\b/);
  const targetNum = shotMatch ? Number(shotMatch[1]) : null;
  const selectedIds = Array.isArray(params.selectionContext?.clipIds)
    ? (params.selectionContext!.clipIds as string[])
    : Array.isArray(params.selectionContext?.sceneIds)
      ? (params.selectionContext!.sceneIds as string[])
      : [];

  const matched = targetNum
    ? allShots.find((x) => x.sh.order === targetNum)
    : selectedIds.length > 0
      ? allShots.find((x) => selectedIds.includes(x.sh.id) || selectedIds.includes(x.scn.id))
      : null;

  let summary = '';
  let changed = false;

  const lockCmd = lower.match(/\b(unlock|lock)\s+(shot|scene)\s*#?(\d+)\b/);
  if (lockCmd) {
    const isUnlock = lockCmd[1] === 'unlock';
    const nodeNum = Number(lockCmd[3]);
    if (lockCmd[2] === 'scene') {
      const targetScn = hierarchy.sequences?.flatMap((sq) => sq.scenes).find((sc) => sc.order === nodeNum);
      if (targetScn) {
        nextLocks = isUnlock ? nextLocks.filter((id) => id !== targetScn.id) : Array.from(new Set([...nextLocks, targetScn.id]));
        targetScn.locked = !isUnlock;
        changed = true;
        summary = `${isUnlock ? 'Unlocked' : 'Locked'} Scene ${nodeNum}`;
      }
    } else {
      const targetShot = allShots.find((x) => x.sh.order === nodeNum)?.sh;
      if (targetShot) {
        nextLocks = isUnlock ? nextLocks.filter((id) => id !== targetShot.id) : Array.from(new Set([...nextLocks, targetShot.id]));
        targetShot.locked = !isUnlock;
        changed = true;
        summary = `${isUnlock ? 'Unlocked' : 'Locked'} Shot ${nodeNum}`;
      }
    }
  } else if (/\b(?:swap|switch)\s+shot\s*#?(\d+)\s+(?:and|with)\s+shot\s*#?(\d+)\b/.test(lower)) {
    const m = lower.match(/\b(?:swap|switch)\s+shot\s*#?(\d+)\s+(?:and|with)\s+shot\s*#?(\d+)\b/)!;
    const a = Number(m[1]);
    const b = Number(m[2]);
    for (const seq of hierarchy.sequences || []) {
      for (const scn of seq.scenes || []) {
        const ia = scn.shots.findIndex((s) => s.order === a);
        const ib = scn.shots.findIndex((s) => s.order === b);
        if (ia >= 0 && ib >= 0 && ia !== ib) {
          const tmp = scn.shots[ia];
          scn.shots[ia] = scn.shots[ib];
          scn.shots[ib] = tmp;
          changed = true;
          summary = `Swapped Shot ${a} and Shot ${b}`;
        }
      }
    }
  } else if (matched && /\b(?:remove|delete)\s+shot\b/.test(lower)) {
    if (nextLocks.includes(matched.sh.id) || matched.scn.locked) {
      throw Object.assign(new Error(`Shot ${matched.sh.order} is locked. Unlock before removing.`), {
        status: 409,
        code: 'LOCKED_STORYBOARD_NODE',
      });
    }
    if (allShots.length <= 1) {
      throw Object.assign(new Error('Cannot remove the only remaining shot from the storyboard.'), { status: 400 });
    }
    matched.scn.shots = matched.scn.shots.filter((s) => s.id !== matched.sh.id);
    changed = true;
    summary = `Removed Shot ${matched.sh.order}`;
  } else {
    const targets = matched ? [matched] : allShots;
    const transHit = lower.match(/\b(crossfade|slide|wipe|cut)\b/);
    const camHit = lower.match(/\b(zoom[_\s]?in|zoom[_\s]?out|pan[_\s]?left|pan[_\s]?right|static)\b/);
    const speedHit = lower.match(/(\d+(?:\.\d+)?)x\b/);
    const durHit = lower.match(/\b(?:to|trim\s+to|duration)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);

    for (const { sh, scn } of targets) {
      if (nextLocks.includes(sh.id) || nextLocks.includes(scn.id)) {
        if (targets.length === 1) {
          throw Object.assign(new Error(`Shot ${sh.order} is locked. Unlock before modifying.`), {
            status: 409,
            code: 'LOCKED_STORYBOARD_NODE',
          });
        }
        continue;
      }
      if (transHit) {
        sh.transition = transHit[1] as EditStoryboardShot['transition'];
        changed = true;
      }
      if (camHit) {
        sh.cameraMotion = camHit[1].replace(/\s+/g, '_') as EditStoryboardShot['cameraMotion'];
        changed = true;
      }
      if (speedHit) {
        sh.speedFactor = Math.max(0.5, Math.min(2.0, Number(speedHit[1])));
        changed = true;
      }
      if (durHit && targets.length === 1) {
        const wantDur = Math.max(0.4, Number(durHit[1]));
        sh.outSec = Number((sh.inSec + wantDur * Math.max(0.5, sh.speedFactor)).toFixed(3));
        changed = true;
      }
    }
    if (changed) {
      summary = matched
        ? `Updated Shot ${matched.sh.order} via chat`
        : `Updated storyboard properties via chat`;
    }
  }

  if (!changed) return null;
  const rev = await updateEditStoryboardRevisionTx(tx, {
    userId: params.userId,
    projectId: params.projectId,
    hierarchy,
    lockedNodeIds: nextLocks,
    changeSummary: summary,
    editSource: 'composer_patch',
  });
  return {
    storyboard: await tx.get<any>(`SELECT * FROM em_edit_storyboards WHERE id = ?`, [sb.id]),
    revision: rev,
    summary,
  };
}

export async function swapStoryboardBrollTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    shotId: string;
    brollAssetId: string | null;
    brollInSec?: number;
    brollOutSec?: number;
  },
) {
  const sb = await tx.get<any>(
    `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  if (!sb || !sb.current_revision_id) {
    throw Object.assign(new Error('Generate an Edit Plan / Storyboard first before swapping B-roll.'), { status: 404 });
  }

  const curRev = await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id]);
  if (!curRev) throw Object.assign(new Error('Storyboard revision not found'), { status: 404 });

  const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
  const locks: string[] = parseJ(curRev.locked_node_ids_json, []);
  if (locks.includes(params.shotId)) {
    throw Object.assign(new Error(`Shot ${params.shotId} is locked. Unlock before changing B-roll.`), {
      status: 409,
      code: 'LOCKED_STORYBOARD_NODE',
    });
  }

  let brollName: string | null = null;
  if (params.brollAssetId) {
    const bMedia = await tx.get<any>(
      `SELECT m.asset_id, a.original_name
       FROM em_project_media m
       JOIN project_assets a ON a.id = m.asset_id
       WHERE m.project_id = ? AND m.user_id = ? AND m.asset_id = ?`,
      [params.projectId, params.userId, params.brollAssetId],
    );
    if (!bMedia) {
      throw Object.assign(new Error('Selected B-roll asset does not belong to this project.'), { status: 400 });
    }
    brollName = String(bMedia.original_name || bMedia.asset_id);
  }

  const hierarchy: EditStoryboardHierarchy = parseJ(curRev.hierarchy_json, {});
  const cutDecisions = parseJ(curRev.cut_decisions_json, []);
  const brollMatches: any[] = parseJ(curRev.broll_matches_json, []);
  const missingFootage = parseJ(curRev.missing_footage_json, []);

  let foundShot: EditStoryboardShot | null = null;
  for (const seq of hierarchy.sequences || []) {
    for (const scn of seq.scenes || []) {
      for (const sh of scn.shots || []) {
        if (sh.id === params.shotId) {
          if (sh.locked) {
            throw Object.assign(new Error(`Shot ${params.shotId} is locked. Unlock before changing B-roll.`), {
              status: 409,
              code: 'LOCKED_STORYBOARD_NODE',
            });
          }
          const bIn = Math.max(0, Number(params.brollInSec ?? 0));
          const bOut = Math.max(bIn + 0.5, Number(params.brollOutSec ?? Math.min(sh.durationSec, 2.5)));
          sh.brollOverlayAssetId = params.brollAssetId;
          sh.brollInSec = params.brollAssetId ? bIn : undefined;
          sh.brollOutSec = params.brollAssetId ? bOut : undefined;
          foundShot = sh;
        }
      }
    }
  }
  if (!foundShot) {
    throw Object.assign(new Error('Target shot not found in active edit plan'), { status: 404 });
  }

  const nextMatchIdx = brollMatches.findIndex((m) => m.shotId === params.shotId || m.shotOrder === foundShot!.order);
  const replacementEntry = {
    shotOrder: foundShot.order,
    shotId: foundShot.id,
    shotTitle: foundShot.title,
    targetInSec: foundShot.inSec,
    targetOutSec: foundShot.outSec,
    brollAssetId: params.brollAssetId,
    brollName,
    brollInSec: foundShot.brollInSec ?? 0,
    brollOutSec: foundShot.brollOutSec ?? Math.min(foundShot.durationSec, 2.5),
    relevanceScore: params.brollAssetId ? 9.5 : 0,
    reason: params.brollAssetId
      ? 'User-selected B-roll replacement from Edit Plan'
      : 'B-roll cutaway cleared by user',
    alternatives: nextMatchIdx >= 0 ? (brollMatches[nextMatchIdx].alternatives ?? []) : [],
  };
  if (nextMatchIdx >= 0) {
    brollMatches[nextMatchIdx] = replacementEntry;
  } else {
    brollMatches.push(replacementEntry);
  }

  const ts = now();
  const revId = uid('emsbrev');
  const mx =
    (await tx.get<{ mx: number }>(`SELECT COALESCE(MAX(revision_number), 0)::int AS mx FROM em_edit_storyboard_revisions WHERE storyboard_id = ?`, [sb.id]))?.mx ?? 0;
  const contentHash = sha256Canonical({ hierarchy, cutDecisions, brollMatches, sourceMode: curRev.source_mode });

  await tx.run(
    `INSERT INTO em_edit_storyboard_revisions
     (id, storyboard_id, user_id, project_id, revision_number, parent_revision_id, source_mode, hierarchy_json, cut_decisions_json, broll_matches_json, missing_footage_json, locked_node_ids_json, qa_notes_json, change_summary, edit_source, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual_edit', ?, ?)`,
    [
      revId,
      sb.id,
      params.userId,
      params.projectId,
      mx + 1,
      sb.current_revision_id,
      curRev.source_mode,
      JSON.stringify(hierarchy),
      JSON.stringify(cutDecisions),
      JSON.stringify(brollMatches),
      JSON.stringify(missingFootage),
      JSON.stringify(locks),
      '[]',
      params.brollAssetId ? `Swapped B-roll on Shot ${foundShot.order} to ${brollName}` : `Cleared B-roll on Shot ${foundShot.order}`,
      contentHash,
      ts,
    ],
  );
  await tx.run(`UPDATE em_edit_storyboards SET current_revision_id = ?, status = 'draft', updated_at = ? WHERE id = ?`, [revId, ts, sb.id]);

  return {
    storyboard: await tx.get<any>(`SELECT * FROM em_edit_storyboards WHERE id = ?`, [sb.id]),
    revision: await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [revId]),
  };
}

export async function compileAndApproveManifestTx(
  tx: TxClient,
  params: {
    userId: string;
    userEmail: string;
    projectId: string;
    storyboardRevisionId: string;
    storyboardHash: string;
    note?: string;
  },
) {
  const rev = await tx.get<any>(
    `SELECT r.*, sb.style_recipe_id, sb.edit_brief_id
     FROM em_edit_storyboard_revisions r
     JOIN em_edit_storyboards sb ON sb.id = r.storyboard_id
     WHERE r.id = ? AND r.project_id = ? AND r.user_id = ?`,
    [params.storyboardRevisionId, params.projectId, params.userId],
  );
  if (!rev) throw Object.assign(new Error('Storyboard revision not found'), { status: 404 });

  if (rev.content_hash !== params.storyboardHash) {
    throw Object.assign(
      new Error('Approval denied: storyboard revision hash does not match latest content_hash. Refresh and approve the exact displayed revision.'),
      { status: 409, code: 'REVISION_HASH_MISMATCH' },
    );
  }

  const hierarchy: EditStoryboardHierarchy =
    typeof rev.hierarchy_json === 'string' ? JSON.parse(rev.hierarchy_json) : rev.hierarchy_json;
  if (!hierarchy.sequences?.length || hierarchy.shotsCount === 0) {
    throw Object.assign(new Error('Cannot approve an empty edit storyboard with 0 shots'), { status: 400 });
  }

  let effectiveRecipeId: string | null = rev.style_recipe_id ?? null;
  if (!effectiveRecipeId && rev.edit_brief_id) {
    const brf = await tx.get<any>(`SELECT style_recipe_id FROM em_edit_briefs WHERE id = ? AND user_id = ?`, [rev.edit_brief_id, params.userId]);
    effectiveRecipeId = brf?.style_recipe_id ?? null;
  }
  let styleRev: any = null;
  if (effectiveRecipeId) {
    const sty = await tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ? AND user_id = ?`, [effectiveRecipeId, params.userId]);
    if (sty?.approved_revision_id || sty?.current_revision_id) {
      styleRev = await tx.get<any>(`SELECT * FROM em_style_recipe_revisions WHERE id = ?`, [sty.approved_revision_id || sty.current_revision_id]);
    }
  }

  const mediaRows = await tx.all<any>(
    `SELECT asset_id, checksum_sha256, media_role FROM em_project_media WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const checksumMap = Object.fromEntries(mediaRows.map((m) => [m.asset_id, m.checksum_sha256 || '']));
  const roleByAsset = Object.fromEntries(mediaRows.map((m) => [m.asset_id, String(m.media_role || 'raw_footage')]));
  const voiceStem = mediaRows.find((m) => m.media_role === 'voiceover') ?? null;
  const musicStem = mediaRows.find((m) => m.media_role === 'music') ?? null;
  const sfxStems = mediaRows.filter((m) => m.media_role === 'sound_effect').slice(0, 6);

  const operations: Array<Record<string, unknown>> = [];
  const captionCues: Array<Record<string, unknown>> = [];
  let timelineCursor = 0;

  for (const seq of hierarchy.sequences) {
    for (const scn of seq.scenes) {
      for (const sh of scn.shots) {
        if (!checksumMap.hasOwnProperty(sh.assetId)) {
          throw Object.assign(new Error(`Referenced asset ${sh.assetId} missing from project media`), { status: 400 });
        }
        if (sh.brollOverlayAssetId && !checksumMap.hasOwnProperty(sh.brollOverlayAssetId)) {
          throw Object.assign(new Error(`Referenced B-roll asset ${sh.brollOverlayAssetId} missing from project media`), { status: 400 });
        }
        const safeSpeed = Math.max(0.5, Math.min(2.0, Number(sh.speedFactor || 1)));
        const outDur = Number(((sh.outSec - sh.inSec) / safeSpeed).toFixed(3));
        operations.push({
          shotId: sh.id,
          sceneId: scn.id,
          assetId: sh.assetId,
          inSec: sh.inSec,
          outSec: sh.outSec,
          speedFactor: safeSpeed,
          transition: sh.transition,
          cameraMotion: sh.cameraMotion,
          audioGainDb: Math.max(-48, Math.min(24, Number(sh.audioGainDb ?? 0))),
          reframeMode: sh.reframeMode || 'letterbox',
          effectPreset: sh.effectPreset || 'none',
          brollOverlayAssetId: sh.brollOverlayAssetId ?? null,
          brollMode:
            sh.brollOverlayAssetId && roleByAsset[sh.brollOverlayAssetId] === 'image_graphic'
              ? 'pip'
              : 'cutaway',
          brollInSec: sh.brollInSec ?? 0,
          brollOutSec: sh.brollOutSec ?? Math.min(outDur, 2.5),
          timelineStartSec: Number(timelineCursor.toFixed(3)),
          timelineEndSec: Number((timelineCursor + outDur).toFixed(3)),
        });
        if (sh.captionText?.trim()) {
          captionCues.push({
            shotId: sh.id,
            text: sh.captionText.trim(),
            startSec: Number(timelineCursor.toFixed(3)),
            endSec: Number((timelineCursor + outDur).toFixed(3)),
          });
        }
        timelineCursor += outDur;
      }
    }
  }

  const parseJ = (v: any, fb: any) => (typeof v === 'string' ? JSON.parse(v || JSON.stringify(fb)) : (v ?? fb));
  const colorGrade = parseJ(styleRev?.color_grade_json, { targetBrightness: 0.5, targetContrast: 0.18, saturationBoost: 1.0 });
  const audioRules = parseJ(styleRev?.audio_mix_rules_json, { targetLufs: -14, maxTruePeakDbtp: -1.0, duckingDb: -16 });

  const manifestId = uid('emman');
  const manifestPayload = {
    storyboardRevisionId: rev.id,
    revisionNumber: rev.revision_number,
    storyboardHash: rev.content_hash,
    sourceMode: hierarchy.sourceMode,
    rendererEngine: EDIT_RENDERER_CAPABILITIES.engineId,
    aspectRatio: hierarchy.aspectRatio,
    resolution: hierarchy.resolution,
    fps: hierarchy.fps,
    operations,
    captionPlan: { cues: captionCues, placement: 'lower_third_safe' },
    audioPlan: {
      ...audioRules,
      normalize: true,
      voiceoverAssetId: voiceStem?.asset_id ?? null,
      musicAssetId: musicStem?.asset_id ?? null,
      sfxAssetIds: sfxStems.map((s) => s.asset_id),
    },
    colorGrade,
    sourceChecksums: checksumMap,
  };
  const manifestHash = sha256Canonical(manifestPayload);
  const ts = now();

  await tx.run(
    `INSERT INTO em_edit_manifests
     (id, user_id, project_id, storyboard_id, storyboard_revision_id, style_recipe_id, style_revision_id, manifest_version, aspect_ratio, resolution, fps, renderer_capabilities_json, operations_json, caption_plan_json, audio_plan_json, source_asset_checksums_json, manifest_hash, is_immutable, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '1.0', ?, ?, ?, ?, ?, ?, ?, ?, ?, true, ?)`,
    [
      manifestId,
      params.userId,
      params.projectId,
      rev.storyboard_id,
      rev.id,
      rev.style_recipe_id ?? null,
      styleRev?.id ?? null,
      hierarchy.aspectRatio,
      hierarchy.resolution,
      hierarchy.fps,
      JSON.stringify(EDIT_RENDERER_CAPABILITIES),
      JSON.stringify(operations),
      JSON.stringify(manifestPayload.captionPlan),
      JSON.stringify({ ...manifestPayload.audioPlan, colorGrade }),
      JSON.stringify(checksumMap),
      manifestHash,
      ts,
    ],
  );

  // Supersede prior approvals cleanly & record new exact revision+manifest approval
  await tx.run(
    `UPDATE em_manifest_approvals SET approval_status = 'superseded' WHERE project_id = ? AND user_id = ? AND approval_status = 'approved'`,
    [params.projectId, params.userId],
  );
  const approvalId = uid('emapr');
  await tx.run(
    `INSERT INTO em_manifest_approvals
     (id, user_id, project_id, manifest_id, storyboard_revision_id, manifest_hash, storyboard_hash, approval_status, approved_by_email, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)`,
    [
      approvalId,
      params.userId,
      params.projectId,
      manifestId,
      rev.id,
      manifestHash,
      rev.content_hash,
      params.userEmail,
      params.note ?? 'Explicit user approval for deterministic edit execution',
      ts,
    ],
  );

  await tx.run(`UPDATE em_edit_storyboard_revisions SET approved_at = ? WHERE id = ?`, [ts, rev.id]);
  await tx.run(`UPDATE em_edit_storyboards SET approved_revision_id = ?, status = 'approved', updated_at = ? WHERE id = ?`, [rev.id, ts, rev.storyboard_id]);

  // Compile deterministic Edit Dependency DAG right alongside the approved manifest
  const compiledDag = compileEditDependencyGraph({
    operations,
    captionCues,
    audioPlan: { ...manifestPayload.audioPlan },
    colorGrade,
    resolution: hierarchy.resolution,
    fps: hierarchy.fps,
    aspectRatio: hierarchy.aspectRatio,
    checksumMap,
  });

  const graphId = uid('emdag');
  await tx.run(
    `INSERT INTO em_edit_graphs (id, user_id, project_id, manifest_id, manifest_hash, graph_hash, nodes_json, execution_order_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'compiled', ?, ?)`,
    [
      graphId,
      params.userId,
      params.projectId,
      manifestId,
      manifestHash,
      compiledDag.graphHash,
      JSON.stringify(compiledDag.nodes),
      JSON.stringify(compiledDag.executionOrder),
      ts,
      ts,
    ],
  );

  return {
    manifest: await tx.get<any>(`SELECT * FROM em_edit_manifests WHERE id = ?`, [manifestId]),
    approval: await tx.get<any>(`SELECT * FROM em_manifest_approvals WHERE id = ?`, [approvalId]),
    graph: await tx.get<any>(`SELECT * FROM em_edit_graphs WHERE id = ?`, [graphId]),
  };
}
