import { TAXONOMY_14_DOMAINS, formatEvidenceLocation, type FoundryDomainMetaItem, type StyleArtifactSourceMeta } from './taxonomyMeta';
import type { StyleFoundryController } from '../components/foundry/useStyleFoundryController';
import {
  GENERATIVE_ARTIFACT_SCHEMA_VERSION,
  type DomainIntelligencePayload,
  type ForensicReportPayload,
  type GenerativeArtifactEnvelope,
  type ProgressTrackerPayload,
  type StyleArtifactCardPayload,
  type StyleLibraryPayload,
} from './schema';

export interface StyleArtifactPayload {
  styleId: string | null;
  styleName: string;
  styleDescription?: string | null;
  visibility?: string;
  visibilityIntent?: string;
  preferredTargetMode?: 'create' | 'edit' | null;
  projectId?: string | null;
  productionType?: string | null;
  styleCategory?: string | null;
  revisionNumber?: number;
  contentHash?: string | null;
  sources?: StyleArtifactSourceMeta[];
  activeJob?: {
    id?: string;
    status?: string;
    progress_pct?: number;
    current_stage?: string;
    error_message?: string;
  } | null;
  latestPreview?: any | null;
  progress?: any;
  coverage?: any;
  rendererReport?: any;
  analyzerCapabilities?: any[];
  spec14Domains?: Record<string, Record<string, any>> | null;
  domainStates?: Record<string, { domain?: string; state: string; skipReason?: string }> | null;
  approval?: any | null;
}

function safeJson<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function resolveSupportLevel(
  meta: FoundryDomainMetaItem,
  rendererReport: any,
): 'supported' | 'partial' | 'unsupported_2d' | 'conditional' | 'not_available' {
  if (meta.id === 'character_system') return 'conditional';
  const raw = rendererReport?.supportedDomains?.includes(meta.id)
    ? 'supported'
    : rendererReport?.unsupportedDomains?.includes(meta.id)
      ? 'unsupported'
      : rendererReport?.partialDomains?.includes(meta.id)
        ? 'partial'
        : meta.hostSupport;

  if (raw === 'supported') return 'supported';
  if (raw === 'partial') return 'partial';
  if (raw === 'unsupported') return 'unsupported_2d';
  return 'not_available';
}

export interface LiveReSnapshotInput {
  styleId: string | null;
  setId?: string | null;
  conversationId?: string | null;
  styleName: string;
  styleDescription?: string | null;
  revisionNumber?: number | null;
  dimensionTag?: string | null;
  visibilityTag?: string | null;
  styleCategory?: string | null;
  preferredTargetMode?: 'create' | 'edit' | null;
  job?: any | null;
  progress?: any | null;
  coverage?: any | null;
  rendererReport?: any | null;
  capabilities?: any[] | null;
  spec14Domains?: Record<string, Record<string, any>> | null;
  domainStates?: Record<string, { state?: string; skipReason?: string }> | null;
  latestPreview?: any | null;
  approval?: any | null;
  sources?: any[];
  analysisArtifacts?: any[];
  currentRevision?: any | null;
  library?: {
    isAdmin: boolean;
    myStyles: any[];
    templates: any[];
    catalogStyles: any[];
    adminSubmissions: any[];
  } | null;
}

