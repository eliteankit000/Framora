import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { now, withTransaction } from '../db.ts';
import { requireVerifiedEmail } from '../lib/auth.ts';
import { generateSignedAssetUrl } from './storage.ts';
import { PLATFORM_EXPORT_CONFIGS, type SocialPlatformId } from '../lib/create-mode/timeline-exports.ts';
import {
  analyzeProjectMediaOutsideTx,
  attachTranscriptTx,
  parseCaptionFileText,
  registerEditMediaTx,
  removeEditMediaIntakeTx,
  resolveAuthorizedThumbnailPathTx,
  searchProjectMediaTx,
  updateEditMediaIntakeTx,
  updateMediaSegmentTx,
} from '../lib/edit-mode/footage-intelligence.ts';
import {
  addStyleRecipeRevisionTx,
  analyzeReferenceStyleOutsideTx,
  applyStyleRecipeToProjectTx,
  cloneStyleRecipeTx,
  restoreStyleRecipeRevisionTx,
} from '../lib/edit-mode/reference-styles.ts';
import {
  applyPromptStoryboardPatchTx,
  compileAndApproveManifestTx,
  createEditBriefTx,
  generateEditStoryboardTx,
  restoreEditStoryboardRevisionTx,
  swapStoryboardBrollTx,
  updateEditBriefTx,
  updateEditStoryboardRevisionTx,
} from '../lib/edit-mode/director-storyboard.ts';
import { executeApprovedEditJob, getEditWorkerStatus } from '../lib/edit-mode/editing-engine.ts';
import {
  applyAspectRatioChangeTx,
  applyProposalAndOptionallyRender,
  createAndExecutePlatformExport,
  createBatchPlatformExports,
  createEditProposalTx,
  redoTimelineRevisionAndOptionallyRender,
  rejectEditProposalTx,
  repurposeLongVideoToShortsTx,
  restoreTimelineRevisionAndOptionallyRender,
  undoTimelineRevisionAndOptionallyRender,
} from '../lib/edit-mode/selective-edit.ts';
import {
  SUPPORTED_EFFECT_PRESETS,
  SUPPORTED_REFRAME_MODES,
  analyzeAudioBeatsOutsideTx,
  auditPacingAndUnusedFootage,
  compareBestTakes,
  snapShotsToBeats,
} from '../lib/edit-mode/intelligence-engine.ts';
import {
  cancelActiveEditJobTx,
  getEditReadinessAndSecurityAuditTx,
  prepareJobRetryTx,
  recoverStaleEditJobsTx,
} from '../lib/edit-mode/worker-reliability.ts';

export const editModeStudioRouter = Router();

function safeJson<T>(v: unknown, fb: T): T {
  if (v === null || v === undefined) return fb;
  if (typeof v === 'string') {
    try { return JSON.parse(v || JSON.stringify(fb)) as T; } catch { return fb; }
  }
  return v as T;
}

/* ==================== MEDIA INTAKE & FOOTAGE INTELLIGENCE ==================== */

