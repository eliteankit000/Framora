import { logAuditTx, now, uid, type TxClient } from '../../db.ts';
import { sha256Canonical } from '../canonical-hash.ts';
import { computeStyleCoverageReport, type StyleCoverageReport } from './coverage-analyzer.ts';
import { validateEditAst, computeEditAstHash, type FramoraEditAst } from './edit-ast.ts';
import { buildAnalyzerCapabilityRegistry, probeReverseEngineeringEnvironment } from './capabilities.ts';
import { evaluateStyleMilestones, type StyleProgressSummary } from './milestones.ts';
import { buildRendererCapabilityReport, type TestLabTestType } from './renderer-mapper.ts';
import {
  buildDefaultDomainStates,
  buildInitial14DomainSpec,
  type DomainApplicabilityState,
  type DomainStatesMap,
  type StyleDomainId,
} from './taxonomy-154.ts';
import {
  assertSafeFilenameExtension,
  classifyResourceType,
  FocusSelectionSchema,
  type FocusSelection,
  type UniversalResourceType,
} from './resource-intake.ts';
import type { ExtractedSourceReport } from './analyzer-worker.ts';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface ProgressiveResourceInput {
  assetId: string;
  role?: 'overall' | 'pacing' | 'color' | 'typography' | 'transitions' | 'audio' | 'camera';
  resourceType?: UniversalResourceType;
  userLabel?: string;
  purposeNote?: string;
  focusSelection?: FocusSelection;
  rightsConfirmed: boolean;
}

export function computeRevisionIntelligence(params: {
  revisionId: string;
  editAst: FramoraEditAst;
  reports?: ExtractedSourceReport[];
  domainStates?: DomainStatesMap;
  conflicts?: any[];
  hasScriptsOrTextAnalyzed?: boolean;
  hasRenderedPreview?: boolean;
  hasPassedVisualQa?: boolean;
  hasPassedAudioQa?: boolean;
  revisionCount?: number;
  hasApprovedRevision?: boolean;
  previewStale?: boolean;
}) {
  const rendererReport = buildRendererCapabilityReport();
  const built = buildInitial14DomainSpec({
    editAst: params.editAst,
    reports: params.reports,
    domainStates: params.domainStates,
    supportByKey: rendererReport.supportByPropertyKey,
  });

  const coverage = computeStyleCoverageReport({
    propertyRecords: built.propertyRecords,
    domainStates: built.domainStates,
    rendererReport,
    conflicts: params.conflicts,
    previewStatus: {
      hasPreview: Boolean(params.hasRenderedPreview),
      passed: Boolean(params.hasPassedVisualQa),
      staleForRevision: Boolean(params.previewStale),
    },
    approvalStatus: {
      approved: Boolean(params.hasApprovedRevision),
      revisionId: params.hasApprovedRevision ? params.revisionId : null,
      contentHash: params.hasApprovedRevision ? computeEditAstHash(params.editAst) : null,
    },
  });

  const milestones = evaluateStyleMilestones({
    styleCreated: true,
    hasValidSources: (params.reports?.length ?? 1) > 0,
    hasProbedMedia: (params.reports?.length ?? 1) > 0,
    hasScriptsOrTextAnalyzed: Boolean(params.hasScriptsOrTextAnalyzed),
    domainsConfirmed: true,
    domainStates: built.domainStates,
    hasSpecAssembled: true,
    hasRendererMapped: true,
    hasDemoPlanPrepared: coverage.previewGate.canApproveForPreview,
    hasRenderedPreviewForCurrentRev: Boolean(params.hasRenderedPreview),
    hasPassedVisualQaForCurrentRev: Boolean(params.hasPassedVisualQa),
    hasPassedAudioQaForCurrentRev: Boolean(params.hasPassedAudioQa ?? params.hasPassedVisualQa),
    hasRevisionsOrRefinements: (params.revisionCount ?? 1) > 1,
    hasFinalValidation: Boolean(params.hasPassedVisualQa && params.hasApprovedRevision),
    hasSavedApprovedRevision: Boolean(params.hasApprovedRevision && params.hasPassedVisualQa),
    previewStaleFromUpstreamChange: params.previewStale,
  });

  return {
    spec14Domains: built.spec,
    domainStates: built.domainStates,
    propertyRecords: built.propertyRecords,
    coverage,
    rendererReport,
    milestones,
  };
}

