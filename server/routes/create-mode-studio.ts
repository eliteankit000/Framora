import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { now, uid, withTransaction } from '../db.ts';
import { requireVerifiedEmail } from '../lib/auth.ts';
import { sha256Canonical } from '../lib/canonical-hash.ts';
import { countText } from '../lib/text.ts';
import {
  SUGGESTED_NICHES,
  addBrandRevisionTx,
  analyzeBrandSourcesOutsideTx,
  applyBrandFieldDecisionTx,
  computeBrandRevisionDiff,
  createBrandProfileTx,
  extractBrandAssetSourceOutsideTx,
  extractHtmlSummary,
  safeFetchPublicUrl,
} from '../lib/create-mode/brand.ts';
import {
  computeJaccardSimilarity,
  reangleIdeaOutsideTx,
  runEvidenceBackedResearchOutsideTx,
  updateCampaignBriefTx,
} from '../lib/create-mode/research.ts';
import {
  DURATION_PRESETS,
  WRITING_STYLE_CATALOG,
  analyzeReferenceWritingStyleOutsideTx,
  approveScriptRevisionTx,
  calibrateScriptLength,
  composerEditScriptOutsideTx,
  computeScriptRevisionDiff,
  createScriptRevisionTx,
  generateStructuredScriptOutsideTx,
  runWritingStyleQa,
  type ScriptSegment,
} from '../lib/create-mode/scripts.ts';
import {
  DELIVERY_EMOTIONS,
  ELEVENLABS_MODEL_CAPABILITIES,
  auditionElevenLabsVoiceOutsideTx,
  createVoiceoverSessionTx,
  listElevenLabsVoices,
  rebuildAlignmentAndStitchOutsideTx,
  synthesizeVoiceoverSegmentOutsideTx,
  updateVoiceoverSessionTx,
} from '../lib/create-mode/voiceover.ts';

export const createModeStudioRouter = Router();

function safeJson<T>(v: unknown, fb: T): T {
  if (v === null || v === undefined) return fb;
  if (typeof v === 'string') {
    try { return JSON.parse(v) as T; } catch { return fb; }
  }
  return v as T;
}

/* ==================== MODULE B: BRAND INTELLIGENCE ==================== */