editModeStudioRouter.get('/projects/:projectId/media', async (req, res, next) => {
  const projectId = String(req.params.projectId);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_list_media' },
      async (tx) => {
        const proj = await tx.get<any>(`SELECT id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [projectId, req.user!.id]);
        if (!proj) return null;
        const media = await tx.all<any>(
          `SELECT m.*, a.original_name, a.mime, a.detected_mime, a.size, a.storage_key, a.duration, a.width, a.height
           FROM em_project_media m
           JOIN project_assets a ON a.id = m.asset_id
           WHERE m.project_id = ? AND m.user_id = ?
           ORDER BY m.created_at DESC`,
          [projectId, req.user!.id],
        );
        const enrichedMedia = media.map((m) => {
          const thumbs = safeJson<string[]>(m.thumbnail_paths_json, []);
          return {
            ...m,
            thumbnailUrls: thumbs.slice(0, 6).map((_, idx) =>
              `/api/edit/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(String(m.id))}/thumbnail/${idx}`,
            ),
          };
        });
        const segments = await tx.all<any>(
          `SELECT * FROM em_media_segments WHERE project_id = ? AND user_id = ? ORDER BY quality_score DESC, segment_index ASC`,
          [projectId, req.user!.id],
        );
        const transcripts = await tx.all<any>(
          `SELECT * FROM em_transcripts WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC`,
          [projectId, req.user!.id],
        );
        return { media: enrichedMedia, segments, transcripts };
      },
    );
    if (!out) return res.status(404).json({ error: 'Project not found' });
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/media', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    assetId: z.string().min(1),
    mediaRole: z.enum([
      'raw_footage', 'b_roll', 'voiceover', 'music', 'sound_effect',
      'image_graphic', 'logo_watermark', 'font_file', 'reference_video',
      'reference_image', 'existing_framora_video', 'flattened_video', 'other',
    ]).optional(),
    sourceOrigin: z.enum(['uploaded', 'native_framora_project', 'flattened_import']).optional(),
    sourceProjectId: z.string().optional().nullable(),
    rightsConfirmed: z.boolean().optional().default(false),
    notes: z.string().max(400).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid media intake payload' });

  try {
    const media = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_register_media' },
      (tx) => registerEditMediaTx(tx, { userId: req.user!.id, projectId: String(req.params.projectId), ...parsed.data }),
    );
    return res.status(201).json({ media });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.patch('/projects/:projectId/media/:mediaId', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    mediaRole: z.enum([
      'raw_footage', 'b_roll', 'voiceover', 'music', 'sound_effect',
      'image_graphic', 'logo_watermark', 'font_file', 'reference_video',
      'reference_image', 'existing_framora_video', 'flattened_video', 'other',
    ]).optional(),
    rightsConfirmed: z.boolean().optional(),
    notes: z.string().max(400).optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid media update payload' });

  try {
    const media = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_update_media_intake' },
      (tx) =>
        updateEditMediaIntakeTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          mediaIdOrAssetId: String(req.params.mediaId),
          ...parsed.data,
        }),
    );
    return res.json({ media });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.delete('/projects/:projectId/media/:mediaId', requireVerifiedEmail, async (req, res, next) => {
  try {
    const removed = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_remove_media_intake' },
      (tx) =>
        removeEditMediaIntakeTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          mediaIdOrAssetId: String(req.params.mediaId),
        }),
    );
    return res.json({ ok: true, ...removed });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.patch('/sessions/:conversationId/project', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ projectId: z.string().min(1) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid projectId is required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_switch_session_project' },
      async (tx) => {
        const conv = await tx.get<any>(
          `SELECT * FROM conversations WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
          [String(req.params.conversationId), req.user!.id],
        );
        if (!conv) throw Object.assign(new Error('Conversation not found'), { status: 404 });

        const proj = await tx.get<any>(
          `SELECT * FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
          [parsed.data.projectId, req.user!.id],
        );
        if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

        const ts = now();
        await tx.run(
          `UPDATE conversations SET project_id = ?, aspect_ratio = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
          [proj.id, proj.aspect_ratio || conv.aspect_ratio || '9:16', ts, conv.id, req.user!.id],
        );
        await tx.run(
          `UPDATE em_orchestrator_sessions SET project_id = ?, updated_at = ? WHERE conversation_id = ? AND user_id = ?`,
          [proj.id, ts, conv.id, req.user!.id],
        );

        const updatedConv = await tx.get<any>(`SELECT * FROM conversations WHERE id = ?`, [conv.id]);
        return { conversation: updatedConv, project: proj };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/media/analyze', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ assetIds: z.array(z.string()).optional() }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid analyze payload' });

  try {
    const results = await analyzeProjectMediaOutsideTx({
      userId: req.user!.id,
      projectId: String(req.params.projectId),
      assetIds: parsed.data.assetIds,
    });
    return res.json({ analyzed: results });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/media/:mediaId/thumbnail/:index', async (req, res, next) => {
  const thumbIdx = Number(req.params.index);
  if (!Number.isInteger(thumbIdx) || thumbIdx < 0 || thumbIdx > 20) {
    return res.status(400).json({ error: 'Invalid thumbnail index' });
  }
  try {
    const resolved = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_serve_thumbnail' },
      (tx) =>
        resolveAuthorizedThumbnailPathTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          mediaIdOrAssetId: String(req.params.mediaId),
          thumbIndex: thumbIdx,
        }),
    );
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return fs.createReadStream(resolved.absPath).pipe(res);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.patch('/projects/:projectId/segments/:segmentId', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    segmentKind: z.string().trim().min(1).max(40).optional(),
    cameraFraming: z.string().trim().min(1).max(60).optional(),
    visualSummary: z.string().trim().max(240).optional(),
    isBestTake: z.boolean().optional(),
    tags: z.array(z.string().trim().max(48)).max(12).optional(),
  }).strict().safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid segment update payload' });

  try {
    const segment = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_update_segment' },
      (tx) =>
        updateMediaSegmentTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          segmentId: String(req.params.segmentId),
          ...parsed.data,
        }),
    );
    return res.json({ segment });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/transcripts', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    assetId: z.string().min(1),
    language: z.string().max(16).optional().default('en'),
    fullText: z.string().max(100000).optional(),
    captionText: z.string().max(100000).optional(),
    segments: z.array(z.object({ startSec: z.number(), endSec: z.number(), text: z.string() })).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transcript payload' });

  const captionParsed = parsed.data.captionText ? parseCaptionFileText(parsed.data.captionText) : null;
  const effectiveFullText = (captionParsed?.fullText || parsed.data.fullText || '').trim();
  const effectiveSegments = parsed.data.segments?.length
    ? parsed.data.segments
    : captionParsed?.segments?.length
      ? captionParsed.segments
      : undefined;

  if (!effectiveFullText) {
    return res.status(400).json({ error: 'Transcript or caption text is required' });
  }

  try {
    const transcript = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_attach_transcript' },
      (tx) =>
        attachTranscriptTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          assetId: parsed.data.assetId,
          language: parsed.data.language,
          fullText: effectiveFullText,
          segments: effectiveSegments,
        }),
    );
    return res.status(201).json({ transcript });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/media/search', async (req, res, next) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const roleFilter = typeof req.query.role === 'string' && req.query.role.trim() ? req.query.role.trim() : null;
  const framingFilter = typeof req.query.framing === 'string' && req.query.framing.trim() ? req.query.framing.trim() : null;
  const minQuality = req.query.minQuality !== undefined ? Number(req.query.minQuality) : null;
  const bestOnly = req.query.bestOnly === 'true' || req.query.bestOnly === '1';

  if (!q && !roleFilter && !framingFilter && !bestOnly && !Number.isFinite(minQuality)) {
    return res.json({ matches: [] });
  }
  try {
    const matches = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_search_media' },
      (tx) =>
        searchProjectMediaTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          query: q,
          roleFilter,
          framingFilter,
          minQuality: minQuality !== null && Number.isFinite(minQuality) ? minQuality : null,
          bestOnly,
        }),
    );
    return res.json({ matches });
  } catch (err) {
    return next(err);
  }
});

/* ==================== REFERENCE STYLES & CUSTOM LIBRARY ==================== */