export async function persistRevisionEvidenceRowsTx(
  tx: TxClient,
  params: {
    userId: string;
    styleProfileId: string;
    revisionId: string;
    propertyRecords: ReturnType<typeof computeRevisionIntelligence>['propertyRecords'];
    rendererVersion: string;
  },
) {
  const existingEv = await tx.get<any>(
    `SELECT id FROM re_style_property_evidence WHERE style_profile_id = ? AND revision_id = ? LIMIT 1`,
    [params.styleProfileId, params.revisionId],
  );
  if (existingEv) return;

  for (const rec of params.propertyRecords) {
    if (rec.classification === 'missing' && rec.uncertainty.includes('skipped')) continue;
    if (rec.classification === 'missing' && rec.value === null) continue;
    await tx.run(
      `INSERT INTO re_style_property_evidence
       (id, user_id, style_profile_id, revision_id, property_key, domain, typed_value_json, unit, source_resource_id, evidence_location_json, classification, confidence, uncertainty_note, renderer_support, approval_state, extractor_meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uid('rpev'),
        params.userId,
        params.styleProfileId,
        params.revisionId,
        rec.key,
        rec.domain,
        JSON.stringify(rec.value),
        rec.unit,
        rec.sourceResourceId,
        JSON.stringify(rec.evidenceLocation),
        rec.classification === 'missing' ? 'inferred' : rec.classification,
        rec.confidence,
        rec.uncertainty,
        rec.rendererSupport,
        rec.approvalState,
        JSON.stringify({ taxonomyVersion: '1.0.0', rendererVersion: params.rendererVersion }),
      ],
    );
  }
}

export async function addResourcesToSetTx(
  tx: TxClient,
  params: { userId: string; setId: string; resources: ProgressiveResourceInput[] },
) {
  const set = await tx.get<any>(
    `SELECT * FROM re_analysis_sets WHERE id = ? AND user_id = ?`,
    [params.setId, params.userId],
  );
  if (!set) throw Object.assign(new Error('Analysis set not found'), { status: 404, code: 'RE_SET_NOT_FOUND' });

  const activeExisting = await tx.all<any>(
    `SELECT * FROM re_analysis_sources WHERE analysis_set_id = ? AND user_id = ? AND COALESCE(lifecycle_state, 'active') = 'active' ORDER BY order_index ASC`,
    [params.setId, params.userId],
  );
  if (activeExisting.length + params.resources.length > 8) {
    throw Object.assign(new Error('Maximum 8 active resources per analysis set'), {
      status: 400,
      code: 'RE_TOO_MANY_SOURCES',
    });
  }

  const ts = now();
  const added: any[] = [];
  let nextOrder = activeExisting.reduce((m, r) => Math.max(m, Number(r.order_index || 0)), -1) + 1;

  for (const item of params.resources) {
    if (!item.rightsConfirmed) {
      throw Object.assign(new Error('Explicit usage-rights confirmation is required for every resource'), {
        status: 400,
        code: 'RE_RIGHTS_REQUIRED',
      });
    }
    const asset = await tx.get<any>(
      `SELECT * FROM project_assets WHERE id = ? AND user_id = ?`,
      [item.assetId, params.userId],
    );
    if (!asset) throw Object.assign(new Error(`Resource asset ${item.assetId} not found`), { status: 404 });
    if (set.project_id && asset.project_id && asset.project_id !== set.project_id) {
      throw Object.assign(new Error('Resource belongs to a different project'), { status: 403 });
    }
    if (asset.status === 'rejected' || asset.scan_status === 'infected' || asset.scan_status === 'scan_failed') {
      throw Object.assign(new Error(`Resource ${asset.original_name} failed security scan`), { status: 400 });
    }

    const filename = asset.original_name || asset.filename || asset.id;
    assertSafeFilenameExtension(filename);

    const dup = activeExisting.some((x) => x.asset_id === item.assetId);
    if (dup) {
      throw Object.assign(new Error(`Resource ${filename} is already attached to this set`), { status: 409 });
    }

    const rType = classifyResourceType({
      explicitType: item.resourceType,
      assetKind: asset.kind,
      mime: asset.detected_mime || asset.mime,
      filename,
    });
    const focus = item.focusSelection ? FocusSelectionSchema.parse(item.focusSelection) : {};
    const id = uid('rsrc');
    const meta = safeJson<Record<string, any>>(asset.meta, {});

    await tx.run(
      `INSERT INTO re_analysis_sources
       (id, analysis_set_id, user_id, project_id, asset_id, order_index, source_role, resource_type, user_label, purpose_note, focus_selection_json, lifecycle_state, filename, mime, size_bytes, sha256_checksum, duration_sec, width, height, rights_confirmed, rights_attested_at, scan_status, analysis_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, TRUE, NOW(), ?, 'pending', ?, ?)`,
      [
        id,
        params.setId,
        params.userId,
        set.project_id ?? asset.project_id ?? null,
        asset.id,
        nextOrder++,
        item.role ?? 'overall',
        rType,
        (item.userLabel || '').slice(0, 120),
        (item.purposeNote || '').slice(0, 500),
        JSON.stringify(focus),
        filename,
        asset.detected_mime || asset.mime || 'application/octet-stream',
        Number(asset.size ?? 0),
        String(meta?.sha256 || asset.sha256 || ''),
        asset.duration ?? null,
        asset.width ?? null,
        asset.height ?? null,
        asset.scan_status || 'clean',
        ts,
        ts,
      ],
    );
    added.push(await tx.get(`SELECT * FROM re_analysis_sources WHERE id = ?`, [id]));
  }

  // Upstream resource changed -> mark any active approvals for linked style superseded so preview/QA re-runs
  if (set.active_style_profile_id) {
    await tx.run(
      `UPDATE re_style_approvals SET status = 'superseded' WHERE style_profile_id = ? AND user_id = ? AND status = 'approved'`,
      [set.active_style_profile_id, params.userId],
    );
  }

  await logAuditTx(tx, params.userId, null, 're.resources_added_progressively', 're_analysis_set', params.setId, {
    addedCount: added.length,
  });

  return added;
}

export async function updateSetResourceTx(
  tx: TxClient,
  params: {
    userId: string;
    setId: string;
    sourceId: string;
    userLabel?: string;
    purposeNote?: string;
    role?: string;
    focusSelection?: FocusSelection;
    lifecycleState?: 'active' | 'removed';
  },
) {
  const src = await tx.get<any>(
    `SELECT * FROM re_analysis_sources WHERE id = ? AND analysis_set_id = ? AND user_id = ?`,
    [params.sourceId, params.setId, params.userId],
  );
  if (!src) throw Object.assign(new Error('Resource not found'), { status: 404 });

  const ts = now();
  await tx.run(
    `UPDATE re_analysis_sources
     SET user_label = COALESCE(?, user_label),
         purpose_note = COALESCE(?, purpose_note),
         source_role = COALESCE(?, source_role),
         focus_selection_json = COALESCE(?, focus_selection_json),
         lifecycle_state = COALESCE(?, lifecycle_state),
         updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [
      params.userLabel !== undefined ? params.userLabel.slice(0, 120) : null,
      params.purposeNote !== undefined ? params.purposeNote.slice(0, 500) : null,
      params.role ?? null,
      params.focusSelection ? JSON.stringify(FocusSelectionSchema.parse(params.focusSelection)) : null,
      params.lifecycleState ?? null,
      ts,
      params.sourceId,
      params.userId,
    ],
  );

  const set = await tx.get<any>(`SELECT active_style_profile_id FROM re_analysis_sets WHERE id = ?`, [params.setId]);
  if (set?.active_style_profile_id && params.lifecycleState === 'removed') {
    await tx.run(
      `UPDATE re_style_approvals SET status = 'superseded' WHERE style_profile_id = ? AND user_id = ? AND status = 'approved'`,
      [set.active_style_profile_id, params.userId],
    );
  }

  return tx.get(`SELECT * FROM re_analysis_sources WHERE id = ?`, [params.sourceId]);
}

export async function getStyleProgressAndIntelligenceTx(
  tx: TxClient,
  userId: string,
  styleProfileId: string,
): Promise<{
  progress: StyleProgressSummary;
  coverage: StyleCoverageReport;
  rendererReport: ReturnType<typeof buildRendererCapabilityReport>;
  analyzerCapabilities: any[];
  approval: any | null;
  latestPreviewForRevision: any | null;
  spec14Domains: any;
  domainStates: DomainStatesMap;
  propertyEvidence: any[];
  trainingSessions: any[];
} | null> {
  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [styleProfileId, userId],
  );
  if (!style) return null;

  const rev = await tx.get<any>(
    `SELECT * FROM re_style_profile_revisions WHERE id = ? AND user_id = ?`,
    [style.current_revision_id, userId],
  );
  if (!rev) return null;

  const allRevs = await tx.all<any>(
    `SELECT id FROM re_style_profile_revisions WHERE style_profile_id = ? AND user_id = ?`,
    [styleProfileId, userId],
  );

  const sources = style.analysis_set_id
    ? await tx.all<any>(
        `SELECT * FROM re_analysis_sources WHERE analysis_set_id = ? AND user_id = ? AND COALESCE(lifecycle_state, 'active') = 'active'`,
        [style.analysis_set_id, userId],
      )
    : [];

  const approval = await tx.get<any>(
    `SELECT * FROM re_style_approvals WHERE style_profile_id = ? AND revision_id = ? AND content_hash = ? AND status = 'approved' AND user_id = ? ORDER BY approved_at DESC LIMIT 1`,
    [styleProfileId, rev.id, rev.content_hash, userId],
  );

  const previewForRev = await tx.get<any>(
    `SELECT * FROM re_style_previews WHERE style_profile_id = ? AND style_revision_id = ? AND revision_content_hash = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
    [styleProfileId, rev.id, rev.content_hash, userId],
  );

  const ast = validateEditAst(safeJson(rev.edit_ast_json, {}));
  const rendererReport = buildRendererCapabilityReport();
  const hasAudio = sources.some((s) => s.resource_type === 'audio' || safeJson<any>(s.per_video_analysis_json, {}).audio?.present);
  const hasTextSources = sources.some((s) => ['script', 'document', 'instruction'].includes(s.resource_type));

  const storedDomainStates = safeJson<DomainStatesMap | null>(rev.domain_states_json, null);
  const domainStates = storedDomainStates && Object.keys(storedDomainStates).length > 0
    ? storedDomainStates
    : buildDefaultDomainStates({ hasAudioStream: hasAudio });

  const built = buildInitial14DomainSpec({
    editAst: ast,
    reports: sources
      .map((s) => safeJson<ExtractedSourceReport | null>(s.per_video_analysis_json, null))
      .filter((r): r is ExtractedSourceReport => Boolean(r && r.sourceId)),
    domainStates,
    supportByKey: rendererReport.supportByPropertyKey,
  });

  const conflicts = safeJson<any[]>(rev.conflicts_json, []);
  const previewPassed = Boolean(previewForRev?.qa_passed);
  const hasPreview = Boolean(previewForRev);

  const coverage = computeStyleCoverageReport({
    propertyRecords: built.propertyRecords,
    domainStates: built.domainStates,
    rendererReport,
    conflicts,
    previewStatus: {
      hasPreview,
      passed: previewPassed,
      staleForRevision: Boolean(style.latest_preview_id && !previewForRev),
    },
    approvalStatus: {
      approved: Boolean(approval),
      revisionId: approval ? rev.id : null,
      contentHash: approval ? rev.content_hash : null,
    },
  });

  const progress = evaluateStyleMilestones({
    styleCreated: true,
    hasValidSources: sources.length > 0,
    hasProbedMedia: sources.every((s) => s.analysis_status === 'completed') && sources.length > 0,
    hasScriptsOrTextAnalyzed: hasTextSources,
    domainsConfirmed: true,
    domainStates: built.domainStates,
    hasSpecAssembled: true,
    hasRendererMapped: true,
    hasDemoPlanPrepared: coverage.previewGate.canApproveForPreview,
    hasRenderedPreviewForCurrentRev: hasPreview && previewForRev?.status === 'ready',
    hasPassedVisualQaForCurrentRev: previewPassed,
    hasPassedAudioQaForCurrentRev: previewPassed,
    hasRevisionsOrRefinements: allRevs.length > 1,
    hasFinalValidation: previewPassed && Boolean(approval),
    hasSavedApprovedRevision: Boolean(style.production_type && approval && previewPassed),
    previewStaleFromUpstreamChange: Boolean(style.latest_preview_id && !previewForRev),
  });

  const envProbe = await probeReverseEngineeringEnvironment(false);
  const analyzerCapabilities = buildAnalyzerCapabilityRegistry(envProbe);

  const propertyEvidence = await tx.all<any>(
    `SELECT * FROM re_style_property_evidence WHERE style_profile_id = ? AND revision_id = ? AND user_id = ? ORDER BY domain ASC, property_key ASC`,
    [styleProfileId, rev.id, userId],
  );

  const trainingSessions = await tx.all<any>(
    `SELECT * FROM re_style_training_sessions WHERE style_profile_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 10`,
    [styleProfileId, userId],
  );

  return {
    progress,
    coverage,
    rendererReport,
    analyzerCapabilities,
    approval: approval || null,
    latestPreviewForRevision: previewForRev
      ? {
          ...previewForRev,
          qa_report_json: safeJson(previewForRev.qa_report_json, {}),
          qa_checks_json: safeJson(previewForRev.qa_checks_json, []),
        }
      : null,
    spec14Domains: built.spec,
    domainStates: built.domainStates,
    propertyEvidence: propertyEvidence.map((e) => ({
      ...e,
      typed_value_json: safeJson(e.typed_value_json, null),
      evidence_location_json: safeJson(e.evidence_location_json, {}),
    })),
    trainingSessions: trainingSessions.map((t) => ({
      ...t,
      feedback_log_json: safeJson(t.feedback_log_json, []),
    })),
  };
}

export async function updateStyleDomainsTx(
  tx: TxClient,
  params: {
    userId: string;
    styleProfileId: string;
    domain: StyleDomainId;
    state: DomainApplicabilityState;
    skipReason?: string;
    expectedBaseHash?: string;
  },
) {
  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [params.styleProfileId, params.userId],
  );
  if (!style) throw Object.assign(new Error('Style profile not found'), { status: 404 });

  const currentRev = await tx.get<any>(
    `SELECT * FROM re_style_profile_revisions WHERE id = ? AND user_id = ?`,
    [style.current_revision_id, params.userId],
  );
  if (!currentRev) throw Object.assign(new Error('Revision not found'), { status: 404 });

  if (params.expectedBaseHash && params.expectedBaseHash !== currentRev.content_hash) {
    throw Object.assign(new Error('Revision conflict while updating domain applicability'), { status: 409, code: 'REVISION_CONFLICT' });
  }

  const ast = validateEditAst(safeJson(currentRev.edit_ast_json, {}));
  const curStates = safeJson<DomainStatesMap>(currentRev.domain_states_json, buildDefaultDomainStates());
  const nextStates: DomainStatesMap = {
    ...curStates,
    [params.domain]: {
      domain: params.domain,
      state: params.state,
      skipReason: params.skipReason || (params.state === 'user_skipped' ? 'Skipped by user' : undefined),
    },
  };

  // Create immutable revision recording domain skip/restore decision
  const newRevId = uid('rrev');
  const nextNum = Number(currentRev.revision_number) + 1;
  const contentHash = sha256Canonical({ ast, domainStates: nextStates });
  const ts = now();

  const intel = computeRevisionIntelligence({
    revisionId: newRevId,
    editAst: ast,
    domainStates: nextStates,
    conflicts: safeJson(currentRev.conflicts_json, []),
    revisionCount: nextNum,
  });

  await tx.run(
    `INSERT INTO re_style_profile_revisions
     (id, style_profile_id, user_id, parent_revision_id, revision_number, edit_ast_json, evidence_ledger_json, recurrence_report_json, conflicts_json, limitations_json, spec_14_domains_json, domain_states_json, coverage_snapshot_json, capability_snapshot_json, diff_from_prev_json, expected_base_hash, content_hash, created_by_kind, prompt_text, change_summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual_edit', '', ?, ?)`,
    [
      newRevId,
      style.id,
      params.userId,
      currentRev.id,
      nextNum,
      JSON.stringify(ast),
      typeof currentRev.evidence_ledger_json === 'string' ? currentRev.evidence_ledger_json : JSON.stringify(currentRev.evidence_ledger_json),
      typeof currentRev.recurrence_report_json === 'string' ? currentRev.recurrence_report_json : JSON.stringify(currentRev.recurrence_report_json),
      typeof currentRev.conflicts_json === 'string' ? currentRev.conflicts_json : JSON.stringify(currentRev.conflicts_json),
      typeof currentRev.limitations_json === 'string' ? currentRev.limitations_json : JSON.stringify(currentRev.limitations_json),
      JSON.stringify(intel.spec14Domains),
      JSON.stringify(intel.domainStates),
      JSON.stringify(intel.coverage),
      JSON.stringify(intel.rendererReport),
      JSON.stringify([{ path: `domains.${params.domain}`, before: curStates[params.domain]?.state ?? 'detected', after: params.state, rationale: params.skipReason || 'Applicability updated' }]),
      currentRev.content_hash,
      contentHash,
      `Domain ${params.domain} set to ${params.state}`,
      ts,
    ],
  );

  await persistRevisionEvidenceRowsTx(tx, {
    userId: params.userId,
    styleProfileId: style.id,
    revisionId: newRevId,
    propertyRecords: intel.propertyRecords,
    rendererVersion: intel.rendererReport.rendererVersion,
  });

  await tx.run(
    `UPDATE re_style_profiles SET current_revision_id = ?, milestone_pct = ?, milestones_json = ?, updated_at = ? WHERE id = ?`,
    [newRevId, intel.milestones.overallPct, JSON.stringify(intel.milestones), ts, style.id],
  );

  return { newRevisionId: newRevId, domainStates: intel.domainStates, coverage: intel.coverage, milestones: intel.milestones };
}

export async function approveStyleRevisionTx(
  tx: TxClient,
  params: {
    userId: string;
    styleProfileId: string;
    expectedRevisionId?: string;
    expectedContentHash?: string;
    acknowledgedLimitations?: string[];
  },
) {
  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [params.styleProfileId, params.userId],
  );
  if (!style) throw Object.assign(new Error('Style profile not found'), { status: 404 });

  const rev = await tx.get<any>(
    `SELECT * FROM re_style_profile_revisions WHERE id = ? AND user_id = ?`,
    [style.current_revision_id, params.userId],
  );
  if (!rev) throw Object.assign(new Error('Current revision not found'), { status: 404 });

  if (params.expectedRevisionId && params.expectedRevisionId !== rev.id) {
    throw Object.assign(new Error('Stale revision ID during approval'), { status: 409, code: 'REVISION_CONFLICT' });
  }
  if (params.expectedContentHash && params.expectedContentHash !== rev.content_hash) {
    throw Object.assign(new Error('Stale revision content hash during approval'), { status: 409, code: 'REVISION_CONFLICT' });
  }

  const info = await getStyleProgressAndIntelligenceTx(tx, params.userId, params.styleProfileId);
  if (!info || !info.coverage.previewGate.canApproveForPreview) {
    throw Object.assign(
      new Error(info?.coverage.previewGate.blockedReasons[0] || 'Style does not satisfy minimum coverage prerequisites'),
      { status: 400, code: 'PREVIEW_GATE_BLOCKED' },
    );
  }

  await tx.run(
    `UPDATE re_style_approvals SET status = 'superseded' WHERE style_profile_id = ? AND user_id = ? AND status = 'approved'`,
    [style.id, params.userId],
  );

  const appId = uid('rapp');
  await tx.run(
    `INSERT INTO re_style_approvals (id, user_id, style_profile_id, revision_id, content_hash, coverage_score, acknowledged_limitations_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved')`,
    [
      appId,
      params.userId,
      style.id,
      rev.id,
      rev.content_hash,
      info.coverage.overallApplicableCoveragePct,
      JSON.stringify(params.acknowledgedLimitations || info.coverage.previewGate.warnings),
    ],
  );

  await tx.run(
    `UPDATE re_style_profiles SET approved_revision_id = ?, updated_at = ? WHERE id = ?`,
    [rev.id, now(), style.id],
  );

  await logAuditTx(tx, params.userId, null, 're.style_revision_approved', 're_style_profile', style.id, {
    approvalId: appId,
    revisionId: rev.id,
    contentHash: rev.content_hash,
    coveragePct: info.coverage.overallApplicableCoveragePct,
  });

  return tx.get(`SELECT * FROM re_style_approvals WHERE id = ?`, [appId]);
}

