import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { withTransaction } from '../db.ts';
import { requireVerifiedEmail } from '../lib/auth.ts';
import {
  analyzeVisualReferencesOutsideTx,
  approveCharacterRevisionTx,
  approveVisualStyleProfileTx,
  ASSET_CATEGORIES,
  checkCharacterContinuityTx,
  computeVisualStyleRevisionDiff,
  COPYRIGHT_SAFEGUARD_NOTICE,
  createOrUpdateCharacterTx,
  importReStyleToVisualProfileTx,
  listAssetsWithUsageTx,
  replaceCreateAssetOutsideTx,
  updateVisualStyleProfileTx,
  uploadCreateAssetOutsideTx,
  upsertAssetMetadataTx,
  verifyAssetChecksumOutsideTx,
  VISUAL_APPLICATION_MODES,
  visualProfileToEditAst,
} from '../lib/create-mode/visuals-assets.ts';
import {
  approveFullStoryboardTx,
  approveStoryboardSceneTx,
  compileProductionGraphTx,
  composerPatchStoryboardOutsideTx,
  computeExecutionLevels,
  computeStoryboardRevisionDiff,
  generateStoryboardOutsideTx,
  invalidateProductionGraphNodesTx,
  toggleStoryboardSceneLockTx,
  updateStoryboardRevisionTx,
  type ProductionGraphNode,
  type StoryboardHierarchy,
  type StoryboardSceneMutation,
} from '../lib/create-mode/storyboard-graph.ts';
import {
  PLATFORM_EXPORT_CONFIGS,
  composerPatchTimelineOutsideTx,
  createAndExecutePlatformExport,
  createBatchPlatformExports,
  formatPlatformExportRecord,
  getRenderMonitorDashboardTx,
  getTimelineStateWithCursorTx,
  initializeTimelineFromStoryboardTx,
  mutateTimelineTx,
  redoTimelineRevisionTx,
  runRenderPreflightTx,
  undoTimelineRevisionTx,
  type SocialPlatformId,
  type TimelineDirectOperation,
} from '../lib/create-mode/timeline-exports.ts';

export const createModeProductionRouter = Router();

const createAssetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
});

function safeJson<T>(v: unknown, fb: T): T {
  if (v === null || v === undefined) return fb;
  if (typeof v === 'string') {
    try { return JSON.parse(v) as T; } catch { return fb; }
  }
  return v as T;
}

/* ==================== MODULE H & I: VISUAL STYLES, ASSETS & CHARACTERS ==================== */

createModeProductionRouter.get('/visual-styles/modes', (_req, res) => {
  res.json({ modes: VISUAL_APPLICATION_MODES, copyrightSafeguard: COPYRIGHT_SAFEGUARD_NOTICE });
});