export function extractSnapshotFromController(
  controller: StyleFoundryController,
  conversationId?: string | null,
): LiveReSnapshotInput | null {
  const detail = controller.styleDetail;
  const progressData = controller.progressData;
  const job = controller.job;
  const caps = progressData?.analyzerCapabilities ?? controller.caps?.analyzers ?? [];

  if (!controller.selectedStyleId && !job && !controller.setDetail && (!controller.myStyles || controller.myStyles.length === 0)) {
    return null;
  }

  const visRaw = detail?.style?.visibility_intent ?? detail?.style?.visibility ?? null;
  const visibilityTag =
    visRaw === 'curated_public'
      ? 'Public Catalog'
      : visRaw === 'submitted_review' || visRaw === 'public_review'
        ? 'Public Review'
        : visRaw
          ? 'Private'
          : null;

  const ptRaw = detail?.style?.production_type ?? null;
  const dimensionTag = ptRaw ? String(ptRaw).toUpperCase() : null;

  return {
    styleId: controller.selectedStyleId ?? job?.style_profile_id ?? null,
    setId: controller.setDetail?.set?.id ?? job?.analysis_set_id ?? null,
    conversationId: conversationId ?? null,
    styleName:
      detail?.metadata?.display_name ||
      detail?.style?.name ||
      controller.setDetail?.set?.title ||
      'Style Extraction',
    styleDescription: detail?.style?.description ?? null,
    revisionNumber: detail?.currentRevision?.revision_number ?? null,
    dimensionTag,
    visibilityTag,
    styleCategory: detail?.style?.style_category ?? null,
    preferredTargetMode: detail?.style?.preferred_target_mode ?? null,
    job,
    progress: progressData?.progress ?? null,
    coverage: progressData?.coverage ?? null,
    rendererReport: progressData?.rendererReport ?? null,
    capabilities: caps,
    spec14Domains: progressData?.spec14Domains ?? detail?.currentRevision?.spec_14_domains_json ?? null,
    domainStates: progressData?.domainStates ?? detail?.currentRevision?.domain_states_json ?? null,
    latestPreview: progressData?.latestPreviewForRevision ?? detail?.latestPreview ?? null,
    approval: progressData?.approval ?? null,
    sources: (controller.setDetail?.sources || []).filter((s: any) => s.lifecycle_state !== 'removed'),
    analysisArtifacts: controller.setDetail?.artifacts || [],
    currentRevision: detail?.currentRevision ?? null,
    library: {
      isAdmin: controller.userRole === 'admin',
      myStyles: controller.myStyles || [],
      templates: controller.templates || [],
      catalogStyles: controller.catalog || [],
      adminSubmissions: controller.adminSubs || [],
    },
  };
}

export function extractSnapshotFromLegacyStyleArtifact(
  raw: StyleArtifactPayload,
  conversationId?: string | null,
): LiveReSnapshotInput {
  const visTag =
    raw.visibility === 'curated_public'
      ? 'Public Catalog'
      : raw.visibility === 'submitted_review' || raw.visibilityIntent === 'public_review'
        ? 'Public Review'
        : raw.visibility
          ? 'Private'
          : null;

  return {
    styleId: raw.styleId ?? null,
    conversationId: conversationId ?? null,
    styleName: raw.styleName || 'Video Style Extraction',
    styleDescription: raw.styleDescription ?? null,
    revisionNumber: raw.revisionNumber ?? null,
    dimensionTag: raw.productionType ? String(raw.productionType).toUpperCase() : null,
    visibilityTag: visTag,
    styleCategory: raw.styleCategory ?? null,
    preferredTargetMode: raw.preferredTargetMode ?? null,
    job: raw.activeJob ?? null,
    progress: raw.progress ?? null,
    coverage: raw.coverage ?? null,
    rendererReport: raw.rendererReport ?? null,
    capabilities: raw.analyzerCapabilities ?? null,
    spec14Domains: raw.spec14Domains ?? null,
    domainStates: raw.domainStates ?? null,
    latestPreview: raw.latestPreview ?? null,
    approval: raw.approval ?? null,
    sources: raw.sources ?? [],
  };
}