export async function assertTestLabRenderAuthorizedTx(
  tx: TxClient,
  params: { userId: string; styleProfileId: string; testType: TestLabTestType },
) {
  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [params.styleProfileId, params.userId],
  );
  if (!style) throw Object.assign(new Error('Style profile not found'), { status: 404 });

  const rev = await tx.get<any>(
    `SELECT * FROM re_style_profile_revisions WHERE id = ? AND user_id = ?`,
    [style.current_revision_id, params.userId],
  );
  if (!rev) throw Object.assign(new Error('Current revision not found'), { status: 404 });

  const approval = await tx.get<any>(
    `SELECT * FROM re_style_approvals WHERE style_profile_id = ? AND revision_id = ? AND content_hash = ? AND status = 'approved' AND user_id = ? LIMIT 1`,
    [style.id, rev.id, rev.content_hash, params.userId],
  );
  if (!approval) {
    throw Object.assign(
      new Error('Approve this exact style revision and review the coverage report before rendering Test Lab previews.'),
      { status: 403, code: 'REVISION_APPROVAL_REQUIRED' },
    );
  }

  const rendererReport = buildRendererCapabilityReport();
  const testCap = rendererReport.testLabCatalog.find((t) => t.testType === params.testType);
  if (!testCap || !testCap.supported) {
    throw Object.assign(
      new Error(testCap?.reason || `Test type "${params.testType}" is not supported by ${rendererReport.rendererVersion}`),
      { status: 400, code: 'TEST_UNSUPPORTED_BY_RENDERER' },
    );
  }

  return { style, rev, approval };
}