createModeProductionRouter.get('/visual-styles', async (req, res, next) => {
  try {
    const profiles = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_visual_styles' },
      async (tx) => {
        const rows = await tx.all<any>(
          `SELECT * FROM cm_visual_style_profiles WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30`,
          [req.user!.id],
        );
        const revRows = await tx.all<any>(
          `SELECT id, profile_id, revision_number, application_mode, edit_source, change_summary, content_hash, approved_at, created_at
           FROM cm_visual_style_profile_revisions WHERE user_id = ? ORDER BY revision_number DESC LIMIT 120`,
          [req.user!.id],
        );
        return rows.map((r) => ({
          ...r,
          is_approved: Boolean(r.is_approved),
          rights_confirmed: Boolean(r.rights_confirmed),
          editAstSummary: visualProfileToEditAst(r),
          revisions: revRows.filter((rv) => rv.profile_id === r.id),
        }));
      },
    );
    return res.json({ profiles });
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.get('/visual-styles/:id', async (req, res, next) => {
  try {
    const detail = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_get_visual_style' },
      async (tx) => {
        const p = await tx.get<any>(
          `SELECT * FROM cm_visual_style_profiles WHERE id = ? AND user_id = ?`,
          [String(req.params.id), req.user!.id],
        );
        if (!p) return null;
        const revisions = await tx.all<any>(
          `SELECT * FROM cm_visual_style_profile_revisions WHERE profile_id = ? AND user_id = ? ORDER BY revision_number DESC`,
          [p.id, req.user!.id],
        );
        return {
          profile: { ...p, is_approved: Boolean(p.is_approved), rights_confirmed: Boolean(p.rights_confirmed) },
          revisions,
          editAst: visualProfileToEditAst(p),
          copyrightSafeguard: COPYRIGHT_SAFEGUARD_NOTICE,
        };
      },
    );
    if (!detail) return res.status(404).json({ error: 'Visual style profile not found' });
    return res.json(detail);
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/visual-styles', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    name: z.string().trim().min(1).max(120),
    description: z.string().max(600).optional(),
    applicationMode: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']).optional(),
    sourceAssetIds: z.array(z.string()).optional().default([]),
    rightsConfirmed: z.boolean().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid visual style request' });

  try {
    const out = await analyzeVisualReferencesOutsideTx({ userId: req.user!.id, ...parsed.data });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/visual-styles/from-re-style', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    reStyleProfileId: z.string().min(1),
    applicationMode: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']).optional(),
    rightsConfirmed: z.boolean().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid RE style import payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_import_re_visual_style' },
      (tx) => importReStyleToVisualProfileTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.patch('/visual-styles/:id', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    applicationMode: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']).optional(),
    description: z.string().max(600).optional(),
    colorRules: z.record(z.string(), z.unknown()).optional(),
    cameraRules: z.record(z.string(), z.unknown()).optional(),
    animationVocabulary: z.record(z.string(), z.unknown()).optional(),
    characterTreatment: z.record(z.string(), z.unknown()).optional(),
    compositionRules: z.record(z.string(), z.unknown()).optional(),
    transitionRules: z.record(z.string(), z.unknown()).optional(),
    typographyRules: z.record(z.string(), z.unknown()).optional(),
    soundDirection: z.record(z.string(), z.unknown()).optional(),
    resolvedAnswers: z.record(z.string(), z.string()).optional(),
    restoreRevisionNumber: z.number().int().min(1).optional(),
    changeSummary: z.string().max(240).optional(),
  }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid visual style update' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_update_visual_style' },
      (tx) => updateVisualStyleProfileTx(tx, { userId: req.user!.id, profileId: String(req.params.id), ...parsed.data }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.get('/visual-styles/:id/diff', async (req, res, next) => {
  const revA = Number(req.query.revA || 1);
  const revB = Number(req.query.revB || 2);
  try {
    const diff = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_diff_visual_style' },
      async (tx) => {
        const rows = await tx.all<any>(
          `SELECT * FROM cm_visual_style_profile_revisions WHERE profile_id = ? AND user_id = ? AND revision_number IN (?, ?)`,
          [String(req.params.id), req.user!.id, revA, revB],
        );
        const rA = rows.find((r) => Number(r.revision_number) === revA);
        const rB = rows.find((r) => Number(r.revision_number) === revB);
        if (!rA || !rB) return null;
        return computeVisualStyleRevisionDiff(rA, rB);
      },
    );
    if (!diff) return res.status(404).json({ error: 'Visual style revisions not found' });
    return res.json({ revA, revB, diffs: diff });
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/visual-styles/:id/approve', requireVerifiedEmail, async (req, res, next) => {
  const contentHash = typeof req.body?.contentHash === 'string' ? req.body.contentHash : undefined;
  try {
    const updated = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_visual_style' },
      (tx) => approveVisualStyleProfileTx(tx, { userId: req.user!.id, profileId: String(req.params.id), contentHash }),
    );
    return res.json(updated);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.get('/assets', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  const category = typeof req.query.category === 'string' ? req.query.category : '';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const includeArchived = req.query.includeArchived === 'true';
  const rightsStatus = req.query.rightsStatus === 'confirmed' || req.query.rightsStatus === 'unconfirmed'
    ? req.query.rightsStatus
    : 'all';

  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_assets' },
      (tx) => listAssetsWithUsageTx(tx, { userId: req.user!.id, projectId, category, q, includeArchived, rightsStatus }),
    );
    return res.json({ ...data, categories: ASSET_CATEGORIES });
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/assets/upload', requireVerifiedEmail, createAssetUpload.single('file'), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const parsed = z.object({
    projectId: z.string().min(1),
    category: z.enum(ASSET_CATEGORIES).default('other'),
    displayName: z.string().max(160).optional(),
    licenseType: z.string().max(80).optional(),
    rightsHolder: z.string().max(160).optional(),
    rightsConfirmed: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid asset upload metadata' });

  try {
    const out = await uploadCreateAssetOutsideTx({
      userId: req.user!.id,
      projectId: parsed.data.projectId,
      filename: req.file.originalname || 'upload.bin',
      buffer: req.file.buffer,
      declaredMime: req.file.mimetype,
      category: parsed.data.category,
      displayName: parsed.data.displayName,
      licenseType: parsed.data.licenseType,
      rightsHolder: parsed.data.rightsHolder,
      rightsConfirmed: parsed.data.rightsConfirmed === true || parsed.data.rightsConfirmed === 'true',
    });
    return res.status(201).json(out);
  } catch (err: any) {
    if ([400, 404, 415, 422].includes(err?.status)) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/assets/:assetId/replace', requireVerifiedEmail, createAssetUpload.single('file'), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'Replacement file is required' });
  const rawRights = req.body?.rightsConfirmed;
  const rightsConfirmed = rawRights === true || rawRights === 'true' ? true : undefined;

  try {
    const out = await replaceCreateAssetOutsideTx({
      userId: req.user!.id,
      oldAssetId: String(req.params.assetId),
      filename: req.file.originalname || 'replacement.bin',
      buffer: req.file.buffer,
      declaredMime: req.file.mimetype,
      rightsConfirmed,
    });
    return res.status(201).json(out);
  } catch (err: any) {
    if ([400, 404, 415, 422].includes(err?.status)) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/assets/:assetId/checksum-verify', requireVerifiedEmail, async (req, res, next) => {
  try {
    const out = await verifyAssetChecksumOutsideTx(req.user!.id, String(req.params.assetId));
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.patch('/assets/:assetId/metadata', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    category: z.enum(ASSET_CATEGORIES),
    displayName: z.string().max(160).optional(),
    licenseType: z.string().max(80).optional(),
    rightsHolder: z.string().max(160).optional(),
    rightsConfirmed: z.boolean().optional(),
    archived: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid asset metadata payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_upsert_asset_meta' },
      (tx) => upsertAssetMetadataTx(tx, { userId: req.user!.id, assetId: String(req.params.assetId), ...parsed.data }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409 || err?.status === 422) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.get('/characters', async (req, res, next) => {
  try {
    const characters = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_characters' },
      async (tx) => {
        const chars = await tx.all<any>(`SELECT * FROM cm_characters WHERE user_id = ? ORDER BY updated_at DESC`, [req.user!.id]);
        const revs = await tx.all<any>(`SELECT * FROM cm_character_revisions WHERE user_id = ? ORDER BY revision_number DESC`, [req.user!.id]);
        return chars.map((c) => ({
          ...c,
          revisions: revs.filter((r) => r.character_id === c.id),
        }));
      },
    );
    return res.json({ characters });
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/characters', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    characterId: z.string().optional(),
    name: z.string().trim().min(1).max(120),
    appearance: z.record(z.string(), z.unknown()),
    proportions: z.record(z.string(), z.unknown()).optional(),
    colors: z.record(z.string(), z.unknown()).optional(),
    clothing: z.record(z.string(), z.unknown()).optional(),
    expressions: z.array(z.string()).optional(),
    referenceAssetIds: z.array(z.string()).optional(),
    animationConstraints: z.record(z.string(), z.unknown()).optional(),
    approve: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid character payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_upsert_character' },
      (tx) => createOrUpdateCharacterTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409 || err?.status === 422) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/characters/:id/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    revisionId: z.string().optional(),
    contentHash: z.string().min(1),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'contentHash is required to approve character revision' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_character' },
      (tx) => approveCharacterRevisionTx(tx, { userId: req.user!.id, characterId: String(req.params.id), ...parsed.data }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.get('/characters/:id/continuity', async (req, res, next) => {
  const draftRevisionId = typeof req.query.revisionId === 'string' ? req.query.revisionId : null;
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_check_char_continuity' },
      (tx) => checkCharacterContinuityTx(tx, { userId: req.user!.id, characterId: String(req.params.id), draftRevisionId }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

/* ==================== MODULE K & L: STORYBOARD STUDIO & PRODUCTION GRAPH ==================== */

const storyboardOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add_scene'),
    afterSceneId: z.string().nullable().optional(),
    title: z.string().trim().min(1).max(140),
    narrationText: z.string().max(1500).optional(),
    durationSec: z.number().min(1.5).max(120).optional(),
    background: z.string().max(300).optional(),
    cameraMove: z.enum(['static', 'pan_left', 'pan_right', 'zoom_in', 'zoom_out', 'dolly_push', 'handheld']).optional(),
    transition: z.enum(['cut', 'crossfade', 'slide', 'dissolve', 'whip_pan']).optional(),
  }),
  z.object({
    op: z.literal('delete_scene'),
    sceneId: z.string().min(1),
  }),
  z.object({
    op: z.literal('reorder_scene'),
    sceneId: z.string().min(1),
    direction: z.enum(['up', 'down']),
  }),
  z.object({
    op: z.literal('split_scene'),
    sceneId: z.string().min(1),
  }),
  z.object({
    op: z.literal('merge_scenes'),
    sceneId: z.string().min(1),
    targetSceneId: z.string().min(1),
  }),
  z.object({
    op: z.literal('update_scene'),
    sceneId: z.string().min(1),
    title: z.string().trim().min(1).max(140).optional(),
    narrationText: z.string().max(1500).optional(),
    durationSec: z.number().min(1.5).max(120).optional(),
    background: z.string().max(300).optional(),
    transition: z.enum(['cut', 'crossfade', 'slide', 'dissolve', 'whip_pan']).optional(),
    musicCue: z.string().max(240).optional(),
    soundEffectCues: z.array(z.string().max(120)).max(12).optional(),
    cameraMove: z.enum(['static', 'pan_left', 'pan_right', 'zoom_in', 'zoom_out', 'dolly_push', 'handheld']).optional(),
    animationInstruction: z.string().max(300).optional(),
    visualDescription: z.string().max(500).optional(),
    characterIds: z.array(z.string()).max(16).optional(),
    assetIds: z.array(z.string()).max(16).optional(),
  }),
]);

createModeProductionRouter.get('/storyboards', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_storyboards' },
      async (tx) => {
        const storyboards = await tx.all<any>(
          `SELECT * FROM cm_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC`,
          [projectId, req.user!.id],
        );
        const revisions = await tx.all<any>(
          `SELECT * FROM cm_storyboard_revisions WHERE project_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 40`,
          [projectId, req.user!.id],
        );
        const graphs = await tx.all<any>(
          `SELECT * FROM cm_production_graphs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 5`,
          [projectId, req.user!.id],
        );
        const normalizedGraphs = graphs.map((g) => {
          const nodes = safeJson<ProductionGraphNode[]>(g.nodes_json, []);
          return {
            ...g,
            nodes,
            executionLevels: computeExecutionLevels(nodes),
          };
        });
        const latestDiff =
          revisions.length >= 2 ? computeStoryboardRevisionDiff(revisions[1], revisions[0]) : [];
        return {
          storyboards,
          revisions,
          graphs: normalizedGraphs,
          latestGraph: normalizedGraphs[0] ?? null,
          latestDiff,
        };
      },
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/storyboards/generate', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    scriptId: z.string().optional().nullable(),
    scriptRevisionId: z.string().optional().nullable(),
    voiceoverSessionId: z.string().optional().nullable(),
    visualStyleProfileId: z.string().optional().nullable(),
    styleId: z.string().optional().nullable(),
    characterIds: z.array(z.string()).optional(),
    customDirection: z.string().max(1500).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid storyboard request' });

  try {
    const out = await generateStoryboardOutsideTx({ userId: req.user!.id, ...parsed.data });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409 || err?.status === 422 || err?.status === 503) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return next(err);
  }
});

createModeProductionRouter.post('/storyboards/:id/revisions', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    hierarchy: z.record(z.string(), z.unknown()).optional(),
    operation: storyboardOperationSchema.optional(),
    restoreFromRevisionNumber: z.number().int().min(1).optional(),
    lockedSceneIds: z.array(z.string()).optional(),
    approvedSceneIds: z.array(z.string()).optional(),
    editSource: z.enum(['manual_edit', 'composer_patch', 'restore']).optional(),
    changeSummary: z.string().max(300).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid storyboard revision payload' });
  if (!parsed.data.hierarchy && !parsed.data.operation && typeof parsed.data.restoreFromRevisionNumber !== 'number') {
    return res.status(400).json({ error: 'Either hierarchy, operation, or restoreFromRevisionNumber is required' });
  }

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_update_storyboard' },
      (tx) =>
        updateStoryboardRevisionTx(tx, {
          userId: req.user!.id,
          storyboardId: String(req.params.id),
          hierarchy: parsed.data.hierarchy ? (parsed.data.hierarchy as unknown as StoryboardHierarchy) : undefined,
          operation: parsed.data.operation as StoryboardSceneMutation | undefined,
          restoreFromRevisionNumber: parsed.data.restoreFromRevisionNumber,
          lockedSceneIds: parsed.data.lockedSceneIds,
          approvedSceneIds: parsed.data.approvedSceneIds,
          editSource: parsed.data.editSource,
          changeSummary: parsed.data.changeSummary,
        }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/storyboards/:id/scenes/:sceneId/lock', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ locked: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'locked boolean is required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_toggle_scene_lock' },
      (tx) =>
        toggleStoryboardSceneLockTx(tx, {
          userId: req.user!.id,
          storyboardId: String(req.params.id),
          sceneId: String(req.params.sceneId),
          locked: parsed.data.locked,
        }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/storyboards/:id/scenes/:sceneId/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ approved: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'approved boolean is required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_scene' },
      (tx) =>
        approveStoryboardSceneTx(tx, {
          userId: req.user!.id,
          storyboardId: String(req.params.id),
          sceneId: String(req.params.sceneId),
          approved: parsed.data.approved,
        }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.get('/storyboards/:id/diff', async (req, res, next) => {
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_storyboard_diff' },
      async (tx) => {
        const revs = await tx.all<any>(
          `SELECT * FROM cm_storyboard_revisions WHERE storyboard_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 40`,
          [String(req.params.id), req.user!.id],
        );
        if (!revs.length) throw Object.assign(new Error('Storyboard not found'), { status: 404 });
        const fromParam = typeof req.query.fromRev === 'string' ? Number.parseInt(req.query.fromRev, 10) : null;
        const toParam = typeof req.query.toRev === 'string' ? Number.parseInt(req.query.toRev, 10) : null;
        const revB = toParam ? revs.find((r) => Number(r.revision_number) === toParam) : revs[0];
        const revA = fromParam
          ? revs.find((r) => Number(r.revision_number) === fromParam)
          : revs.find((r) => Number(r.revision_number) < Number(revB?.revision_number ?? 1)) ?? revs[0];
        if (!revA || !revB) throw Object.assign(new Error('Requested storyboard revision not found'), { status: 404 });
        return {
          storyboardId: String(req.params.id),
          fromRevisionNumber: Number(revA.revision_number),
          toRevisionNumber: Number(revB.revision_number),
          entries: computeStoryboardRevisionDiff(revA, revB),
        };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/storyboards/:id/composer-patch', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    instruction: z.string().trim().min(2).max(1000),
    sceneIndex: z.number().int().min(1).optional(),
    apply: z.boolean().optional().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid storyboard composer patch' });

  try {
    const out = await composerPatchStoryboardOutsideTx({
      userId: req.user!.id,
      storyboardId: String(req.params.id),
      instruction: parsed.data.instruction,
      sceneIndex: parsed.data.sceneIndex,
      apply: parsed.data.apply,
    });
    if (out.blocked) {
      return res.status(503).json({ error: out.reason, code: out.code });
    }
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/storyboards/:id/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ note: z.string().max(300).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid storyboard approval' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_storyboard' },
      (tx) =>
        approveFullStoryboardTx(tx, {
          userId: req.user!.id,
          userEmail: req.user!.email,
          storyboardId: String(req.params.id),
          note: parsed.data.note,
        }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.get('/graphs', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  try {
    const graphs = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_graphs' },
      async (tx) => {
        const rows = await tx.all<any>(
          `SELECT * FROM cm_production_graphs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 10`,
          [projectId, req.user!.id],
        );
        return rows.map((g) => {
          const nodes = safeJson<ProductionGraphNode[]>(g.nodes_json, []);
          return {
            ...g,
            nodes,
            executionLevels: computeExecutionLevels(nodes),
          };
        });
      },
    );
    return res.json({ graphs, latestGraph: graphs[0] ?? null });
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/graphs/compile', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    storyboardRevisionId: z.string().optional().nullable(),
    planRevisionId: z.string().optional().nullable(),
    planApprovalId: z.string().optional().nullable(),
    planHash: z.string().optional(),
    globalFps: z.number().int().min(15).max(60).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid graph compile request' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_compile_graph' },
      (tx) => compileProductionGraphTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409 || err?.status === 422) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

createModeProductionRouter.post('/graphs/:id/invalidate', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    nodeIds: z.array(z.string().min(1)).optional().default([]),
    resetFailedOnly: z.boolean().optional().default(false),
  }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid graph invalidation request' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_invalidate_graph' },
      (tx) =>
        invalidateProductionGraphNodesTx(tx, {
          userId: req.user!.id,
          graphId: String(req.params.id),
          nodeIds: parsed.data.nodeIds,
          resetFailedOnly: parsed.data.resetFailedOnly,
        }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

/* ==================== MODULE M, N, O, P, Q: PREFLIGHT, MONITOR, TIMELINE & EXPORTS ==================== */

createModeProductionRouter.post('/render/preflight', async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    planRevisionId: z.string().min(1),
    planHash: z.string().min(1),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'projectId, planRevisionId, and planHash required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_render_preflight' },
      (tx) => runRenderPreflightTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.get('/render/monitor', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });

  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_render_monitor' },
      (tx) => getRenderMonitorDashboardTx(tx, { userId: req.user!.id, projectId }),
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

const timelineDirectOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('move_clip'), clipId: z.string().min(1), startMs: z.number().min(0), trackId: z.string().optional() }),
  z.object({ op: z.literal('trim_clip'), clipId: z.string().min(1), startMs: z.number().min(0).optional(), endMs: z.number().positive().optional() }),
  z.object({ op: z.literal('split_clip'), clipId: z.string().min(1), splitMs: z.number().positive() }),
  z.object({ op: z.literal('delete_clips'), clipIds: z.array(z.string().min(1)).min(1) }),
  z.object({ op: z.literal('duplicate_clips'), clipIds: z.array(z.string().min(1)).min(1), offsetMs: z.number().min(0).optional() }),
  z.object({ op: z.literal('copy_paste_clips'), clipIds: z.array(z.string().min(1)).min(1), targetTimeMs: z.number().min(0), targetTrackId: z.string().optional() }),
  z.object({ op: z.literal('reorder_clip_layer'), clipId: z.string().min(1), zIndexDelta: z.number().int().min(-10).max(10) }),
  z.object({ op: z.literal('replace_source'), clipId: z.string().min(1), assetId: z.string().min(1), label: z.string().max(120).optional() }),
  z.object({ op: z.literal('group_clips'), clipIds: z.array(z.string().min(1)).min(2), groupName: z.string().max(80).optional() }),
  z.object({ op: z.literal('ungroup_clips'), groupId: z.string().optional(), clipIds: z.array(z.string()).optional() }),
  z.object({ op: z.literal('move_group'), groupId: z.string().min(1), deltaMs: z.number() }),
  z.object({ op: z.literal('update_properties'), clipIds: z.array(z.string().min(1)).min(1), multiOpName: z.string().optional(), properties: z.record(z.string(), z.unknown()) }),
  z.object({
    op: z.literal('upsert_keyframe'),
    clipId: z.string().min(1),
    keyframe: z.object({
      id: z.string().optional(),
      timeMs: z.number().min(0),
      property: z.enum(['position', 'scale', 'rotation', 'opacity', 'volume']),
      value: z.union([z.number(), z.object({ x: z.number(), y: z.number() })]),
      easing: z.enum(['linear', 'ease_in', 'ease_out', 'ease_in_out']).optional(),
    }),
  }),
  z.object({ op: z.literal('delete_keyframe'), clipId: z.string().min(1), keyframeId: z.string().min(1) }),
  z.object({ op: z.literal('set_track_state'), trackId: z.string().min(1), muted: z.boolean().optional(), locked: z.boolean().optional(), visible: z.boolean().optional(), heightPx: z.number().optional() }),
  z.object({ op: z.literal('add_marker'), timeMs: z.number().min(0), label: z.string().min(1).max(80), color: z.string().optional() }),
  z.object({ op: z.literal('delete_marker'), markerId: z.string().min(1) }),
]);

createModeProductionRouter.get('/timelines', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_timelines' },
      (tx) => getTimelineStateWithCursorTx(tx, { userId: req.user!.id, projectId }),
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/timelines/initialize', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    storyboardRevisionId: z.string().optional().nullable(),
    renderJobId: z.string().optional().nullable(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'projectId is required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_init_timeline' },
      (tx) => initializeTimelineFromStoryboardTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409 || err?.status === 422) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/timelines/:id/revisions', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    clips: z.array(z.record(z.string(), z.unknown())).optional(),
    tracks: z.array(z.record(z.string(), z.unknown())).optional(),
    groups: z.array(z.record(z.string(), z.unknown())).optional(),
    markers: z.array(z.object({ id: z.string(), timeMs: z.number(), label: z.string(), color: z.string().optional() })).optional(),
    operations: z.array(timelineDirectOpSchema).min(1).max(32).optional(),
    restoreFromRevisionNumber: z.number().int().min(1).optional(),
    selectedIdsForValidation: z.array(z.string()).optional(),
    multiOpName: z.string().optional(),
    editSource: z.enum(['manual_edit', 'composer_patch', 'undo', 'redo', 'restore']).optional(),
    summary: z.string().max(300).optional(),
    triggerSelectiveGraphCheck: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid timeline mutation payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_mutate_timeline' },
      (tx) => mutateTimelineTx(tx, {
        userId: req.user!.id,
        timelineId: String(req.params.id),
        clips: parsed.data.clips as any,
        tracks: parsed.data.tracks as any,
        groups: parsed.data.groups as any,
        markers: parsed.data.markers,
        operations: parsed.data.operations as TimelineDirectOperation[] | undefined,
        restoreFromRevisionNumber: parsed.data.restoreFromRevisionNumber,
        selectedIdsForValidation: parsed.data.selectedIdsForValidation,
        multiOpName: parsed.data.multiOpName,
        editSource: parsed.data.editSource,
        summary: parsed.data.summary,
        triggerSelectiveGraphCheck: parsed.data.triggerSelectiveGraphCheck,
      }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message, conflicts: err.conflicts });
    return next(err);
  }
});

createModeProductionRouter.post('/timelines/:id/undo', requireVerifiedEmail, async (req, res, next) => {
  const triggerSelectiveGraphCheck = Boolean(req.body?.triggerSelectiveGraphCheck ?? true);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_undo_timeline' },
      (tx) => undoTimelineRevisionTx(tx, {
        userId: req.user!.id,
        timelineId: String(req.params.id),
        triggerSelectiveGraphCheck,
      }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/timelines/:id/redo', requireVerifiedEmail, async (req, res, next) => {
  const triggerSelectiveGraphCheck = Boolean(req.body?.triggerSelectiveGraphCheck ?? true);
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_redo_timeline' },
      (tx) => redoTimelineRevisionTx(tx, {
        userId: req.user!.id,
        timelineId: String(req.params.id),
        triggerSelectiveGraphCheck,
      }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/timelines/:id/restore', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ revisionNumber: z.number().int().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'revisionNumber is required' });
  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_restore_timeline' },
      (tx) => mutateTimelineTx(tx, {
        userId: req.user!.id,
        timelineId: String(req.params.id),
        restoreFromRevisionNumber: parsed.data.revisionNumber,
        editSource: 'restore',
        triggerSelectiveGraphCheck: true,
      }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeProductionRouter.post('/timelines/:id/composer-patch', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    instruction: z.string().trim().min(2).max(1000),
    selectedClipIds: z.array(z.string()).optional(),
    selectedTrackIds: z.array(z.string()).optional(),
    timeRangeSec: z.object({ start: z.number().min(0), end: z.number().positive() }).nullable().optional(),
    playheadSec: z.number().min(0).nullable().optional(),
    apply: z.boolean().optional().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid timeline composer patch' });

  try {
    const out = await composerPatchTimelineOutsideTx({
      userId: req.user!.id,
      timelineId: String(req.params.id),
      instruction: parsed.data.instruction,
      selectedClipIds: parsed.data.selectedClipIds,
      selectedTrackIds: parsed.data.selectedTrackIds,
      timeRangeSec: parsed.data.timeRangeSec,
      playheadSec: parsed.data.playheadSec,
      apply: parsed.data.apply,
    });
    if (out.blocked) {
      return res.status(503).json({ error: out.reason, code: out.code });
    }
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) {
      return res.status(err.status).json({ error: err.message, conflicts: err.conflicts });
    }
    return next(err);
  }
});

createModeProductionRouter.get('/exports/platforms', (_req, res) => {
  res.json({ platforms: Object.values(PLATFORM_EXPORT_CONFIGS) });
});

createModeProductionRouter.get('/exports', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  try {
    const exportsList = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_exports' },
      (tx) => tx.all<any>(`SELECT * FROM cm_platform_exports WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC`, [projectId, req.user!.id]),
    );
    return res.json({ exports: exportsList.map((r) => formatPlatformExportRecord(r, req.user!.id)) });
  } catch (err) {
    return next(err);
  }
});

createModeProductionRouter.post('/exports', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    platform: z.enum([
      'youtube', 'youtube_shorts', 'instagram_reels', 'tiktok',
      'facebook', 'linkedin', 'pinterest', 'snapchat', 'x',
    ]),
    sourceVideoAssetId: z.string().optional().nullable(),
    timelineRevisionId: z.string().optional().nullable(),
    sourceRenderJobId: z.string().optional().nullable(),
    trimStartSec: z.number().min(0).optional(),
    trimEndSec: z.number().positive().optional().nullable(),
    cropStrategy: z.enum(['smart_center', 'scale_pad']).optional(),
    executeFfmpegNow: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid export request' });

  try {
    const out = await createAndExecutePlatformExport({
      userId: req.user!.id,
      projectId: parsed.data.projectId,
      platform: parsed.data.platform as SocialPlatformId,
      sourceVideoAssetId: parsed.data.sourceVideoAssetId,
      timelineRevisionId: parsed.data.timelineRevisionId,
      sourceRenderJobId: parsed.data.sourceRenderJobId,
      trimStartSec: parsed.data.trimStartSec,
      trimEndSec: parsed.data.trimEndSec,
      cropStrategy: parsed.data.cropStrategy,
      executeFfmpegNow: parsed.data.executeFfmpegNow,
    });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409 || err?.status === 503) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

createModeProductionRouter.post('/exports/batch', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    platforms: z
      .array(
        z.enum([
          'youtube', 'youtube_shorts', 'instagram_reels', 'tiktok',
          'facebook', 'linkedin', 'pinterest', 'snapchat', 'x',
        ]),
      )
      .min(1)
      .max(9),
    sourceVideoAssetId: z.string().optional().nullable(),
    timelineRevisionId: z.string().optional().nullable(),
    sourceRenderJobId: z.string().optional().nullable(),
    trimStartSec: z.number().min(0).optional(),
    trimEndSec: z.number().positive().optional().nullable(),
    cropStrategy: z.enum(['smart_center', 'scale_pad']).optional(),
    executeFfmpegNow: z.boolean().optional().default(true),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid batch export request' });

  try {
    const out = await createBatchPlatformExports({
      userId: req.user!.id,
      projectId: parsed.data.projectId,
      platforms: parsed.data.platforms as SocialPlatformId[],
      sourceVideoAssetId: parsed.data.sourceVideoAssetId,
      timelineRevisionId: parsed.data.timelineRevisionId,
      sourceRenderJobId: parsed.data.sourceRenderJobId,
      trimStartSec: parsed.data.trimStartSec,
      trimEndSec: parsed.data.trimEndSec,
      cropStrategy: parsed.data.cropStrategy,
      executeFfmpegNow: parsed.data.executeFfmpegNow,
    });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});