export function buildProgressTrackerArtifact(
  snap: LiveReSnapshotInput,
  revision = 1,
): GenerativeArtifactEnvelope<'progress_tracker', ProgressTrackerPayload> {
  const keyScope = snap.styleId || snap.setId || snap.conversationId || 'active';
  const jobRunning = Boolean(
    snap.job && !['completed', 'cancelled', 'failed'].includes(String(snap.job.status || '')),
  );
  const caps = Array.isArray(snap.capabilities) ? snap.capabilities : [];
  const overallPct =
    typeof snap.progress?.overallPct === 'number'
      ? snap.progress.overallPct
      : typeof snap.job?.progress_pct === 'number'
        ? Math.min(100, Math.max(0, Math.round(snap.job.progress_pct)))
        : null;

  const milestones = Array.isArray(snap.progress?.milestones)
    ? snap.progress.milestones.slice(0, 30).map((m: any) => ({
        key: String(m.key),
        label: String(m.label),
        pct: Number(m.pct ?? 0),
        status: (['completed', 'active', 'pending', 'skipped', 'invalidated'].includes(m.status)
          ? m.status
          : 'pending') as ProgressTrackerPayload['milestones'][number]['status'],
        ...(m.detail ? { detail: String(m.detail).slice(0, 240) } : {}),
      }))
    : [];

  return {
    schemaVersion: GENERATIVE_ARTIFACT_SCHEMA_VERSION,
    id: `gen-re-progress-${keyScope}`,
    type: 'progress_tracker',
    revision,
    status: jobRunning ? 'streaming' : 'ready',
    title: 'Style Creation Tasks, QA & Analyzer',
    defaultOpen: jobRunning,
    updatedAt: new Date().toISOString(),
    payload: {
      overallPct,
      completedCount:
        typeof snap.progress?.completedCount === 'number' ? snap.progress.completedCount : null,
      totalApplicableCount:
        typeof snap.progress?.totalApplicableCount === 'number'
          ? snap.progress.totalApplicableCount
          : null,
      milestones,
      capabilities: caps.slice(0, 50).map((c: any) => ({
        id: String(c.id),
        group: c.group ? String(c.group) : undefined,
        label: String(c.label),
        state: (['measured', 'inferred', 'unavailable', 'blocked'].includes(c.state)
          ? c.state
          : 'unavailable') as ProgressTrackerPayload['capabilities'][number]['state'],
        reason: c.reason ? String(c.reason).slice(0, 300) : undefined,
      })),
      activeJob: snap.job
        ? {
            id: String(snap.job.id || ''),
            status: String(snap.job.status || 'queued'),
            currentStage: snap.job.current_stage ? String(snap.job.current_stage) : null,
            progressPct: typeof snap.job.progress_pct === 'number' ? snap.job.progress_pct : null,
          }
        : null,
      styleId: snap.styleId,
      evidenceCoveragePct:
        typeof snap.coverage?.assessments?.evidenceCoverage?.pct === 'number'
          ? snap.coverage.assessments.evidenceCoverage.pct
          : null,
      rendererSupportedPct:
        typeof snap.coverage?.assessments?.rendererCompatibility?.supportedPct === 'number'
          ? snap.coverage.assessments.rendererCompatibility.supportedPct
          : null,
      previewQaPassed:
        typeof snap.coverage?.assessments?.previewQa?.passed === 'boolean'
          ? snap.coverage.assessments.previewQa.passed
          : snap.latestPreview
            ? Boolean(snap.latestPreview.qa_passed)
            : null,
      approvalApproved:
        typeof snap.coverage?.assessments?.userApproval?.approved === 'boolean'
          ? snap.coverage.assessments.userApproval.approved
          : snap.styleId
            ? Boolean(snap.approval)
            : null,
      actions: [
        {
          actionId: 'open_style_artifact',
          label: 'Style Artifact',
          params: { styleId: snap.styleId },
          variant: 'secondary',
        },
        ...(snap.styleId
          ? [
              {
                actionId: 'refresh_progress' as const,
                label: 'Refresh Progress',
                params: { styleId: snap.styleId },
                variant: 'subtle' as const,
              },
            ]
          : []),
      ],
    },
  };
}

export function computeRealDomainStats(snap: LiveReSnapshotInput) {
  const spec14 = safeJson<Record<string, Record<string, any>>>(snap.spec14Domains, {});
  const states = safeJson<Record<string, { state?: string; skipReason?: string }>>(snap.domainStates, {});
  const hasAnySpecData = Object.keys(spec14).length > 0;

  let extracted = 0;
  let total = 0;
  let extractableHost = 0;
  let needed = 0;

  for (const meta of TAXONOMY_14_DOMAINS) {
    total += meta.targetCount;
    const domState = states[meta.id]?.state || 'detected';
    const isSkipped = domState === 'user_skipped' || domState === 'not_applicable';
    const sup = resolveSupportLevel(meta, snap.rendererReport);
    if (!isSkipped && sup !== 'unsupported_2d') {
      extractableHost += meta.targetCount;
    }
    if (hasAnySpecData) {
      const list = Object.values(spec14[meta.id] || {}) as any[];
      const got = list.filter((p) => p && p.classification !== 'missing').length;
      extracted += got;
      if (!isSkipped && sup !== 'unsupported_2d') {
        needed += Math.max(0, meta.targetCount - got);
      }
    }
  }

  return {
    hasAnySpecData,
    extractedCount: hasAnySpecData ? extracted : null,
    totalCount: hasAnySpecData ? total : null,
    extractableOnHostCount: snap.rendererReport || hasAnySpecData ? extractableHost : null,
    extractableTotalCount: snap.rendererReport || hasAnySpecData ? total : null,
    neededCount: hasAnySpecData ? needed : null,
  };
}