export async function saveStyleMetadataTx(
  tx: TxClient,
  params: {
    userId: string;
    styleProfileId: string;
    name: string;
    productionType: '2d' | '3d' | '2.5d';
    styleCategory: string;
    description?: string;
    preferredTargetMode?: 'create' | 'edit' | null;
    visibilityIntent?: 'private' | 'public_review';
  },
) {
  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [params.styleProfileId, params.userId],
  );
  if (!style) throw Object.assign(new Error('Style profile not found'), { status: 404 });

  const ts = now();
  const nextPreferredMode =
    params.preferredTargetMode !== undefined ? params.preferredTargetMode : (style.preferred_target_mode ?? null);
  const nextVisibilityIntent = params.visibilityIntent ?? style.visibility_intent ?? 'private';
  await tx.run(
    `UPDATE re_style_profiles
     SET name = ?,
         production_type = ?,
         style_category = ?,
         category = ?,
         description = COALESCE(?, description),
         preferred_target_mode = ?,
         visibility_intent = ?,
         updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [
      params.name.trim(),
      params.productionType,
      params.styleCategory.trim(),
      params.styleCategory.trim() || style.category,
      params.description ?? null,
      nextPreferredMode,
      nextVisibilityIntent,
      ts,
      style.id,
      params.userId,
    ],
  );

  await logAuditTx(tx, params.userId, null, 're.style_metadata_saved', 're_style_profile', style.id, {
    name: params.name.trim(),
    productionType: params.productionType,
    styleCategory: params.styleCategory.trim(),
    preferredTargetMode: nextPreferredMode,
    visibilityIntent: nextVisibilityIntent,
  });

  return tx.get(`SELECT * FROM re_style_profiles WHERE id = ?`, [style.id]);
}

export async function pinStyleRevisionOnProjectTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    styleProfileId: string;
    revisionId?: string;
    targetMode: 'create' | 'edit';
  },
) {
  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [params.styleProfileId, params.userId],
  );
  if (!style) throw Object.assign(new Error('Style profile not found'), { status: 404 });

  const targetRevId = params.revisionId || style.approved_revision_id || style.current_revision_id;
  const rev = await tx.get<any>(
    `SELECT * FROM re_style_profile_revisions WHERE id = ? AND style_profile_id = ? AND user_id = ?`,
    [targetRevId, style.id, params.userId],
  );
  if (!rev) throw Object.assign(new Error('Target revision not found'), { status: 404 });

  const proj = await tx.get<any>(
    `SELECT * FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [params.projectId, params.userId],
  );
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  await tx.run(
    `UPDATE projects
     SET pinned_style_profile_id = ?,
         pinned_style_revision_id = ?,
         pinned_style_hash = ?,
         pinned_style_mode = ?,
         pinned_style_at = NOW(),
         updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [style.id, rev.id, rev.content_hash, params.targetMode, now(), proj.id, params.userId],
  );

  await logAuditTx(tx, params.userId, null, 'project.style_revision_pinned', 'project', proj.id, {
    styleProfileId: style.id,
    revisionId: rev.id,
    contentHash: rev.content_hash,
    targetMode: params.targetMode,
  });

  return {
    projectId: proj.id,
    pinnedStyleProfileId: style.id,
    pinnedStyleRevisionId: rev.id,
    pinnedStyleHash: rev.content_hash,
    pinnedStyleMode: params.targetMode,
  };
}

export async function loadPinnedReStyleForProjectTx(
  tx: TxClient,
  userId: string,
  projectId: string | null | undefined,
): Promise<{
  projectId: string;
  pinnedMode: 'create' | 'edit' | null;
  style: any;
  revision: any;
  editAst: FramoraEditAst;
} | null> {
  if (!projectId) return null;
  const proj = await tx.get<any>(
    `SELECT id, pinned_style_profile_id, pinned_style_revision_id, pinned_style_hash, pinned_style_mode
     FROM projects
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [projectId, userId],
  );
  if (!proj?.pinned_style_profile_id) return null;

  const style = await tx.get<any>(
    `SELECT * FROM re_style_profiles WHERE id = ? AND user_id = ?`,
    [proj.pinned_style_profile_id, userId],
  );
  if (!style) return null;

  const targetRevId = proj.pinned_style_revision_id || style.approved_revision_id || style.current_revision_id;
  const rev = targetRevId
    ? await tx.get<any>(
        `SELECT * FROM re_style_profile_revisions WHERE id = ? AND style_profile_id = ? AND user_id = ?`,
        [targetRevId, style.id, userId],
      )
    : null;
  if (!rev) return null;

  const editAst = validateEditAst(safeJson(rev.edit_ast_json, {}));
  return {
    projectId: proj.id,
    pinnedMode: (proj.pinned_style_mode as 'create' | 'edit' | null) ?? null,
    style,
    revision: rev,
    editAst,
  };
}