createModeStudioRouter.get('/brand-profiles', async (req, res, next) => {
  try {
    const profiles = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_brand_profiles' },
      (tx) => tx.all<any>(`SELECT * FROM cm_brand_profiles WHERE user_id = ? ORDER BY updated_at DESC`, [req.user!.id]),
    );
    return res.json({ profiles, suggestedNiches: SUGGESTED_NICHES });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/brand-profiles', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    name: z.string().trim().min(1).max(120),
    industry: z.string().max(120).optional().default(''),
    niche: z.string().max(120).optional().default(''),
    customNiche: z.string().max(120).optional().default(''),
    identity: z.record(z.string(), z.unknown()).optional(),
    audience: z.record(z.string(), z.unknown()).optional(),
    writingIdentity: z.record(z.string(), z.unknown()).optional(),
    visualIdentity: z.record(z.string(), z.unknown()).optional(),
    contentStrategy: z.record(z.string(), z.unknown()).optional(),
    businessInfo: z.record(z.string(), z.unknown()).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid brand profile' });

  try {
    const created = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_create_brand_profile' },
      (tx) => createBrandProfileTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.status(201).json(created);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.get('/brand-profiles/:id', async (req, res, next) => {
  const id = String(req.params.id);
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_get_brand_profile' },
      async (tx) => {
        const profile = await tx.get<any>(`SELECT * FROM cm_brand_profiles WHERE id = ? AND user_id = ?`, [id, req.user!.id]);
        if (!profile) return null;
        const revisions = await tx.all<any>(
          `SELECT * FROM cm_brand_profile_revisions WHERE brand_profile_id = ? AND user_id = ? ORDER BY revision_number DESC`,
          [id, req.user!.id],
        );
        const sources = await tx.all<any>(
          `SELECT * FROM cm_brand_sources WHERE brand_profile_id = ? AND user_id = ? ORDER BY created_at DESC`,
          [id, req.user!.id],
        );
        return { profile, revisions, sources };
      },
    );
    if (!data) return res.status(404).json({ error: 'Brand profile not found' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/brand-profiles/:id/revisions', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    identity: z.record(z.string(), z.unknown()).optional(),
    audience: z.record(z.string(), z.unknown()).optional(),
    writingIdentity: z.record(z.string(), z.unknown()).optional(),
    visualIdentity: z.record(z.string(), z.unknown()).optional(),
    contentStrategy: z.record(z.string(), z.unknown()).optional(),
    businessInfo: z.record(z.string(), z.unknown()).optional(),
    evidence: z.array(z.record(z.string(), z.unknown())).optional(),
    createdByKind: z.enum(['user', 'ai_suggestion', 'restore', 'extraction']).optional(),
    summary: z.string().max(300).optional(),
    restoreFromRevisionId: z.string().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid revision payload' });

  try {
    const rev = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_add_brand_revision' },
      async (tx) => {
        if (parsed.data.restoreFromRevisionId) {
          const oldRev = await tx.get<any>(
            `SELECT * FROM cm_brand_profile_revisions WHERE id = ? AND brand_profile_id = ? AND user_id = ?`,
            [parsed.data.restoreFromRevisionId, String(req.params.id), req.user!.id],
          );
          if (!oldRev) throw Object.assign(new Error('Target revision to restore not found'), { status: 404 });
          return addBrandRevisionTx(tx, {
            userId: req.user!.id,
            brandProfileId: String(req.params.id),
            identity: safeJson(oldRev.identity_json, {}),
            audience: safeJson(oldRev.audience_json, {}),
            writingIdentity: safeJson(oldRev.writing_identity_json, {}),
            visualIdentity: safeJson(oldRev.visual_identity_json, {}),
            contentStrategy: safeJson(oldRev.content_strategy_json, {}),
            businessInfo: safeJson(oldRev.business_info_json, {}),
            evidence: safeJson(oldRev.evidence_json, []),
            createdByKind: 'restore',
            summary: `Restored from revision #${oldRev.revision_number}`,
          });
        }
        return addBrandRevisionTx(tx, {
          userId: req.user!.id,
          brandProfileId: String(req.params.id),
          ...parsed.data,
        });
      },
    );
    return res.status(201).json(rev);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/brand-profiles/:id/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ revisionId: z.string().min(1), contentHash: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'revisionId and contentHash required' });

  try {
    const approved = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_brand_profile' },
      async (tx) => {
        const rev = await tx.get<any>(
          `SELECT * FROM cm_brand_profile_revisions WHERE id = ? AND brand_profile_id = ? AND user_id = ?`,
          [parsed.data.revisionId, String(req.params.id), req.user!.id],
        );
        if (!rev) throw Object.assign(new Error('Brand revision not found'), { status: 404 });
        if (rev.content_hash !== parsed.data.contentHash) {
          throw Object.assign(new Error('Brand revision hash mismatch'), { status: 409 });
        }
        const ts = now();
        await tx.run(
          `UPDATE cm_brand_profile_revisions SET approved_at = ?, approved_by = ? WHERE id = ? AND user_id = ?`,
          [ts, req.user!.email, rev.id, req.user!.id],
        );
        await tx.run(
          `UPDATE cm_brand_profiles SET approved_revision_id = ?, current_revision_id = ?, status = 'approved', updated_at = ? WHERE id = ? AND user_id = ?`,
          [rev.id, rev.id, ts, String(req.params.id), req.user!.id],
        );
        return { approvedRevisionId: rev.id, contentHash: rev.content_hash, approvedAt: ts };
      },
    );
    return res.json(approved);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/brand-profiles/:id/sources', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    category: z.enum([
      'brand_doc', 'logo_visual', 'audience_research', 'script_caption',
      'product_material', 'audio_ref', 'image_ref', 'video_ref', 'website_url',
    ]),
    title: z.string().trim().min(1).max(160),
    projectId: z.string().optional().nullable(),
    assetId: z.string().optional(),
    sourceUrl: z.string().url().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid source payload' });

  try {
    const sourceId = uid('bsr');
    let extractionStatus: 'extracted' | 'unsupported' | 'failed' | 'blocked' = 'extracted';
    let extractedText = '';
    let metadata: Record<string, unknown> = {};
    let checksum = '';

    if (parsed.data.sourceUrl) {
      const fetched = await safeFetchPublicUrl(parsed.data.sourceUrl);
      if (!fetched.ok) {
        extractionStatus = 'blocked';
        metadata = { url: parsed.data.sourceUrl, error: fetched.error };
      } else {
        const sum = extractHtmlSummary(fetched.body);
        extractedText = `${sum.title}\n${sum.description}\n${sum.textExcerpt}`.trim();
        metadata = { url: fetched.url, contentType: fetched.contentType, title: sum.title };
      }
    }

    // 1. Short read TX to validate profile & clean asset metadata without holding TX open across file/image/ffprobe I/O
    const lookup = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_lookup_brand_source' },
      async (tx) => {
        const profile = await tx.get<any>(`SELECT * FROM cm_brand_profiles WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!profile) throw Object.assign(new Error('Brand profile not found'), { status: 404 });
        let asset: any = null;
        if (parsed.data.assetId) {
          asset = await tx.get<any>(
            `SELECT * FROM project_assets WHERE id = ? AND user_id = ? AND scan_status = 'clean'`,
            [parsed.data.assetId, req.user!.id],
          );
          if (!asset) throw Object.assign(new Error('Verified clean asset not found'), { status: 404 });
        }
        return { profile, asset };
      },
    );

    // 2. Execute contained binary extraction outside PostgreSQL transaction
    if (lookup.asset) {
      const ext = await extractBrandAssetSourceOutsideTx(lookup.asset);
      extractionStatus = ext.extractionStatus;
      extractedText = ext.extractedText;
      metadata = ext.metadata;
      checksum = ext.checksum;
    }

    // 3. Short write TX to insert source row
    const result = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_insert_brand_source' },
      async (tx) => {
        await tx.run(
          `INSERT INTO cm_brand_sources (id, brand_profile_id, user_id, project_id, category, title, asset_id, source_url, extraction_status, extracted_text, metadata_json, checksum, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sourceId,
            lookup.profile.id,
            req.user!.id,
            parsed.data.projectId ?? null,
            parsed.data.category,
            parsed.data.title,
            parsed.data.assetId ?? null,
            parsed.data.sourceUrl ?? null,
            extractionStatus,
            extractedText,
            JSON.stringify(metadata),
            checksum,
            now(),
          ],
        );
        return { sourceId, extractionStatus, extractedTextPreview: extractedText.slice(0, 280), metadata };
      },
    );
    return res.status(201).json(result);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.delete('/brand-profiles/:id/sources/:sourceId', requireVerifiedEmail, async (req, res, next) => {
  try {
    const removed = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_delete_brand_source' },
      async (tx) => {
        const row = await tx.get<any>(
          `SELECT id FROM cm_brand_sources WHERE id = ? AND brand_profile_id = ? AND user_id = ?`,
          [String(req.params.sourceId), String(req.params.id), req.user!.id],
        );
        if (!row) return false;
        await tx.run(
          `DELETE FROM cm_brand_sources WHERE id = ? AND brand_profile_id = ? AND user_id = ?`,
          [String(req.params.sourceId), String(req.params.id), req.user!.id],
        );
        return true;
      },
    );
    if (!removed) return res.status(404).json({ error: 'Brand source not found' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/brand-profiles/:id/revisions/:revisionId/field-decision', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    fieldPath: z.string().trim().min(1).max(120),
    decision: z.enum(['verify', 'reject', 'edit']),
    value: z.unknown().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid decision payload' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_brand_field_decision' },
      (tx) =>
        applyBrandFieldDecisionTx(tx, {
          userId: req.user!.id,
          brandProfileId: String(req.params.id),
          revisionId: String(req.params.revisionId),
          ...parsed.data,
        }),
    );
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.get('/brand-profiles/:id/diff', async (req, res, next) => {
  const baseRevId = typeof req.query.baseRevId === 'string' ? req.query.baseRevId : '';
  const targetRevId = typeof req.query.targetRevId === 'string' ? req.query.targetRevId : '';
  try {
    const diffRes = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_diff_brand_revisions' },
      async (tx) => {
        const revisions = await tx.all<any>(
          `SELECT * FROM cm_brand_profile_revisions WHERE brand_profile_id = ? AND user_id = ? ORDER BY revision_number DESC`,
          [String(req.params.id), req.user!.id],
        );
        if (revisions.length === 0) return null;
        const target = targetRevId ? revisions.find((r) => r.id === targetRevId) : revisions[0];
        const base = baseRevId ? revisions.find((r) => r.id === baseRevId) : revisions[1] || revisions[0];
        if (!target || !base) return { baseRevisionId: null, targetRevisionId: null, diff: [] };
        return {
          baseRevisionId: base.id,
          baseRevisionNumber: base.revision_number,
          targetRevisionId: target.id,
          targetRevisionNumber: target.revision_number,
          diff: computeBrandRevisionDiff(base, target),
        };
      },
    );
    if (!diffRes) return res.status(404).json({ error: 'Brand profile not found' });
    return res.json(diffRes);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/brand-profiles/:id/analyze', requireVerifiedEmail, async (req, res, next) => {
  try {
    const out = await analyzeBrandSourcesOutsideTx({
      userId: req.user!.id,
      brandProfileId: String(req.params.id),
      projectId: typeof req.body?.projectId === 'string' ? req.body.projectId : null,
    });
    if (out.blocked) {
      return res.status(503).json({ error: out.reason, code: 'AI_PROVIDER_UNCONFIGURED' });
    }
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

/* ==================== MODULE C & D: RESEARCH & CAMPAIGNS ==================== */

createModeStudioRouter.get('/campaigns', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId.trim() ? req.query.projectId.trim() : null;
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const includeArchived = req.query.includeArchived === 'true';
  try {
    const campaigns = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_campaigns' },
      (tx) => {
        const conds: string[] = ['c.user_id = ?'];
        const params: any[] = [req.user!.id];
        if (projectId) {
          conds.push('c.project_id = ?');
          params.push(projectId);
        }
        if (statusFilter && ['draft', 'active', 'completed', 'archived'].includes(statusFilter)) {
          conds.push('c.status = ?');
          params.push(statusFilter);
        } else if (!includeArchived && statusFilter !== 'all') {
          conds.push("c.status != 'archived'");
        }
        if (search) {
          conds.push('(c.title ILIKE ? OR c.objective ILIKE ? OR c.niche ILIKE ?)');
          const like = `%${search}%`;
          params.push(like, like, like);
        }
        return tx.all<any>(
          `SELECT c.*,
                  (SELECT COUNT(*)::int FROM cm_research_ideas ri WHERE ri.campaign_id = c.id AND ri.user_id = c.user_id) AS idea_count,
                  (SELECT COUNT(*)::int FROM scripts s WHERE s.project_id = c.project_id AND s.user_id = c.user_id) AS script_count,
                  (SELECT COUNT(*)::int FROM cm_platform_exports pe WHERE pe.project_id = c.project_id AND pe.user_id = c.user_id) AS export_count
           FROM cm_campaigns c
           WHERE ${conds.join(' AND ')}
           ORDER BY c.updated_at DESC`,
          params,
        );
      },
    );
    return res.json({ campaigns });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/campaigns', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    brandProfileId: z.string().optional().nullable(),
    brandRevisionId: z.string().optional().nullable(),
    title: z.string().trim().min(1).max(160),
    objective: z.string().max(600).optional().default(''),
    niche: z.string().max(120).optional().default(''),
    targetAudience: z.string().max(300).optional().default(''),
    primaryPlatform: z.string().max(60).optional().default('youtube_shorts'),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional().default('9:16'),
    language: z.string().max(20).optional().default('en'),
    writingDirection: z.string().max(400).optional().default(''),
    visualDirection: z.string().max(400).optional().default(''),
    durationTargetSec: z.number().int().min(10).max(3600).optional().default(60),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign payload' });

  try {
    const campaignId = uid('cmp');
    const ts = now();
    await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_create_campaign' },
      async (tx) => {
        if (parsed.data.projectId) {
          const pr = await tx.get(`SELECT id FROM projects WHERE id = ? AND user_id = ?`, [parsed.data.projectId, req.user!.id]);
          if (!pr) throw Object.assign(new Error('Project not found'), { status: 404 });
        }
        await tx.run(
          `INSERT INTO cm_campaigns (id, user_id, project_id, brand_profile_id, brand_revision_id, title, objective, niche, target_audience, primary_platform, aspect_ratio, language, writing_direction, visual_direction, duration_target_sec, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
          [
            campaignId, req.user!.id, parsed.data.projectId ?? null, parsed.data.brandProfileId ?? null, parsed.data.brandRevisionId ?? null,
            parsed.data.title, parsed.data.objective, parsed.data.niche, parsed.data.targetAudience, parsed.data.primaryPlatform,
            parsed.data.aspectRatio, parsed.data.language, parsed.data.writingDirection, parsed.data.visualDirection, parsed.data.durationTargetSec, ts, ts,
          ],
        );
      },
    );
    return res.status(201).json({ campaignId });
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.get('/campaigns/:id', async (req, res, next) => {
  try {
    const campaign = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_get_campaign' },
      (tx) => tx.get<any>(`SELECT * FROM cm_campaigns WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]),
    );
    if (!campaign) return res.status(404).json({ error: 'Campaign brief not found' });
    return res.json({ campaign });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.patch('/campaigns/:id', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    title: z.string().trim().min(1).max(160).optional(),
    objective: z.string().max(600).optional(),
    niche: z.string().max(120).optional(),
    targetAudience: z.string().max(300).optional(),
    primaryPlatform: z.string().max(60).optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
    language: z.string().max(20).optional(),
    writingDirection: z.string().max(400).optional(),
    visualDirection: z.string().max(400).optional(),
    durationTargetSec: z.number().int().min(10).max(3600).optional(),
    status: z.enum(['draft', 'active', 'completed', 'archived']).optional(),
    selectedIdeaId: z.string().max(120).optional().nullable(),
    constraints: z.record(z.string(), z.unknown()).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign update' });

  try {
    const campaign = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_update_campaign' },
      (tx) =>
        updateCampaignBriefTx(tx, {
          userId: req.user!.id,
          campaignId: String(req.params.id),
          ...parsed.data,
        }),
    );
    return res.json({ campaign });
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/campaigns/:id/archive', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ archived: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid archive payload' });
  try {
    const campaign = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_archive_campaign' },
      async (tx) => {
        const existing = await tx.get<any>(`SELECT * FROM cm_campaigns WHERE id = ? AND user_id = ?`, [
          String(req.params.id),
          req.user!.id,
        ]);
        if (!existing) throw Object.assign(new Error('Campaign brief not found'), { status: 404 });
        const nextStatus =
          parsed.data.archived === false
            ? 'active'
            : parsed.data.archived === true
              ? 'archived'
              : existing.status === 'archived'
                ? 'active'
                : 'archived';
        return updateCampaignBriefTx(tx, {
          userId: req.user!.id,
          campaignId: existing.id,
          status: nextStatus,
        });
      },
    );
    return res.json({ campaign });
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.get('/workspace/search', async (req, res, next) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId.trim() ? req.query.projectId.trim() : null;
  const statusFilter = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : null;
  try {
    const result = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_workspace_search' },
      async (tx) => {
        const like = q ? `%${q}%` : null;
        const projParams: any[] = [req.user!.id];
        let projSql = `SELECT id, COALESCE(title, name) AS title, status, is_archived, aspect_ratio, format, updated_at
                       FROM projects WHERE user_id = ? AND deleted_at IS NULL`;
        if (projectId) {
          projSql += ` AND id = ?`;
          projParams.push(projectId);
        }
        if (statusFilter) {
          projSql += ` AND status = ?`;
          projParams.push(statusFilter);
        }
        if (like) {
          projSql += ` AND (COALESCE(title, name) ILIKE ? OR description ILIKE ?)`;
          projParams.push(like, like);
        }
        projSql += ` ORDER BY updated_at DESC LIMIT 20`;

        const cmpParams: any[] = [req.user!.id];
        let cmpSql = `SELECT id, project_id, title, objective, niche, primary_platform, status, updated_at
                      FROM cm_campaigns WHERE user_id = ?`;
        if (projectId) {
          cmpSql += ` AND project_id = ?`;
          cmpParams.push(projectId);
        }
        if (statusFilter) {
          cmpSql += ` AND status = ?`;
          cmpParams.push(statusFilter);
        }
        if (like) {
          cmpSql += ` AND (title ILIKE ? OR objective ILIKE ? OR niche ILIKE ?)`;
          cmpParams.push(like, like, like);
        }
        cmpSql += ` ORDER BY updated_at DESC LIMIT 20`;

        const ideaParams: any[] = [req.user!.id];
        let ideaSql = `SELECT id, project_id, campaign_id, title, suggested_hook AS hook, status, updated_at
                       FROM cm_research_ideas WHERE user_id = ?`;
        if (projectId) {
          ideaSql += ` AND project_id = ?`;
          ideaParams.push(projectId);
        }
        if (like) {
          ideaSql += ` AND (title ILIKE ? OR suggested_hook ILIKE ? OR topic_description ILIKE ?)`;
          ideaParams.push(like, like, like);
        }
        ideaSql += ` ORDER BY updated_at DESC LIMIT 20`;

        const scrParams: any[] = [req.user!.id];
        let scrSql = `SELECT id, project_id, title, format, version, updated_at FROM scripts WHERE user_id = ?`;
        if (projectId) {
          scrSql += ` AND project_id = ?`;
          scrParams.push(projectId);
        }
        if (like) {
          scrSql += ` AND (title ILIKE ? OR content ILIKE ?)`;
          scrParams.push(like, like);
        }
        scrSql += ` ORDER BY updated_at DESC LIMIT 20`;

        const assetParams: any[] = [req.user!.id];
        let assetSql = `SELECT a.id, a.project_id, a.original_name, a.kind, a.size, a.created_at,
                               COALESCE(m.category, 'other') AS category,
                               COALESCE(NULLIF(m.display_name, ''), a.original_name) AS display_name,
                               COALESCE(m.rights_confirmed, FALSE) AS rights_confirmed,
                               COALESCE(m.archived, FALSE) AS archived
                        FROM project_assets a
                        LEFT JOIN cm_project_asset_metadata m ON m.asset_id = a.id AND m.user_id = a.user_id
                        WHERE a.user_id = ? AND a.scan_status = 'clean'`;
        if (like) {
          assetSql += ` AND (a.original_name ILIKE ? OR COALESCE(m.display_name, '') ILIKE ? OR COALESCE(m.category, '') ILIKE ?)`;
          assetParams.push(like, like, like);
        }
        assetSql += ` ORDER BY a.created_at DESC LIMIT 20`;

        const charParams: any[] = [req.user!.id];
        let charSql = `SELECT id, project_id, name, status, approved_revision_id, updated_at
                       FROM cm_characters WHERE user_id = ?`;
        if (like) {
          charSql += ` AND name ILIKE ?`;
          charParams.push(like);
        }
        charSql += ` ORDER BY updated_at DESC LIMIT 20`;

        const expParams: any[] = [req.user!.id];
        let expSql = `SELECT id, project_id, platform, status, resolution, output_checksum, created_at
                      FROM cm_platform_exports WHERE user_id = ?`;
        if (projectId) {
          expSql += ` AND project_id = ?`;
          expParams.push(projectId);
        }
        if (statusFilter) {
          expSql += ` AND status = ?`;
          expParams.push(statusFilter);
        }
        if (like) {
          expSql += ` AND (platform ILIKE ? OR status ILIKE ?)`;
          expParams.push(like, like);
        }
        expSql += ` ORDER BY created_at DESC LIMIT 20`;

        const jobParams: any[] = [req.user!.id];
        let jobSql = `SELECT id, project_id, job_type, status, progress, created_at, updated_at
                      FROM render_jobs WHERE user_id = ?`;
        if (projectId) {
          jobSql += ` AND project_id = ?`;
          jobParams.push(projectId);
        }
        if (statusFilter) {
          jobSql += ` AND status = ?`;
          jobParams.push(statusFilter);
        }
        if (like) {
          jobSql += ` AND (status ILIKE ? OR job_type ILIKE ?)`;
          jobParams.push(like, like);
        }
        jobSql += ` ORDER BY updated_at DESC LIMIT 20`;

        return {
          query: q,
          projects: await tx.all<any>(projSql, projParams),
          campaigns: await tx.all<any>(cmpSql, cmpParams),
          ideas: await tx.all<any>(ideaSql, ideaParams),
          scripts: await tx.all<any>(scrSql, scrParams),
          sharedAssets: await tx.all<any>(assetSql, assetParams),
          sharedCharacters: await tx.all<any>(charSql, charParams),
          exports: await tx.all<any>(expSql, expParams),
          renderJobs: await tx.all<any>(jobSql, jobParams),
        };
      },
    );
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/research/run', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    campaignId: z.string().optional().nullable(),
    query: z.string().trim().min(2).max(500),
    niche: z.string().max(120).optional(),
    country: z.string().max(16).optional(),
    language: z.string().max(24).optional(),
    platform: z.string().max(40).optional(),
    dateWindow: z.string().max(24).optional(),
    requestedCount: z.number().int().min(1).max(25).optional(),
    enableNetworkSignals: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid research request' });

  try {
    const out = await runEvidenceBackedResearchOutsideTx({ userId: req.user!.id, ...parsed.data });
    return res.status(201).json(out);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.get('/research/runs', async (req, res, next) => {
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_research' },
      async (tx) => {
        const runs = await tx.all<any>(`SELECT * FROM cm_research_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`, [req.user!.id]);
        const ideas = await tx.all<any>(`SELECT * FROM cm_research_ideas WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100`, [req.user!.id]);
        return { runs, ideas };
      },
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.patch('/ideas/:id', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    status: z.enum(['DISCOVERED', 'SAVED', 'SELECTED', 'IN_PRODUCTION', 'PUBLISHED', 'REJECTED', 'ARCHIVED']).optional(),
    calendarDate: z.string().max(32).optional().nullable(),
    alternativeAnglePrompt: z.string().max(240).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid idea update' });

  try {
    const updated = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_update_idea' },
      async (tx) => {
        const idea = await tx.get<any>(`SELECT * FROM cm_research_ideas WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!idea) return null;
        const ts = now();
        const nextStatus = parsed.data.status ?? idea.status;
        const nextCal = parsed.data.calendarDate === undefined ? idea.calendar_date : parsed.data.calendarDate;
        const nextAngle = parsed.data.alternativeAnglePrompt
          ? `${idea.original_angle} · Alt: ${parsed.data.alternativeAnglePrompt}`
          : idea.original_angle;
        await tx.run(
          `UPDATE cm_research_ideas SET status = ?, calendar_date = ?, original_angle = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
          [nextStatus, nextCal, nextAngle, ts, idea.id, req.user!.id],
        );
        return { ...idea, status: nextStatus, calendar_date: nextCal, original_angle: nextAngle };
      },
    );
    if (!updated) return res.status(404).json({ error: 'Idea not found' });
    return res.json({ idea: updated });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.get('/ideas/:id/similar', async (req, res, next) => {
  try {
    const matches = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_similar_ideas' },
      async (tx) => {
        const target = await tx.get<any>(`SELECT * FROM cm_research_ideas WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!target) return null;
        const all = await tx.all<any>(`SELECT * FROM cm_research_ideas WHERE user_id = ? AND id != ?`, [req.user!.id, target.id]);
        return all
          .map((other) => ({
            id: other.id,
            title: other.title,
            status: other.status,
            similarity: Number(computeJaccardSimilarity(`${target.title} ${target.topic_description}`, `${other.title} ${other.topic_description}`).toFixed(2)),
          }))
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, 10);
      },
    );
    if (!matches) return res.status(404).json({ error: 'Idea not found' });
    return res.json({ similarIdeas: matches });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/ideas/:id/alternative-angle', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ prompt: z.string().max(320).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid alternative angle payload' });
  try {
    const idea = await reangleIdeaOutsideTx({
      userId: req.user!.id,
      ideaId: String(req.params.id),
      prompt: parsed.data.prompt,
    });
    return res.json({ idea });
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

/* ==================== MODULE E & F: WRITING STYLE & SCRIPT STUDIO ==================== */

createModeStudioRouter.get('/writing-styles', async (req, res, next) => {
  try {
    const profiles = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_writing_styles' },
      (tx) => tx.all<any>(`SELECT * FROM cm_writing_style_profiles WHERE user_id = ? ORDER BY updated_at DESC`, [req.user!.id]),
    );
    return res.json({ catalog: WRITING_STYLE_CATALOG, durationPresets: DURATION_PRESETS, profiles });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/writing-styles/analyze-preview', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    referenceText: z.string().trim().min(10).max(40000),
    baseStyle: z.string().max(64).optional().default('educational_explainer'),
    customDirection: z.string().max(800).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reference script sample (>= 10 chars) is required' });
  try {
    const out = await analyzeReferenceWritingStyleOutsideTx(parsed.data);
    const qa = runWritingStyleQa({
      name: 'Preview',
      baseStyle: parsed.data.baseStyle,
      customDirection: parsed.data.customDirection,
      analysis: out.analysis,
    });
    return res.json({ analysis: out.analysis, qa });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/writing-styles', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    name: z.string().trim().min(1).max(120),
    baseStyle: z.string().max(64).optional().default('educational_explainer'),
    isHybrid: z.boolean().optional().default(false),
    hybridComponents: z.array(z.string()).optional().default([]),
    referenceText: z.string().max(40000).optional(),
    customDirection: z.string().max(800).optional().default(''),
    brandProfileId: z.string().optional().nullable(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid writing style' });

  const styleId = uid('wst');
  const ts = now();

  try {
    const { analysis } = await analyzeReferenceWritingStyleOutsideTx({
      referenceText: parsed.data.referenceText,
      baseStyle: parsed.data.baseStyle,
      customDirection: parsed.data.customDirection,
    });
    const qa = runWritingStyleQa({
      name: parsed.data.name,
      baseStyle: parsed.data.baseStyle,
      isHybrid: parsed.data.isHybrid,
      hybridComponents: parsed.data.hybridComponents,
      customDirection: parsed.data.customDirection,
      analysis,
    });

    await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_create_writing_style' },
      (tx) =>
        tx.run(
          `INSERT INTO cm_writing_style_profiles
           (id, user_id, brand_profile_id, name, base_style, is_hybrid, hybrid_components_json, analysis_json, example_hook, tone_description, custom_direction, verified, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, true, ?, ?)`,
          [
            styleId,
            req.user!.id,
            parsed.data.brandProfileId ?? null,
            parsed.data.name,
            parsed.data.baseStyle,
            parsed.data.isHybrid,
            JSON.stringify(parsed.data.hybridComponents),
            JSON.stringify({ ...analysis, qa }),
            WRITING_STYLE_CATALOG.find((c) => c.id === parsed.data.baseStyle)?.exampleHook || '',
            WRITING_STYLE_CATALOG.find((c) => c.id === parsed.data.baseStyle)?.toneDescription || 'Custom calibrated direction',
            parsed.data.customDirection,
            ts,
            ts,
          ],
        ),
    );
    return res.status(201).json({ styleId, analysis, qa });
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/writing-styles/calibrate', (req, res) => {
  const parsed = z.object({
    language: z.string().optional(),
    targetDurationSec: z.number().int().positive().max(7200).optional(),
    targetWordCount: z.number().int().positive().max(30000).optional(),
    narrationStyle: z.string().optional(),
    pauseIntensity: z.enum(['tight', 'balanced', 'dramatic']).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid calibration input' });
  return res.json(calibrateScriptLength(parsed.data));
});

createModeStudioRouter.get('/scripts', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_scripts' },
      async (tx) => {
        const scripts = await tx.all<any>(`SELECT * FROM scripts WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC`, [projectId, req.user!.id]);
        const revisions = await tx.all<any>(`SELECT * FROM cm_script_revisions WHERE project_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 50`, [projectId, req.user!.id]);
        const approvals = await tx.all<any>(`SELECT * FROM cm_script_approvals WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 25`, [projectId, req.user!.id]);
        return { scripts, revisions, approvals };
      },
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/scripts/generate', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    title: z.string().max(140).optional(),
    topic: z.string().trim().min(2).max(2000),
    language: z.string().max(20).optional(),
    writingStyleId: z.string().optional().nullable(),
    writingDirection: z.string().max(500).optional(),
    targetDurationSec: z.number().int().min(10).max(3600).optional(),
    targetWordCount: z.number().int().min(20).max(15000).optional(),
    format: z.enum(['short', 'explainer', 'documentary']).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid script generate request' });

  try {
    const out = await generateStructuredScriptOutsideTx({
      userId: req.user!.id,
      ...parsed.data,
    });
    if (out.blocked) return res.status(503).json({ error: out.reason, code: 'AI_PROVIDER_UNCONFIGURED' });
    return res.status(201).json(out);
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.get('/scripts/:id/diff', async (req, res, next) => {
  try {
    const baseRevId = typeof req.query.baseRevId === 'string' ? req.query.baseRevId : undefined;
    const targetRevId = typeof req.query.targetRevId === 'string' ? req.query.targetRevId : undefined;
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_diff_script_revs' },
      async (tx) => {
        const script = await tx.get<any>(`SELECT id FROM scripts WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!script) return null;
        const revs = await tx.all<any>(
          `SELECT * FROM cm_script_revisions WHERE script_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 20`,
          [script.id, req.user!.id],
        );
        const target = targetRevId ? revs.find((r) => r.id === targetRevId) : revs[0];
        const base = baseRevId ? revs.find((r) => r.id === baseRevId) : revs[1] ?? revs[0];
        return {
          baseRevisionId: base?.id ?? null,
          targetRevisionId: target?.id ?? null,
          diff: base && target ? computeScriptRevisionDiff(base, target) : [],
        };
      },
    );
    if (!data) return res.status(404).json({ error: 'Script not found' });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/scripts/:id/revisions', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    segments: z.array(z.object({
      id: z.string().optional(),
      order: z.number().int().optional(),
      type: z.string().optional(),
      text: z.string().min(1),
      writingDirection: z.string().optional(),
      deliverySuggestion: z.string().optional(),
      sourceRefs: z.array(z.string()).optional(),
      locked: z.boolean().optional(),
    })).optional(),
    restoreFromRevisionId: z.string().optional(),
    editSource: z.enum(['manual_edit', 'composer_patch', 'restore']).optional().default('manual_edit'),
    editSummary: z.string().max(300).optional().default('Manual script revision'),
    lockedSegmentIds: z.array(z.string()).optional(),
  }).safeParse(req.body);
  if (!parsed.success || (!parsed.data.restoreFromRevisionId && (!parsed.data.segments || parsed.data.segments.length === 0))) {
    return res.status(400).json({ error: parsed.success ? 'segments or restoreFromRevisionId required' : (parsed.error.issues[0]?.message || 'Invalid script revision') });
  }

  try {
    const rev = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_add_script_revision' },
      (tx) => createScriptRevisionTx(tx, {
        userId: req.user!.id,
        scriptId: String(req.params.id),
        segments: parsed.data.segments as Array<Partial<ScriptSegment>> | undefined,
        restoreFromRevisionId: parsed.data.restoreFromRevisionId,
        editSource: parsed.data.restoreFromRevisionId ? 'restore' : parsed.data.editSource,
        editSummary: parsed.data.editSummary,
        lockedSegmentIds: parsed.data.lockedSegmentIds,
      }),
    );
    return res.status(201).json(rev);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409 || err?.status === 400) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/scripts/:id/composer-edit', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    instruction: z.string().trim().min(2).max(1000),
    selectedSegmentIds: z.array(z.string()).optional(),
    apply: z.boolean().optional().default(false),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid script composer edit request' });

  try {
    const out = await composerEditScriptOutsideTx({
      userId: req.user!.id,
      scriptId: String(req.params.id),
      instruction: parsed.data.instruction,
      selectedSegmentIds: parsed.data.selectedSegmentIds,
      apply: parsed.data.apply,
    });
    if (out.blocked) {
      return res.status(503).json({ error: out.reason, code: 'AI_PROVIDER_UNCONFIGURED' });
    }
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409 || err?.status === 502) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

createModeStudioRouter.post('/scripts/:id/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    revisionId: z.string().min(1),
    contentHash: z.string().min(1),
    note: z.string().max(300).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'revisionId and contentHash are required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_script' },
      (tx) => approveScriptRevisionTx(tx, {
        userId: req.user!.id,
        userEmail: req.user!.email,
        scriptId: String(req.params.id),
        revisionId: parsed.data.revisionId,
        contentHash: parsed.data.contentHash,
        note: parsed.data.note,
      }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

/* ==================== MODULE G: VOICEOVER STUDIO ==================== */

createModeStudioRouter.get('/voiceover/models', (_req, res) => {
  res.json({
    models: Object.values(ELEVENLABS_MODEL_CAPABILITIES),
    emotions: DELIVERY_EMOTIONS,
  });
});

createModeStudioRouter.get('/voiceover/voices', async (req, res, next) => {
  try {
    const result = await listElevenLabsVoices({
      filters: {
        language: typeof req.query.language === 'string' ? req.query.language : undefined,
        accent: typeof req.query.accent === 'string' ? req.query.accent : undefined,
        presentation: typeof req.query.presentation === 'string' ? req.query.presentation : undefined,
        age: typeof req.query.age === 'string' ? req.query.age : undefined,
        useCase: typeof req.query.useCase === 'string' ? req.query.useCase : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
      },
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/audition', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().optional().nullable(),
    voiceId: z.string().min(1),
    modelId: z.string().optional(),
    sampleText: z.string().min(3).max(400),
    totalScriptWordCount: z.number().int().min(1).max(30000).optional(),
    expectedWpm: z.number().min(60).max(240).optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid audition request' });

  try {
    const out = await auditionElevenLabsVoiceOutsideTx({
      userId: req.user!.id,
      projectId: parsed.data.projectId ?? null,
      voiceId: parsed.data.voiceId,
      modelId: parsed.data.modelId,
      sampleText: parsed.data.sampleText,
      totalScriptWordCount: parsed.data.totalScriptWordCount,
      expectedWpm: parsed.data.expectedWpm,
      settings: parsed.data.settings,
    });
    if (out.blocked) {
      return res.status(503).json({ error: out.reason, code: out.code });
    }
    return res.json(out);
  } catch (err: any) {
    return next(err);
  }
});

createModeStudioRouter.get('/voiceover/sessions', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : '';
  if (!projectId) return res.status(400).json({ error: 'projectId is required' });
  try {
    const data = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_list_vo_sessions' },
      async (tx) => {
        const sessions = await tx.all<any>(
          `SELECT * FROM cm_voiceover_sessions WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC`,
          [projectId, req.user!.id],
        );
        const voiceoverAssets = await tx.all<any>(
          `SELECT id, original_name, duration, size, scan_status, created_at
           FROM project_assets
           WHERE project_id = ? AND user_id = ? AND kind = 'voiceover' AND scan_status = 'clean'
           ORDER BY created_at DESC LIMIT 25`,
          [projectId, req.user!.id],
        );
        return { sessions, voiceoverAssets, modelCapabilities: ELEVENLABS_MODEL_CAPABILITIES };
      },
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/sessions', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    projectId: z.string().min(1),
    scriptId: z.string().min(1),
    scriptRevisionId: z.string().min(1),
    provider: z.enum(['elevenlabs', 'uploaded', 'custom']).optional(),
    voiceId: z.string().optional(),
    voiceName: z.string().optional(),
    modelId: z.string().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    globalDelivery: z.enum(['neutral', 'calm', 'excited', 'suspenseful', 'sad', 'confident', 'curious', 'serious', 'humorous', 'energetic', 'dramatic', 'custom']).optional(),
    pronunciationDict: z.array(z.object({ term: z.string().min(1), spokenAs: z.string().min(1) })).optional(),
    cloningPermissionConfirmed: z.boolean().optional(),
    cloneFromSessionId: z.string().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid voiceover session' });

  try {
    const created = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_create_vo_session' },
      (tx) => createVoiceoverSessionTx(tx, { userId: req.user!.id, ...parsed.data }),
    );
    return res.status(201).json(created);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

createModeStudioRouter.patch('/voiceover/sessions/:id', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    voiceId: z.string().optional(),
    voiceName: z.string().optional(),
    modelId: z.string().optional(),
    provider: z.enum(['elevenlabs', 'uploaded', 'custom']).optional(),
    cloningPermissionConfirmed: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    globalDelivery: z.enum(['neutral', 'calm', 'excited', 'suspenseful', 'sad', 'confident', 'curious', 'serious', 'humorous', 'energetic', 'dramatic', 'custom']).optional(),
    pronunciationDict: z.array(z.object({ term: z.string().min(1), spokenAs: z.string().min(1) })).optional(),
    segmentUpdates: z.array(z.object({
      segmentId: z.string().min(1),
      delivery: z.enum(['neutral', 'calm', 'excited', 'suspenseful', 'sad', 'confident', 'curious', 'serious', 'humorous', 'energetic', 'dramatic', 'custom']).optional(),
      deliveryInstruction: z.string().max(240).optional(),
      pauseAfterSec: z.number().min(0).max(4).optional(),
    })).optional(),
    wordTimingOverrides: z.record(z.string(), z.array(z.object({
      word: z.string().min(1),
      startSec: z.number().min(0),
      endSec: z.number().min(0),
    }))).optional(),
    restoreRevisionNumber: z.number().int().min(1).optional(),
  }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid voiceover update' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_update_vo_session' },
      (tx) => updateVoiceoverSessionTx(tx, { userId: req.user!.id, sessionId: String(req.params.id), ...parsed.data }),
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/sessions/:id/segments/:segmentId/synthesize', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    delivery: z.enum(['neutral', 'calm', 'excited', 'suspenseful', 'sad', 'confident', 'curious', 'serious', 'humorous', 'energetic', 'dramatic', 'custom']).optional(),
    deliveryInstruction: z.string().max(240).optional(),
    pauseAfterSec: z.number().min(0).max(4).optional(),
    uploadedAssetId: z.string().optional(),
  }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid segment synthesis options' });

  try {
    const out = await synthesizeVoiceoverSegmentOutsideTx({
      userId: req.user!.id,
      sessionId: String(req.params.id),
      segmentId: String(req.params.segmentId),
      ...parsed.data,
    });
    if (out.blocked) return res.status(503).json({ error: out.reason, code: 'ELEVENLABS_UNCONFIGURED', segment: out.segment });
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/sessions/:id/synthesize-all', requireVerifiedEmail, async (req, res, next) => {
  try {
    const sess = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_vo_list_segs' },
      (tx) => tx.get<any>(`SELECT id, status, segments_json FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]),
    );
    if (!sess) return res.status(404).json({ error: 'Voiceover session not found' });
    if (sess.status === 'invalidated') return res.status(409).json({ error: 'Voiceover session invalidated by script update' });
    const segments = safeJson<any[]>(sess.segments_json, []);
    const targetSegs = segments.filter((s) => s.status !== 'ready');
    const results: any[] = [];
    for (const seg of targetSegs) {
      const r = await synthesizeVoiceoverSegmentOutsideTx({
        userId: req.user!.id,
        sessionId: String(req.params.id),
        segmentId: String(seg.segmentId),
      });
      results.push(r);
      if (r.blocked) {
        return res.status(503).json({ error: r.reason, code: 'ELEVENLABS_UNCONFIGURED', results });
      }
    }
    const last = results[results.length - 1] ?? null;
    return res.json({ synthesizedCount: results.length, lastResult: last });
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/sessions/:id/realign', requireVerifiedEmail, async (req, res, next) => {
  try {
    const out = await rebuildAlignmentAndStitchOutsideTx({
      userId: req.user!.id,
      sessionId: String(req.params.id),
    });
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/sessions/:id/stitch', requireVerifiedEmail, async (req, res, next) => {
  try {
    const out = await rebuildAlignmentAndStitchOutsideTx({
      userId: req.user!.id,
      sessionId: String(req.params.id),
    });
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

createModeStudioRouter.post('/voiceover/sessions/:id/approve', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ contentHash: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'contentHash is required' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'cm_approve_vo' },
      async (tx) => {
        const sess = await tx.get<any>(`SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [String(req.params.id), req.user!.id]);
        if (!sess) throw Object.assign(new Error('Voiceover session not found'), { status: 404 });
        if (sess.content_hash !== parsed.data.contentHash) {
          throw Object.assign(new Error('Voiceover revision hash mismatch'), { status: 409 });
        }
        if (sess.qa_status === 'BLOCKED' || sess.status === 'invalidated') {
          throw Object.assign(new Error(`Voiceover cannot be approved in state ${sess.status} / QA ${sess.qa_status}`), { status: 409 });
        }
        const ts = now();
        await tx.run(
          `UPDATE cm_voiceover_sessions SET status = 'approved', approved_at = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
          [ts, ts, sess.id, req.user!.id],
        );
        return { sessionId: sess.id, status: 'approved', approvedAt: ts, contentHash: sess.content_hash };
      },
    );
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});