export function buildStyleArtifactCard(
  snap: LiveReSnapshotInput,
  revision = 1,
): GenerativeArtifactEnvelope<'style_artifact', StyleArtifactCardPayload> {
  const keyScope = snap.styleId || snap.setId || snap.conversationId || 'active';
  const stats = computeRealDomainStats(snap);
  const jobRunning = Boolean(
    snap.job && !['completed', 'cancelled', 'failed'].includes(String(snap.job.status || '')),
  );
  const latestPreview = snap.latestPreview;

  return {
    schemaVersion: GENERATIVE_ARTIFACT_SCHEMA_VERSION,
    id: `gen-re-style-${keyScope}`,
    type: 'style_artifact',
    revision,
    status: jobRunning ? 'streaming' : stats.neededCount && stats.neededCount > 0 ? 'needs_input' : 'ready',
    title: snap.styleName || 'Video Style Extraction',
    defaultOpen: false,
    updatedAt: new Date().toISOString(),
    payload: {
      styleId: snap.styleId,
      styleName: snap.styleName || 'Video Style Extraction',
      description: snap.styleDescription ?? null,
      revisionLabel: snap.revisionNumber ? `Rev v${snap.revisionNumber}` : null,
      dimensionTag: snap.dimensionTag ?? null,
      visibilityTag: snap.visibilityTag ?? null,
      styleCategory: snap.styleCategory ?? null,
      preferredTargetMode: snap.preferredTargetMode ?? null,
      extractedCount: stats.extractedCount,
      totalCount: stats.totalCount,
      neededCount: stats.neededCount,
      evidenceCoveragePct:
        typeof snap.coverage?.overallApplicableCoveragePct === 'number'
          ? snap.coverage.overallApplicableCoveragePct
          : null,
      rendererSupportedPct:
        typeof snap.coverage?.assessments?.rendererCompatibility?.supportedPct === 'number'
          ? snap.coverage.assessments.rendererCompatibility.supportedPct
          : null,
      previewQaPassed: latestPreview ? Boolean(latestPreview.qa_passed) : null,
      approvalApproved: snap.styleId ? Boolean(snap.approval) : null,
      latestPreview: latestPreview
        ? {
            id: String(latestPreview.id),
            aspectRatio: (['9:16', '16:9', '1:1', '4:5'].includes(latestPreview.aspect_ratio)
              ? latestPreview.aspect_ratio
              : '9:16') as '9:16' | '16:9' | '1:1' | '4:5',
            durationSec:
              typeof latestPreview.measured_duration_sec === 'number'
                ? latestPreview.measured_duration_sec
                : typeof latestPreview.target_duration_sec === 'number'
                  ? latestPreview.target_duration_sec
                  : null,
            width: typeof latestPreview.width === 'number' ? latestPreview.width : null,
            height: typeof latestPreview.height === 'number' ? latestPreview.height : null,
            qaPassed: Boolean(latestPreview.qa_passed),
            testType: latestPreview.test_type ? String(latestPreview.test_type) : null,
            qaChecks: Array.isArray(safeJson(latestPreview.qa_checks_json, []))
              ? safeJson<any[]>(latestPreview.qa_checks_json, []).slice(0, 12).map((c) => ({
                  check: String(c.check || 'check'),
                  passed: Boolean(c.passed),
                  detail: String(c.detail || ''),
                }))
              : undefined,
          }
        : null,
      linkedDomainsArtifactId: `gen-re-domains-${keyScope}`,
    },
  };
}