editModeStudioRouter.get('/styles', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : null;
  try {
    const styles = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_list_styles' },
      (tx) =>
        projectId
          ? tx.all<any>(
              `SELECT * FROM em_style_recipes WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY is_archived ASC, updated_at DESC`,
              [req.user!.id, projectId],
            )
          : tx.all<any>(`SELECT * FROM em_style_recipes WHERE user_id = ? ORDER BY is_archived ASC, updated_at DESC`, [req.user!.id]),
    );
    return res.json({ styles });
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/styles/analyze', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    name: z.string().trim().min(1).max(120),
    description: z.string().max(600).optional().default(''),
    applicationMode: z.enum(['close_style_match', 'enhanced_style', 'original_interpretation', 'custom_hybrid']).optional(),
    references: z.array(z.object({
      assetId: z.string().min(1),
      role: z.enum(['overall', 'rhythm', 'color', 'sound', 'typography', 'transitions']).default('overall'),
    })).min(1),
    rightsConfirmed: z.boolean().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid style analysis payload' });

  try {
    const out = await analyzeReferenceStyleOutsideTx({ userId: req.user!.id, ...parsed.data });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.get('/styles/:id', async (req, res, next) => {
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_get_style' },
      async (tx) => {
        const style = await tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!style) return null;
        const revisions = await tx.all<any>(
          `SELECT * FROM em_style_recipe_revisions WHERE style_recipe_id = ? AND user_id = ? ORDER BY revision_number DESC`,
          [style.id, req.user!.id],
        );
        return { style, revisions };
      },
    );
    if (!data) return res.status(404).json({ error: 'Style recipe not found' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/styles/:id/revisions', requireVerifiedEmail, async (req, res, next) => {
  try {
    const rev = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_add_style_rev' },
      (tx) => addStyleRecipeRevisionTx(tx, { userId: req.user!.id, styleId: String(req.params.id), ...(req.body || {}) }),
    );
    return res.status(201).json({ revision: rev });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/styles/:id/clone', requireVerifiedEmail, async (req, res, next) => {
  try {
    const style = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_clone_style' },
      (tx) => cloneStyleRecipeTx(tx, { userId: req.user!.id, sourceStyleId: String(req.params.id), name: req.body?.name }),
    );
    return res.status(201).json({ style });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/styles/:id/revisions/:revisionId/restore', requireVerifiedEmail, async (req, res, next) => {
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_restore_style_rev' },
      (tx) =>
        restoreStyleRecipeRevisionTx(tx, {
          userId: req.user!.id,
          styleId: String(req.params.id),
          revisionId: String(req.params.revisionId),
        }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/styles/:id/apply', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ projectId: z.string().min(1) }).strict().safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Valid projectId is required' });
  try {
    const style = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_apply_style_proj' },
      (tx) =>
        applyStyleRecipeToProjectTx(tx, {
          userId: req.user!.id,
          projectId: parsed.data.projectId,
          styleId: String(req.params.id),
        }),
    );
    return res.json({ style });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.patch('/styles/:id', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().max(600).optional(),
    applicationMode: z.enum(['close_style_match', 'enhanced_style', 'original_interpretation', 'custom_hybrid']).optional(),
    isArchived: z.boolean().optional(),
  }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid style update payload' });
  try {
    const style = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_update_style' },
      async (tx) => {
        const s = await tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!s) return null;
        await tx.run(
          `UPDATE em_style_recipes SET name = ?, description = ?, application_mode = ?, is_archived = ?, updated_at = ? WHERE id = ?`,
          [
            parsed.data.name ?? s.name,
            parsed.data.description ?? s.description,
            parsed.data.applicationMode ?? s.application_mode,
            parsed.data.isArchived ?? s.is_archived,
            now(),
            s.id,
          ],
        );
        return tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ?`, [s.id]);
      },
    );
    if (!style) return res.status(404).json({ error: 'Style recipe not found' });
    return res.json({ style });
  } catch (err) {
    return next(err);
  }
});

/* ==================== EDIT BRIEF, STORYBOARD & APPROVAL ==================== */

editModeStudioRouter.get('/projects/:projectId/briefs', async (req, res, next) => {
  try {
    const briefs = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_list_briefs' },
      (tx) => tx.all<any>(`SELECT * FROM em_edit_briefs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC`, [String(req.params.projectId), req.user!.id]),
    );
    return res.json({ briefs });
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/briefs', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    styleRecipeId: z.string().optional().nullable(),
    title: z.string().trim().min(1).max(160),
    editingGoal: z.string().trim().min(1).max(2000),
    targetPlatform: z.string().optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
    targetDurationSec: z.number().min(2).max(600).optional(),
    captionStyle: z.string().optional(),
    colorDirection: z.string().optional(),
    audioDirection: z.string().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid EditBrief payload' });

  try {
    const brief = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_create_brief' },
      (tx) => createEditBriefTx(tx, { userId: req.user!.id, projectId: String(req.params.projectId), ...parsed.data }),
    );
    return res.status(201).json({ brief });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.patch('/projects/:projectId/briefs/:briefId', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    styleRecipeId: z.string().optional().nullable(),
    title: z.string().trim().min(1).max(160).optional(),
    editingGoal: z.string().trim().min(1).max(2000).optional(),
    targetPlatform: z.string().optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
    targetDurationSec: z.number().min(2).max(600).optional(),
    captionStyle: z.string().optional(),
    colorDirection: z.string().optional(),
    audioDirection: z.string().optional(),
  }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid EditBrief update payload' });

  try {
    const brief = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_update_brief' },
      (tx) =>
        updateEditBriefTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          briefId: String(req.params.briefId),
          ...parsed.data,
        }),
    );
    return res.json({ brief });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/storyboard', async (req, res, next) => {
  const pid = String(req.params.projectId);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_get_storyboard' },
      async (tx) => {
        const latestBrief = await tx.get<any>(`SELECT * FROM em_edit_briefs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, req.user!.id]);
        const storyboard = await tx.get<any>(`SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, req.user!.id]);
        const revisions = storyboard
          ? await tx.all<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE storyboard_id = ? AND user_id = ? ORDER BY revision_number DESC`, [storyboard.id, req.user!.id])
          : [];
        const latestManifest = await tx.get<any>(`SELECT * FROM em_edit_manifests WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [pid, req.user!.id]);
        const latestApproval = await tx.get<any>(`SELECT * FROM em_manifest_approvals WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [pid, req.user!.id]);
        const latestGraph = latestManifest
          ? await tx.get<any>(`SELECT * FROM em_edit_graphs WHERE manifest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [latestManifest.id, req.user!.id])
          : null;
        return { latestBrief: latestBrief ?? null, storyboard: storyboard ?? null, revisions, latestManifest: latestManifest ?? null, latestApproval: latestApproval ?? null, latestGraph: latestGraph ?? null };
      },
    );
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/storyboard/generate', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    editBriefId: z.string().optional().nullable(),
    styleRecipeId: z.string().optional().nullable(),
    goal: z.string().max(1000).optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
    targetDurationSec: z.number().min(2).max(600).optional(),
    removeSilences: z.boolean().optional().default(true),
  }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid storyboard generation payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_generate_storyboard' },
      (tx) => generateEditStoryboardTx(tx, { userId: req.user!.id, projectId: String(req.params.projectId), ...parsed.data }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/storyboard/swap-broll', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    shotId: z.string().min(1).max(120),
    brollAssetId: z.string().max(120).nullable(),
    brollInSec: z.number().min(0).max(36000).optional(),
    brollOutSec: z.number().min(0).max(36000).optional(),
  }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid B-roll swap payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_swap_broll' },
      (tx) =>
        swapStoryboardBrollTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          ...parsed.data,
        }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/storyboard/revisions', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    hierarchy: z.any(),
    lockedNodeIds: z.array(z.string()).optional(),
    changeSummary: z.string().max(300).optional(),
    editSource: z.enum(['manual_edit', 'composer_patch', 'restore']).optional(),
  }).safeParse(req.body);
  if (!parsed.success || !parsed.data.hierarchy) return res.status(400).json({ error: 'hierarchy is required' });

  try {
    const revision = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_update_storyboard' },
      (tx) => updateEditStoryboardRevisionTx(tx, { userId: req.user!.id, projectId: String(req.params.projectId), ...parsed.data }),
    );
    return res.status(201).json({ revision });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/storyboard/revisions/:revisionId/restore', requireVerifiedEmail, async (req, res, next) => {
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_restore_storyboard_revision' },
      (tx) =>
        restoreEditStoryboardRevisionTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          targetRevisionId: String(req.params.revisionId),
        }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    storyboardRevisionId: z.string().min(1),
    storyboardHash: z.string().min(10),
    note: z.string().max(400).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'storyboardRevisionId and storyboardHash are required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_approve_manifest' },
      (tx) =>
        compileAndApproveManifestTx(tx, {
          userId: req.user!.id,
          userEmail: req.user!.email,
          projectId: String(req.params.projectId),
          ...parsed.data,
        }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

/* ==================== EXECUTION, QA & VERIFIED DRAFT PREVIEW ==================== */

editModeStudioRouter.get('/projects/:projectId/jobs', async (req, res, next) => {
  const pid = String(req.params.projectId);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_list_jobs' },
      async (tx) => {
        const jobs = await tx.all<any>(
          `SELECT * FROM em_edit_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30`,
          [pid, req.user!.id],
        );
        const mediaSources = await tx.all<any>(
          `SELECT m.asset_id, m.media_role, a.original_name
           FROM em_project_media m
           JOIN project_assets a ON a.id = m.asset_id
           WHERE m.project_id = ? AND m.user_id = ?
             AND m.media_role IN ('raw_footage', 'existing_framora_video', 'flattened_video', 'b_roll')
           ORDER BY m.created_at ASC LIMIT 12`,
          [pid, req.user!.id],
        );
        return { jobs, mediaSources };
      },
    );
    return res.json({
      workerStatus: getEditWorkerStatus(),
      originalSources: out.mediaSources.map((m) => ({
        assetId: String(m.asset_id),
        originalName: String(m.original_name || m.asset_id),
        mediaRole: String(m.media_role || 'raw_footage'),
        streamUrl: generateSignedAssetUrl(String(m.asset_id), req.user!.id, 1800),
      })),
      jobs: out.jobs.map((j) => ({
        ...j,
        qa_passed: Boolean(j.qa_passed),
        technicalQa: safeJson(j.technical_qa_json, {}),
        editorialQa: safeJson(j.editorial_qa_json, {}),
        downloadUrl: j.status === 'verified_draft' && j.output_asset_id ? generateSignedAssetUrl(j.output_asset_id, req.user!.id, 1800) : null,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/draft/accept', requireVerifiedEmail, async (req, res, next) => {
  const pid = String(req.params.projectId);
  const parsed = z.object({
    jobId: z.string().min(1).optional(),
    note: z.string().max(400).optional(),
  }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid draft acceptance payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_accept_verified_draft' },
      async (tx) => {
        const job = parsed.data.jobId
          ? await tx.get<any>(`SELECT * FROM em_edit_jobs WHERE id = ? AND project_id = ? AND user_id = ?`, [parsed.data.jobId, pid, req.user!.id])
          : await tx.get<any>(`SELECT * FROM em_edit_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [pid, req.user!.id]);
        if (!job) {
          throw Object.assign(new Error('No rendered draft found for this project.'), { status: 404 });
        }
        const edQa = safeJson<Record<string, any>>(job.editorial_qa_json, {});
        if (job.status !== 'verified_draft' || !Boolean(job.qa_passed) || edQa.verdictState === 'FAIL' || edQa.verdictState === 'BLOCKED') {
          throw Object.assign(new Error('Cannot accept draft: mandatory Technical & Editorial QA did not verify this output as VERIFIED_DRAFT.'), {
            status: 409,
            code: 'VERIFIED_DRAFT_REQUIRED',
          });
        }
        const ts = now();
        const nextEdQa = {
          ...edQa,
          userAccepted: true,
          acceptedAt: ts,
          acceptedBy: req.user!.email,
          acceptedNote: parsed.data.note || 'Accepted Verified Draft for export or post-render refinement',
        };
        await tx.run(`UPDATE em_edit_jobs SET editorial_qa_json = ? WHERE id = ? AND user_id = ?`, [
          JSON.stringify(nextEdQa),
          job.id,
          req.user!.id,
        ]);
        return {
          accepted: true,
          job: {
            ...job,
            qa_passed: true,
            editorialQa: nextEdQa,
            downloadUrl: job.output_asset_id ? generateSignedAssetUrl(job.output_asset_id, req.user!.id, 1800) : null,
          },
        };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/jobs/execute', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    manifestId: z.string().min(1),
    approvalId: z.string().min(1),
    jobKind: z.enum(['full_edit', 'selective_reedit', 'repurpose_shorts', 'qa_repair']).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'manifestId and approvalId are required' });

  try {
    const result = await executeApprovedEditJob({
      userId: req.user!.id,
      projectId: String(req.params.projectId),
      ...parsed.data,
    });
    return res.status(201).json({
      ...result,
      downloadUrl: result.job.output_asset_id ? generateSignedAssetUrl(result.job.output_asset_id, req.user!.id, 1800) : null,
    });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

/* ==================== SELECTION TIMELINE, REVERSIBLE PROPOSALS & EXPORTS ==================== */

editModeStudioRouter.get('/projects/:projectId/timeline', async (req, res, next) => {
  const pid = String(req.params.projectId);
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_get_timeline' },
      async (tx) => {
        const timeline = await tx.get<any>(`SELECT * FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, req.user!.id]);
        if (!timeline) return { timeline: null, revisions: [], proposals: [] };
        const revisions = await tx.all<any>(
          `SELECT * FROM em_timeline_revisions WHERE timeline_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 30`,
          [timeline.id, req.user!.id],
        );
        const proposals = await tx.all<any>(
          `SELECT * FROM em_edit_proposals WHERE timeline_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30`,
          [timeline.id, req.user!.id],
        );
        return { timeline, revisions, proposals };
      },
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/aspect-ratio', requireVerifiedEmail, async (req, res, next) => {
  const validReframeIds = SUPPORTED_REFRAME_MODES.map((m) => m.id) as [string, ...string[]];
  const parsed = z.object({
    aspectRatio: z.enum(['16:9', '9:16', '1:1']),
    reframeMode: z.enum(validReframeIds).default('letterbox'),
    baseRevisionId: z.string().nullable().optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid aspect ratio change payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_change_aspect_ratio' },
      (tx) =>
        applyAspectRatioChangeTx(tx, {
          userId: req.user!.id,
          userEmail: req.user!.email,
          projectId: String(req.params.projectId),
          aspectRatio: parsed.data.aspectRatio,
          reframeMode: parsed.data.reframeMode,
          baseRevisionId: parsed.data.baseRevisionId ?? null,
        }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/timelines/:timelineId/proposals', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    instruction: z.string().trim().min(1).max(1000),
    selection: z.object({
      sceneIds: z.array(z.string()).optional(),
      clipIds: z.array(z.string()).optional(),
      trackIds: z.array(z.string()).optional(),
      timeRangeSec: z.object({ start: z.number(), end: z.number() }).nullable().optional(),
      playheadSec: z.number().nullable().optional(),
      lockedClipIds: z.array(z.string()).optional(),
    }).default({}),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid proposal payload' });

  try {
    const proposal = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_create_proposal' },
      (tx) => createEditProposalTx(tx, { userId: req.user!.id, timelineId: String(req.params.timelineId), ...parsed.data }),
    );
    return res.status(201).json({ proposal });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/proposals/:proposalId/apply', requireVerifiedEmail, async (req, res, next) => {
  const executeSelective = Boolean(req.body?.executeSelective);
  try {
    const out = await applyProposalAndOptionallyRender({
      userId: req.user!.id,
      userEmail: req.user!.email,
      proposalId: String(req.params.proposalId),
      executeSelective,
    });
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/proposals/:proposalId/reject', requireVerifiedEmail, async (req, res, next) => {
  try {
    const proposal = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_reject_proposal' },
      (tx) => rejectEditProposalTx(tx, { userId: req.user!.id, proposalId: String(req.params.proposalId) }),
    );
    return res.json({ proposal });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/timelines/:timelineId/undo', requireVerifiedEmail, async (req, res, next) => {
  const executeSelective = Boolean(req.body?.executeSelective);
  try {
    const out = await undoTimelineRevisionAndOptionallyRender({
      userId: req.user!.id,
      userEmail: req.user!.email,
      timelineId: String(req.params.timelineId),
      executeSelective,
    });
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/timelines/:timelineId/redo', requireVerifiedEmail, async (req, res, next) => {
  const executeSelective = Boolean(req.body?.executeSelective);
  try {
    const out = await redoTimelineRevisionAndOptionallyRender({
      userId: req.user!.id,
      userEmail: req.user!.email,
      timelineId: String(req.params.timelineId),
      executeSelective,
    });
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/timelines/:timelineId/revisions/:revisionId/restore', requireVerifiedEmail, async (req, res, next) => {
  const executeSelective = Boolean(req.body?.executeSelective);
  try {
    const out = await restoreTimelineRevisionAndOptionallyRender({
      userId: req.user!.id,
      userEmail: req.user!.email,
      timelineId: String(req.params.timelineId),
      targetRevisionId: String(req.params.revisionId),
      executeSelective,
    });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/cache-status', async (req, res, next) => {
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_cache_status' },
      async (tx) => {
        const entries = await tx.all<any>(
          `SELECT id, node_type, node_version, input_fingerprint, output_storage_key, output_checksum, output_meta_json, created_at
           FROM em_edit_node_cache
           WHERE project_id = ? AND user_id = ?
           ORDER BY created_at DESC LIMIT 60`,
          [String(req.params.projectId), req.user!.id],
        );
        const graph = await tx.get<any>(
          `SELECT id, graph_hash, nodes_json, status, updated_at
           FROM em_edit_graphs
           WHERE project_id = ? AND user_id = ?
           ORDER BY updated_at DESC LIMIT 1`,
          [String(req.params.projectId), req.user!.id],
        );
        const nodes: any[] = graph?.nodes_json
          ? typeof graph.nodes_json === 'string'
            ? JSON.parse(graph.nodes_json || '[]')
            : graph.nodes_json
          : [];
        const entriesByType: Record<string, number> = {};
        for (const e of entries) {
          const k = String(e.node_type || 'unknown');
          entriesByType[k] = (entriesByType[k] || 0) + 1;
        }
        const warmKeySet = new Set(entries.map((e) => `${e.node_type}:${e.input_fingerprint}`));
        const warmDagNodesCount = nodes.filter((n) => warmKeySet.has(`${n.type}:${n.inputFingerprint}`)).length;
        return {
          totalCachedEntries: entries.length,
          entriesByType,
          warmDagNodesCount,
          graphNodesCount: nodes.length,
          graphStatus: graph?.status ?? null,
          entries,
        };
      },
    );
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/cache/invalidate', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z
    .object({
      nodeIds: z.array(z.string().trim().min(1).max(120)).max(60).optional(),
      shotIds: z.array(z.string().trim().min(1).max(120)).max(60).optional(),
      inputFingerprints: z.array(z.string().trim().min(1).max(160)).max(60).optional(),
      all: z.boolean().optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invalidation payload' });

  try {
    const pid = String(req.params.projectId);
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_invalidate_cache' },
      async (tx) => {
        const graph = await tx.get<any>(
          `SELECT id, nodes_json FROM em_edit_graphs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [pid, req.user!.id],
        );
        const nodes: any[] = graph?.nodes_json
          ? typeof graph.nodes_json === 'string'
            ? JSON.parse(graph.nodes_json || '[]')
            : graph.nodes_json
          : [];

        let deletedEntries = 0;
        let invalidatedNodeIds: string[] = [];

        if (parsed.data.all || (!parsed.data.nodeIds?.length && !parsed.data.shotIds?.length && !parsed.data.inputFingerprints?.length)) {
          const existing = await tx.all<any>(
            `SELECT id FROM em_edit_node_cache WHERE project_id = ? AND user_id = ?`,
            [pid, req.user!.id],
          );
          deletedEntries = existing.length;
          await tx.run(`DELETE FROM em_edit_node_cache WHERE project_id = ? AND user_id = ?`, [pid, req.user!.id]);
          invalidatedNodeIds = nodes.map((n) => String(n.id));
          for (const n of nodes) {
            n.state = 'invalidated';
            n.cacheHit = false;
          }
        } else {
          const directSet = new Set(parsed.data.nodeIds || []);
          const shotSet = new Set(parsed.data.shotIds || []);
          const fpSet = new Set(parsed.data.inputFingerprints || []);

          // Seed direct nodes matching nodeIds, shotIds, or fingerprints
          for (const n of nodes) {
            if (directSet.has(n.id) || (n.shotId && shotSet.has(n.shotId)) || fpSet.has(n.inputFingerprint)) {
              directSet.add(n.id);
            }
          }
          // Propagate downstream across DAG edges
          let changed = true;
          while (changed) {
            changed = false;
            for (const n of nodes) {
              if (!directSet.has(n.id) && Array.isArray(n.dependencyIds) && n.dependencyIds.some((d: string) => directSet.has(d))) {
                directSet.add(n.id);
                changed = true;
              }
            }
          }
          const targetFps = new Set<string>(fpSet);
          for (const n of nodes) {
            if (directSet.has(n.id)) {
              if (n.inputFingerprint) targetFps.add(String(n.inputFingerprint));
              n.state = 'invalidated';
              n.cacheHit = false;
            }
          }
          invalidatedNodeIds = Array.from(directSet);
          const fpList = Array.from(targetFps);
          if (fpList.length > 0) {
            const ph = fpList.map(() => '?').join(', ');
            const rowsToDel = await tx.all<any>(
              `SELECT id FROM em_edit_node_cache WHERE project_id = ? AND user_id = ? AND input_fingerprint IN (${ph})`,
              [pid, req.user!.id, ...fpList],
            );
            deletedEntries = rowsToDel.length;
            await tx.run(
              `DELETE FROM em_edit_node_cache WHERE project_id = ? AND user_id = ? AND input_fingerprint IN (${ph})`,
              [pid, req.user!.id, ...fpList],
            );
          }
        }

        if (graph?.id && nodes.length > 0) {
          await tx.run(`UPDATE em_edit_graphs SET nodes_json = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [
            JSON.stringify(nodes),
            now(),
            graph.id,
            req.user!.id,
          ]);
        }

        return { invalidatedCount: deletedEntries, invalidatedNodeIds };
      },
    );
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/intelligence', async (req, res, next) => {
  try {
    const pid = String(req.params.projectId);
    const snap = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_intelligence_read' },
      async (tx) => {
        const mediaRows = await tx.all<any>(
          `SELECT m.*, a.original_name, a.storage_key
           FROM em_project_media m
           JOIN project_assets a ON a.id = m.asset_id
           WHERE m.project_id = ? AND m.user_id = ?
           ORDER BY m.created_at ASC`,
          [pid, req.user!.id],
        );
        const segments = await tx.all<any>(
          `SELECT * FROM em_media_segments WHERE project_id = ? AND user_id = ? ORDER BY start_sec ASC`,
          [pid, req.user!.id],
        );
        const transcripts = await tx.all<any>(
          `SELECT * FROM em_transcripts WHERE project_id = ? AND user_id = ?`,
          [pid, req.user!.id],
        );
        const sb = await tx.get<any>(
          `SELECT current_revision_id FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [pid, req.user!.id],
        );
        const sbRev = sb?.current_revision_id
          ? await tx.get<any>(`SELECT hierarchy_json FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id])
          : null;
        let shortsCandidates: any[] = [];
        try {
          const rep = await repurposeLongVideoToShortsTx(tx, {
            userId: req.user!.id,
            projectId: pid,
            count: 4,
            aspectRatio: '9:16',
            clipDurationSec: 15,
          });
          shortsCandidates = rep.candidates;
        } catch {
          shortsCandidates = [];
        }
        return { mediaRows, segments, transcripts, sbRev, shortsCandidates };
      },
    );

    const parsedHier = snap.sbRev?.hierarchy_json
      ? typeof snap.sbRev.hierarchy_json === 'string'
        ? JSON.parse(snap.sbRev.hierarchy_json || '{}')
        : snap.sbRev.hierarchy_json
      : null;
    const activeShots: any[] = Array.isArray(parsedHier?.sequences)
      ? parsedHier.sequences.flatMap((sq: any) => (sq.scenes || []).flatMap((sc: any) => sc.shots || []))
      : [];

    const takeGroups = compareBestTakes({
      mediaRows: snap.mediaRows,
      segments: snap.segments,
      transcripts: snap.transcripts,
    });
    const { unusedRecommendations, pacingIssues } = auditPacingAndUnusedFootage({
      mediaRows: snap.mediaRows,
      segments: snap.segments,
      shots: activeShots,
    });

    const beatSource =
      snap.mediaRows.find((m: any) => m.media_role === 'music') ||
      snap.mediaRows.find((m: any) => ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(String(m.media_role)));

    const beatAnalysis = beatSource
      ? await analyzeAudioBeatsOutsideTx({
          asset: {
            id: String(beatSource.asset_id),
            storage_key: beatSource.storage_key ?? null,
            original_name: String(beatSource.original_name || beatSource.asset_id),
          },
        })
      : { available: false, bpm: null, confidence: 0, beatsSec: [], reason: 'No audio or video source uploaded yet for tempo analysis.' };

    return res.json({
      takeGroups,
      unusedRecommendations,
      pacingIssues,
      beatAnalysis,
      shortsCandidates: snap.shortsCandidates,
      reframeModes: SUPPORTED_REFRAME_MODES,
      effectPresets: SUPPORTED_EFFECT_PRESETS,
    });
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/intelligence/apply-beat-sync', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ toleranceSec: z.number().min(0.1).max(0.6).optional().default(0.35) }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid toleranceSec' });
  const pid = String(req.params.projectId);

  try {
    const assetRow = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_beat_src' },
      async (tx) =>
        (await tx.get<any>(
          `SELECT m.asset_id, a.storage_key, a.original_name, m.media_role
           FROM em_project_media m JOIN project_assets a ON a.id = m.asset_id
           WHERE m.project_id = ? AND m.user_id = ? AND m.media_role IN ('music', 'raw_footage', 'existing_framora_video', 'flattened_video')
           ORDER BY CASE WHEN m.media_role = 'music' THEN 0 ELSE 1 END, m.created_at ASC LIMIT 1`,
          [pid, req.user!.id],
        )),
    );
    if (!assetRow) {
      return res.status(422).json({ error: 'No audio or video source uploaded for real beat detection.' });
    }
    const beats = await analyzeAudioBeatsOutsideTx({
      asset: { id: assetRow.asset_id, storage_key: assetRow.storage_key ?? null, original_name: assetRow.original_name },
    });
    if (!beats.available || beats.beatsSec.length < 2) {
      return res.status(422).json({
        error: beats.reason || 'Insufficient genuine rhythmic peaks detected to perform beat synchronization.',
        beatAnalysis: beats,
      });
    }

    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_apply_beat_sync' },
      async (tx) => {
        const sb = await tx.get<any>(
          `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [pid, req.user!.id],
        );
        if (!sb?.current_revision_id) throw Object.assign(new Error('No active storyboard found'), { status: 404 });
        const curRev = await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id]);
        const hier = typeof curRev.hierarchy_json === 'string' ? JSON.parse(curRev.hierarchy_json) : curRev.hierarchy_json;
        let totalSnapped = 0;
        let cursorDur = 0;
        for (const seq of hier.sequences || []) {
          for (const scn of seq.scenes || []) {
            const resSnap = snapShotsToBeats({ shots: scn.shots || [], beatsSec: beats.beatsSec, toleranceSec: parsed.data.toleranceSec });
            scn.shots = resSnap.shots;
            totalSnapped += resSnap.snappedCount;
            scn.durationSec = Number(scn.shots.reduce((acc: number, s: any) => acc + Number(s.durationSec ?? 0), 0).toFixed(3));
            cursorDur += scn.durationSec;
          }
        }
        hier.totalDurationSec = Number(cursorDur.toFixed(3));
        const saved = await updateEditStoryboardRevisionTx(tx, {
          userId: req.user!.id,
          projectId: pid,
          hierarchy: hier,
          changeSummary: `Beat-synchronized ${totalSnapped} cut(s) at ${beats.bpm ?? '?'} BPM`,
          editSource: 'manual_edit',
        });
        return { ...saved, snappedCount: totalSnapped, beatAnalysis: beats };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/intelligence/apply-reframe', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z
    .object({
      reframeMode: z.enum(['letterbox', 'smart_crop_center', 'subject_left', 'subject_right']).optional(),
      effectPreset: z.enum(['none', 'cinematic_warm', 'cool_contrast', 'soft_glow', 'film_grain']).optional(),
      shotIds: z.array(z.string().trim().min(1)).max(40).optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success || (!parsed.data.reframeMode && !parsed.data.effectPreset)) {
    return res.status(400).json({ error: 'Specify reframeMode or effectPreset' });
  }
  const pid = String(req.params.projectId);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_apply_reframe' },
      async (tx) => {
        const sb = await tx.get<any>(
          `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [pid, req.user!.id],
        );
        if (!sb?.current_revision_id) throw Object.assign(new Error('No active storyboard found'), { status: 404 });
        const curRev = await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id]);
        const hier = typeof curRev.hierarchy_json === 'string' ? JSON.parse(curRev.hierarchy_json) : curRev.hierarchy_json;
        const targetSet = parsed.data.shotIds?.length ? new Set(parsed.data.shotIds) : null;
        let updatedCount = 0;
        for (const seq of hier.sequences || []) {
          for (const scn of seq.scenes || []) {
            for (const sh of scn.shots || []) {
              if (sh.locked) continue;
              if (targetSet && !targetSet.has(sh.id)) continue;
              if (parsed.data.reframeMode) sh.reframeMode = parsed.data.reframeMode;
              if (parsed.data.effectPreset) sh.effectPreset = parsed.data.effectPreset;
              updatedCount++;
            }
          }
        }
        const parts: string[] = [];
        if (parsed.data.reframeMode) parts.push(`reframe=${parsed.data.reframeMode}`);
        if (parsed.data.effectPreset) parts.push(`effect=${parsed.data.effectPreset}`);
        const saved = await updateEditStoryboardRevisionTx(tx, {
          userId: req.user!.id,
          projectId: pid,
          hierarchy: hier,
          changeSummary: `Updated ${updatedCount} shot(s): ${parts.join(', ')}`,
          editSource: 'manual_edit',
        });
        return { ...saved, updatedCount };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/intelligence/swap-take', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z
    .object({
      segmentId: z.string().trim().min(1).max(120),
      shotId: z.string().trim().min(1).max(120).optional().nullable(),
      mode: z.enum(['replace_shot', 'insert_cutaway']).optional().default('replace_shot'),
    })
    .safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'segmentId is required' });
  const pid = String(req.params.projectId);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_swap_take' },
      async (tx) => {
        const seg = await tx.get<any>(
          `SELECT s.*, a.original_name, m.media_role
           FROM em_media_segments s
           JOIN project_assets a ON a.id = s.asset_id
           JOIN em_project_media m ON m.id = s.media_id
           WHERE s.id = ? AND s.project_id = ? AND s.user_id = ?`,
          [parsed.data.segmentId, pid, req.user!.id],
        );
        if (!seg) throw Object.assign(new Error('Analyzed segment not found'), { status: 404 });

        const sb = await tx.get<any>(
          `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [pid, req.user!.id],
        );
        if (!sb?.current_revision_id) throw Object.assign(new Error('No active storyboard found'), { status: 404 });
        const curRev = await tx.get<any>(`SELECT * FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id]);
        const hier = typeof curRev.hierarchy_json === 'string' ? JSON.parse(curRev.hierarchy_json) : curRev.hierarchy_json;

        let targetShot: any = null;
        for (const seq of hier.sequences || []) {
          for (const scn of seq.scenes || []) {
            for (const sh of scn.shots || []) {
              if (parsed.data.shotId ? sh.id === parsed.data.shotId : !targetShot) {
                targetShot = sh;
                break;
              }
            }
          }
        }
        if (!targetShot) throw Object.assign(new Error('Target shot not found on active storyboard'), { status: 404 });
        if (targetShot.locked) throw Object.assign(new Error('Target shot is locked. Unlock before swapping.'), { status: 409 });

        if (parsed.data.mode === 'insert_cutaway') {
          targetShot.brollOverlayAssetId = seg.asset_id;
          targetShot.brollInSec = Number(seg.start_sec ?? 0);
          targetShot.brollOutSec = Number(seg.end_sec ?? Number(seg.start_sec ?? 0) + 2.5);
        } else {
          const inSec = Number(seg.start_sec ?? 0);
          const outSec = Number(Math.max(inSec + 0.8, Number(seg.end_sec ?? inSec + 3)).toFixed(3));
          const speed = Math.max(0.5, Math.min(2.0, Number(targetShot.speedFactor ?? 1)));
          targetShot.assetId = seg.asset_id;
          targetShot.originalName = seg.original_name;
          targetShot.inSec = inSec;
          targetShot.outSec = outSec;
          targetShot.durationSec = Number(((outSec - inSec) / speed).toFixed(3));
        }

        let totalDur = 0;
        for (const seq of hier.sequences || []) {
          for (const scn of seq.scenes || []) {
            scn.durationSec = Number((scn.shots || []).reduce((acc: number, s: any) => acc + Number(s.durationSec ?? 0), 0).toFixed(3));
            totalDur += scn.durationSec;
          }
        }
        hier.totalDurationSec = Number(totalDur.toFixed(3));

        return updateEditStoryboardRevisionTx(tx, {
          userId: req.user!.id,
          projectId: pid,
          hierarchy: hier,
          changeSummary:
            parsed.data.mode === 'insert_cutaway'
              ? `Inserted cutaway from ${seg.original_name} onto ${targetShot.title}`
              : `Swapped ${targetShot.title} to recommended take (${seg.original_name})`,
          editSource: 'manual_edit',
        });
      },
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/repurpose-shorts', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    count: z.number().int().min(1).max(8).optional().default(3),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional().default('9:16'),
    clipDurationSec: z.number().min(1.5).max(60).optional().default(15),
    createStoryboardDraft: z.boolean().optional().default(false),
    candidateTitle: z.string().trim().max(180).optional(),
  }).safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid repurpose payload' });

  try {
    const pid = String(req.params.projectId);
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_repurpose_shorts' },
      async (tx) => {
        const rep = await repurposeLongVideoToShortsTx(tx, {
          userId: req.user!.id,
          projectId: pid,
          count: parsed.data.count,
          aspectRatio: parsed.data.aspectRatio,
          clipDurationSec: parsed.data.clipDurationSec,
        });
        let stagedPlan: any = null;
        if (parsed.data.createStoryboardDraft) {
          const brief = await createEditBriefTx(tx, {
            userId: req.user!.id,
            projectId: pid,
            title: parsed.data.candidateTitle || `Repurposed ${parsed.data.aspectRatio} Short`,
            editingGoal: `Create punchy ${parsed.data.aspectRatio} short-form edit spotlighting top highlight moments with smart_crop_center reframe and fast cuts`,
            targetPlatform: parsed.data.aspectRatio === '9:16' ? 'youtube_shorts' : 'youtube',
            aspectRatio: parsed.data.aspectRatio,
            targetDurationSec: parsed.data.clipDurationSec,
          });
          stagedPlan = await generateEditStoryboardTx(tx, {
            userId: req.user!.id,
            projectId: pid,
            editBriefId: brief.id,
            goal: brief.editing_goal,
            aspectRatio: parsed.data.aspectRatio,
            targetDurationSec: parsed.data.clipDurationSec,
            removeSilences: true,
          });
        }
        return { ...rep, stagedPlan };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/exports', async (req, res, next) => {
  try {
    const exports = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_list_exports' },
      (tx) =>
        tx.all<any>(`SELECT * FROM em_platform_exports WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30`, [String(req.params.projectId), req.user!.id]),
    );
    return res.json({
      exports: exports.map((e) => ({
        ...e,
        downloadUrl: e.status === 'completed' && e.output_asset_id ? generateSignedAssetUrl(e.output_asset_id, req.user!.id, 1800) : null,
      })),
      platforms: Object.values(PLATFORM_EXPORT_CONFIGS),
    });
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/exports', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    platform: z.enum(['youtube', 'youtube_shorts', 'instagram_reels', 'tiktok', 'facebook', 'linkedin', 'pinterest', 'snapchat', 'x']),
    editJobId: z.string().optional().nullable(),
    trimStartSec: z.number().min(0).optional(),
    trimEndSec: z.number().positive().optional().nullable(),
    cropStrategy: z.enum(['smart_center', 'scale_pad']).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid export payload' });

  try {
    const exp = await createAndExecutePlatformExport({
      userId: req.user!.id,
      projectId: String(req.params.projectId),
      platform: parsed.data.platform as SocialPlatformId,
      editJobId: parsed.data.editJobId,
      trimStartSec: parsed.data.trimStartSec,
      trimEndSec: parsed.data.trimEndSec,
      cropStrategy: parsed.data.cropStrategy,
    });
    return res.status(201).json({
      export: exp,
      downloadUrl: exp?.output_asset_id ? generateSignedAssetUrl(exp.output_asset_id, req.user!.id, 1800) : null,
    });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/exports/batch', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z
    .object({
      platforms: z
        .array(z.enum(['youtube', 'youtube_shorts', 'instagram_reels', 'tiktok', 'facebook', 'linkedin', 'pinterest', 'snapchat', 'x']))
        .min(1)
        .max(9),
      editJobId: z.string().optional().nullable(),
      trimStartSec: z.number().min(0).optional(),
      trimEndSec: z.number().positive().optional().nullable(),
      cropStrategy: z.enum(['smart_center', 'scale_pad']).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid batch export payload' });

  try {
    const batch = await createBatchPlatformExports({
      userId: req.user!.id,
      projectId: String(req.params.projectId),
      platforms: parsed.data.platforms as SocialPlatformId[],
      editJobId: parsed.data.editJobId,
      trimStartSec: parsed.data.trimStartSec,
      trimEndSec: parsed.data.trimEndSec,
      cropStrategy: parsed.data.cropStrategy,
    });
    return res.status(201).json({
      ...batch,
      results: batch.results.map((r) => ({
        ...r,
        downloadUrl:
          r.status === 'completed' && r.exportRecord?.output_asset_id
            ? generateSignedAssetUrl(r.exportRecord.output_asset_id, req.user!.id, 1800)
            : null,
      })),
    });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});

editModeStudioRouter.get('/projects/:projectId/reliability', async (req, res, next) => {
  try {
    const workerStatus = getEditWorkerStatus();
    const audit = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_readiness_audit' },
      (tx) =>
        getEditReadinessAndSecurityAuditTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          workerStatus,
        }),
    );
    return res.json({ workerStatus, audit });
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/jobs/recover-stale', requireVerifiedEmail, async (req, res, next) => {
  try {
    const recovered = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_recover_stale' },
      (tx) =>
        recoverStaleEditJobsTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
        }),
    );
    return res.json(recovered);
  } catch (err) {
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/jobs/:jobId/cancel', requireVerifiedEmail, async (req, res, next) => {
  try {
    const job = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_cancel_job' },
      (tx) =>
        cancelActiveEditJobTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          jobId: String(req.params.jobId),
        }),
    );
    return res.json({ job });
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

editModeStudioRouter.post('/projects/:projectId/jobs/:jobId/retry', requireVerifiedEmail, async (req, res, next) => {
  try {
    const prep = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'em_retry_job' },
      (tx) =>
        prepareJobRetryTx(tx, {
          userId: req.user!.id,
          projectId: String(req.params.projectId),
          jobId: String(req.params.jobId),
        }),
    );
    const out = await executeApprovedEditJob({
      userId: req.user!.id,
      projectId: String(req.params.projectId),
      manifestId: prep.manifestId,
      approvalId: prep.approvalId,
      jobKind: prep.jobKind,
    });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
    return next(err);
  }
});