export function buildDomainIntelligenceArtifact(
  snap: LiveReSnapshotInput,
  revision = 1,
  defaultOpen = true,
): GenerativeArtifactEnvelope<'domain_intelligence', DomainIntelligencePayload> {
  const keyScope = snap.styleId || snap.setId || snap.conversationId || 'active';
  const spec14 = safeJson<Record<string, Record<string, any>>>(snap.spec14Domains, {});
  const states = safeJson<Record<string, { state?: string; skipReason?: string }>>(snap.domainStates, {});
  const coverageGaps: any[] = Array.isArray(snap.coverage?.gaps) ? snap.coverage.gaps : [];
  const stats = computeRealDomainStats(snap);
  const jobRunning = Boolean(
    snap.job && !['completed', 'cancelled', 'failed'].includes(String(snap.job.status || '')),
  );

  const domains: DomainIntelligencePayload['domains'] = TAXONOMY_14_DOMAINS.map((meta) => {
    const domState = states[meta.id]?.state || (jobRunning ? 'analyzing' : 'detected');
    const isSkipped = domState === 'user_skipped' || domState === 'not_applicable';
    const supportLevel = resolveSupportLevel(meta, snap.rendererReport);
    const propsRaw = Object.values(spec14[meta.id] || {}) as any[];
    const hasProps = propsRaw.length > 0;
    const extracted = hasProps ? propsRaw.filter((p) => p.classification !== 'missing').length : null;
    const inferred = hasProps ? propsRaw.filter((p) => p.classification === 'inferred').length : null;
    const missing = isSkipped
      ? 0
      : hasProps
        ? propsRaw.filter((p) => p.classification === 'missing').length
        : supportLevel === 'unsupported_2d'
          ? 0
          : meta.targetCount;
    const gap = coverageGaps.find((g) => g.domain === meta.id);

    return {
      id: meta.id,
      name: meta.label,
      description: meta.description,
      extractedCount: extracted,
      totalCount: hasProps ? meta.targetCount : meta.targetCount,
      neededCount: missing,
      inferredCount: inferred,
      detectedState: domState,
      supportLevel,
      isSkipped,
      dataNeededMessage:
        !isSkipped && missing > 0
          ? String(gap?.recommendedInput || meta.needsInputHint).slice(0, 300)
          : null,
      ctaAction:
        !isSkipped && missing > 0
          ? {
              actionId: 'attach_reference_media',
              label: 'Attach reference clips',
              params: { domain: meta.id },
              variant: 'secondary',
            }
          : undefined,
      properties: propsRaw.slice(0, 40).map((p) => {
        const cls = (['measured', 'observed', 'inferred', 'user_defined', 'missing'].includes(p.classification)
          ? p.classification
          : 'not_available') as DomainIntelligencePayload['domains'][number]['properties'] extends Array<infer T>
          ? T extends { classification: infer C }
            ? C
            : never
          : never;

        return {
          key: String(p.key || meta.id),
          label: String(p.label || p.key || 'Property'),
          classification: cls,
          valueText:
            p.value === null || p.value === undefined
              ? '—'
              : typeof p.value === 'object'
                ? JSON.stringify(p.value).slice(0, 280)
                : `${p.value}${p.unit ? ` ${p.unit}` : ''}`.slice(0, 280),
          evidenceLocation: formatEvidenceLocation(p, snap.sources || []).slice(0, 240),
          rendererSupport: String(p.rendererSupport || 'unverified').slice(0, 60),
          confidenceText:
            p.confidence !== null && p.confidence !== undefined
              ? `${Math.round(Number(p.confidence) * 100)}%`
              : 'not available',
          uncertainty: p.uncertainty ? String(p.uncertainty).slice(0, 240) : undefined,
        };
      }),
    };
  });

  const needsInput = !isAllZeroNeeded(domains);

  return {
    schemaVersion: GENERATIVE_ARTIFACT_SCHEMA_VERSION,
    id: `gen-re-domains-${keyScope}`,
    type: 'domain_intelligence',
    revision,
    status: jobRunning ? 'streaming' : needsInput ? 'needs_input' : 'ready',
    title: '14-Domain Style Intelligence',
    defaultOpen: defaultOpen || needsInput,
    updatedAt: new Date().toISOString(),
    payload: {
      styleId: snap.styleId,
      styleName: snap.styleName,
      extractedCount: stats.extractedCount,
      extractableOnHostCount: stats.extractableOnHostCount,
      extractableTotalCount: stats.extractableTotalCount,
      dataNeededCount: stats.neededCount,
      activeStage: jobRunning && snap.job?.current_stage ? String(snap.job.current_stage) : null,
      activeProgressPct:
        jobRunning && typeof snap.job?.progress_pct === 'number' ? snap.job.progress_pct : null,
      domains,
    },
  };
}

function isAllZeroNeeded(domains: DomainIntelligencePayload['domains']): boolean {
  return domains.every((d) => Boolean(d.isSkipped) || (d.neededCount ?? 0) === 0);
}

export function buildForensicReportArtifact(
  snap: LiveReSnapshotInput,
  revision = 1,
  defaultOpen = false,
): GenerativeArtifactEnvelope<'forensic_report', ForensicReportPayload> {
  const keyScope = snap.styleId || snap.setId || snap.conversationId || 'active';
  const artRows = Array.isArray(snap.analysisArtifacts) ? snap.analysisArtifacts : [];
  const rev = snap.currentRevision;
  const parsedAst = safeJson<Record<string, any> | null>(rev?.edit_ast_json, null);
  const conflicts = safeJson<any[]>(rev?.conflicts_json, []);
  const recurrenceObj = safeJson<Record<string, any>>(rev?.recurrence_report_json, {});
  const limitations = safeJson<string[]>(rev?.limitations_json, []);
  const jobRunning = Boolean(
    snap.job && !['completed', 'cancelled', 'failed'].includes(String(snap.job.status || '')),
  );

  return {
    schemaVersion: GENERATIVE_ARTIFACT_SCHEMA_VERSION,
    id: `gen-re-forensic-${keyScope}`,
    type: 'forensic_report',
    revision,
    status: jobRunning ? 'streaming' : 'ready',
    title: `Forensic Media Report · ${snap.styleName || 'Reference Set'}`,
    defaultOpen,
    updatedAt: new Date().toISOString(),
    payload: {
      styleId: snap.styleId ?? null,
      setId: snap.setId ?? null,
      styleName: String(snap.styleName || 'Reference Set').slice(0, 160),
      sources: (snap.sources || []).slice(0, 12).map((s: any) => {
        const report = safeJson<Record<string, any>>(s.per_video_analysis_json, {});
        const contactArt = artRows.find((a) => a.source_id === s.id && a.artifact_kind === 'contact_sheet');
        const motionArt = artRows.find((a) => a.source_id === s.id && a.artifact_kind === 'motion_strip');
        return {
          sourceId: String(s.id),
          filename: String(s.user_label || s.filename || s.original_name || s.id).slice(0, 180),
          role: String(s.source_role || 'overall').slice(0, 40),
          durationSec: typeof s.duration_sec === 'number' ? s.duration_sec : typeof report?.probe?.durationSec === 'number' ? report.probe.durationSec : null,
          width: typeof report?.probe?.width === 'number' ? report.probe.width : null,
          height: typeof report?.probe?.height === 'number' ? report.probe.height : null,
          contactSheetUrl: contactArt ? `/api/reverse-engineering/artifacts/${encodeURIComponent(String(contactArt.id))}/download` : null,
          motionStripUrl: motionArt ? `/api/reverse-engineering/artifacts/${encodeURIComponent(String(motionArt.id))}/download` : null,
          cutsCount: typeof report?.pacing?.cutCount === 'number' ? report.pacing.cutCount : null,
          avgShotSec: typeof report?.pacing?.avgShotSec === 'number' ? report.pacing.avgShotSec : null,
          bpmEstimate: typeof report?.audio?.rhythm?.bpmEstimate === 'number' ? report.audio.rhythm.bpmEstimate : null,
          beatAlignedCutRatio: typeof report?.audio?.beatAlignedCutRatio === 'number' ? report.audio.beatAlignedCutRatio : null,
          speakingWpm: report?.speechAsr?.available && typeof report.speechAsr.speakingWpm === 'number' ? report.speechAsr.speakingWpm : null,
          monochromeDetected: Boolean(report?.visual?.monochromeDetected),
          freezeFramesCount: typeof report?.timefx?.freezeFramesCount === 'number' ? report.timefx.freezeFramesCount : null,
          warnings: safeJson<string[]>(s.stream_warnings_json, []).slice(0, 8).map((w) => String(w).slice(0, 240)),
        };
      }),
      conflicts: (Array.isArray(conflicts) ? conflicts : []).slice(0, 16).map((c) => ({
        dimension: String(c.dimension || 'general').slice(0, 80),
        severity: c.severity === 'warning' ? 'warning' : 'info',
        message: String(c.message || '').slice(0, 320),
        resolution: String(c.resolution || '').slice(0, 320),
      })),
      recurringTraits: Array.isArray(recurrenceObj?.recurringTraits)
        ? recurrenceObj.recurringTraits.slice(0, 16).map((t: any) => String(t).slice(0, 240))
        : [],
      limitations: (Array.isArray(limitations) ? limitations : []).slice(0, 16).map((l) => String(l).slice(0, 300)),
      editAstSummary: parsedAst?.pacing
        ? {
            tempo: String(parsedAst.pacing.tempo || 'balanced_modern').slice(0, 40),
            cutsPerMin: Number(parsedAst.pacing.cutsPerMin ?? 0),
            avgShotSec: Number(parsedAst.pacing.avgShotSec ?? 2),
            hookMaxSec: Number(parsedAst.pacing.hookMaxSec ?? 2),
            transitionPrimary: String(parsedAst.transitions?.primary || 'hard_cut').slice(0, 40),
            targetLufs: Number(parsedAst.audio?.targetLufs ?? -14),
            captionPosition: String(parsedAst.captions?.position || 'lower_third').slice(0, 40),
            paletteHexes: Array.isArray(parsedAst.color?.palette)
              ? parsedAst.color.palette.slice(0, 8).map((p: any) => String(p.hex || '')).filter(Boolean)
              : [],
          }
        : null,
    },
  };
}

export function buildStyleLibraryArtifact(
  snap: LiveReSnapshotInput,
  revision = 1,
  defaultOpen = true,
): GenerativeArtifactEnvelope<'style_library', StyleLibraryPayload> {
  const ld = snap.library || { isAdmin: false, myStyles: [], templates: [], catalogStyles: [], adminSubmissions: [] };
  return {
    schemaVersion: GENERATIVE_ARTIFACT_SCHEMA_VERSION,
    id: `gen-re-library-${snap.conversationId || 'active'}`,
    type: 'style_library',
    revision,
    status: 'ready',
    title: ld.isAdmin ? 'Style Library, Templates & Curator Queue' : 'My Styles, Templates & Curated Catalog',
    defaultOpen,
    updatedAt: new Date().toISOString(),
    payload: {
      activeStyleId: snap.styleId ?? null,
      isAdmin: Boolean(ld.isAdmin),
      myStyles: (ld.myStyles || []).slice(0, 24).map((s: any) => ({
        id: String(s.id),
        name: String(s.name || 'Untitled Style').slice(0, 160),
        description: s.description ? String(s.description).slice(0, 400) : null,
        status: String(s.status || 'draft').slice(0, 40),
        visibility: String(s.visibility || 'private').slice(0, 40),
        milestonePct: typeof s.milestone_pct === 'number' ? s.milestone_pct : null,
        category: s.style_category || s.category ? String(s.style_category || s.category).slice(0, 80) : null,
        preferredTargetMode: s.preferred_target_mode === 'create' || s.preferred_target_mode === 'edit' ? s.preferred_target_mode : null,
      })),
      templates: (ld.templates || []).slice(0, 24).map((t: any) => ({
        id: String(t.id),
        name: String(t.name || 'Template').slice(0, 160),
        category: String(t.category || 'General').slice(0, 80),
        aspectRatio: String(t.default_aspect_ratio || '9:16').slice(0, 16),
        sourceStyleName: t.source_style_name ? String(t.source_style_name).slice(0, 160) : null,
        shotCount: typeof t.shot_count === 'number' ? t.shot_count : Array.isArray(t.slots_json) ? t.slots_json.length : 4,
      })),
      catalogStyles: (ld.catalogStyles || []).slice(0, 24).map((c: any) => ({
        id: String(c.id),
        name: String(c.name || 'Curated Style').slice(0, 160),
        category: c.category ? String(c.category).slice(0, 80) : null,
        description: String(c.description || '').slice(0, 400),
        aspectRatios: Array.isArray(c.aspectRatios) ? c.aspectRatios.slice(0, 6).map(String) : ['9:16'],
        videoUrl: c.previewVideo?.videoUrl ? String(c.previewVideo.videoUrl).slice(0, 400) : null,
        posterUrl: c.previewVideo?.posterUrl ? String(c.previewVideo.posterUrl).slice(0, 400) : null,
      })),
      adminSubmissions: ld.isAdmin
        ? (ld.adminSubmissions || []).slice(0, 24).map((sub: any) => ({
            id: String(sub.id),
            title: String(sub.title || 'Submission').slice(0, 160),
            description: sub.description ? String(sub.description).slice(0, 400) : null,
            category: String(sub.category || 'Reverse Engineered').slice(0, 80),
            status: String(sub.status || 'pending_review').slice(0, 40),
            authorEmail: sub.author_email ? String(sub.author_email).slice(0, 180) : null,
            previewUrl: sub.preview_id ? `/api/reverse-engineering/previews/${encodeURIComponent(String(sub.preview_id))}/media/video` : null,
          }))
        : [],
    },
  };
}
