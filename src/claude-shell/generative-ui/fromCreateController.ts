import type { CreateWorkspaceController } from '../components/workspace/useCreateWorkspace';
import type { AspectRatio } from '../types';
import type {
  CreateAssetLibraryPayload,
  CreateBrandIntelligencePayload,
  CreateCampaignBriefPayload,
  CreateExportHubPayload,
  CreateProgressTrackerPayload,
  CreateRenderMonitorPayload,
  CreateResearchHubPayload,
  CreateScriptStudioPayload,
  CreateStoryboardStudioPayload,
  CreateTimelineEditorPayload,
  CreateVideoPreviewPayload,
  CreateVisualProfilePayload,
  CreateVoiceoverStudioPayload,
  CreateWritingStylePayload,
  GenerativeArtifactEnvelope,
} from './schema';

export function buildCreateProgressTrackerFromController(params: {
  projectId: string | null | undefined;
  projectTitle?: string | null;
  aspectRatio?: AspectRatio;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_progress_tracker', CreateProgressTrackerPayload> {
  const pid = params.projectId || null;
  const ctx = params.createController.contextData;
  const activeBrandRow = params.createController.brandProfiles?.[0] ?? ctx?.brandProfile ?? null;
  const campaignsCount = Math.max(
    params.createController.campaigns?.length ?? 0,
    Number(ctx?.campaignsCount ?? 0),
  );
  const ideasCount = Math.max(
    params.createController.researchData?.ideas?.length ?? 0,
    Number(ctx?.ideasCount ?? 0),
  );
  const activeScript = params.createController.activeScript ?? ctx?.latestScript ?? null;
  const activeScriptRev = params.createController.activeScriptRev ?? ctx?.latestScriptRevision ?? null;
  const latestVoiceover =
    params.createController.voiceData?.sessions?.[0] ?? ctx?.latestVoiceover ?? null;
  const activeStoryboard = params.createController.activeStoryboard ?? ctx?.storyboard ?? null;
  const activeStoryboardRev = params.createController.activeStoryboardRev ?? null;
  const latestApproval = params.createController.videoState?.approval ?? ctx?.latestApproval ?? null;
  const latestRenderJob =
    params.createController.renderJobs?.[0] ?? ctx?.latestRenderJob ?? null;
  const exportsCount = Math.max(
    params.createController.exportsData?.exports?.length ?? 0,
    Number(ctx?.exportsCount ?? 0),
  );

  const hasBrand = Boolean(activeBrandRow);
  const hasIdeaOrCampaign = ideasCount > 0 || campaignsCount > 0;
  const hasScript = Boolean(activeScript);
  const scriptApproved = Boolean(activeScriptRev?.is_approved);
  const hasVoiceover = Boolean(latestVoiceover && latestVoiceover.status !== 'failed');
  const hasStoryboard = Boolean(activeStoryboard);
  const planApproved = Boolean(
    latestApproval?.approval_status === 'approved' ||
      params.createController.videoState?.revision?.id === latestApproval?.plan_revision_id &&
        Boolean(latestApproval?.plan_hash),
  );
  const renderDone = Boolean(latestRenderJob?.status === 'completed');
  const hasExports = exportsCount > 0;

  const doneSteps =
    (hasBrand ? 1 : 0) +
    (hasIdeaOrCampaign ? 1 : 0) +
    (hasScript ? 1 : 0) +
    (scriptApproved ? 1 : 0) +
    (hasVoiceover ? 1 : 0) +
    (hasStoryboard ? 1 : 0) +
    (planApproved ? 1 : 0) +
    (renderDone ? 1 : 0) +
    (hasExports ? 1 : 0);
  const overallPct = Math.min(100, Math.round((doneSteps / 9) * 100));

  const titleName = String(
    params.projectTitle || ctx?.project?.name || 'Create Project',
  ).slice(0, 120);
  const ratio: '9:16' | '16:9' | '1:1' | '4:5' =
    params.aspectRatio === '16:9' ||
    params.aspectRatio === '1:1' ||
    params.aspectRatio === '4:5'
      ? params.aspectRatio
      : '9:16';

  let storyboardScenesCount = Number(activeStoryboard?.scenes_count ?? 0);
  if (!storyboardScenesCount && Array.isArray(params.createController.storyboardHierarchy?.sequences)) {
    storyboardScenesCount = params.createController.storyboardHierarchy.sequences.reduce(
      (sum: number, seq: any) => sum + (Array.isArray(seq?.scenes) ? seq.scenes.length : 0),
      0,
    );
  }

  const steps: CreateProgressTrackerPayload['steps'] = [
    {
      id: 'brand_research',
      label: 'Brand & Niche Research',
      status: hasBrand || hasIdeaOrCampaign ? 'completed' : 'active',
      detail: `${ideasCount} ideas · ${campaignsCount} campaigns`,
      action: {
        actionId: 'create_run_research',
        label: hasIdeaOrCampaign ? 'Research More' : 'Run Research',
        params: { projectId: pid },
        variant: hasIdeaOrCampaign ? 'subtle' : 'secondary',
      },
    },
    {
      id: 'script',
      label: 'Script & Revision QA',
      status: scriptApproved ? 'completed' : hasScript ? 'active' : 'pending',
      detail: activeScript
        ? `${activeScript.actual_count ?? 0}/${activeScript.target_count ?? 0}w${scriptApproved ? ' · approved' : ' · draft'}`
        : 'Awaiting script draft',
      action:
        activeScript && !scriptApproved && pid
          ? {
              actionId: 'create_approve_script',
              label: 'Approve Script',
              params: {
                projectId: pid,
                scriptId: String(activeScript.id),
                revisionId: activeScriptRev?.id ? String(activeScriptRev.id) : null,
              },
              variant: 'primary',
            }
          : pid
            ? {
                actionId: 'create_generate_script',
                label: hasScript ? 'Regenerate Script' : 'Generate Script',
                params: { projectId: pid },
                variant: hasScript ? 'subtle' : 'primary',
              }
            : undefined,
    },
    {
      id: 'voiceover',
      label: 'Voiceover & Alignment',
      status: hasVoiceover ? 'completed' : scriptApproved ? 'active' : 'blocked',
      detail: latestVoiceover
        ? `Status ${latestVoiceover.status}`
        : scriptApproved
          ? 'Ready to synthesize speech'
          : 'Requires approved script revision hash',
      action:
        pid && scriptApproved
          ? {
              actionId: 'create_generate_voiceover',
              label: 'Synthesize Voice',
              params: {
                projectId: pid,
                scriptId: activeScript?.id ? String(activeScript.id) : null,
                scriptRevisionId: activeScriptRev?.id ? String(activeScriptRev.id) : null,
              },
              variant: hasVoiceover ? 'subtle' : 'secondary',
            }
          : undefined,
    },
    {
      id: 'storyboard',
      label: 'Storyboard & Production Plan',
      status: planApproved ? 'completed' : hasStoryboard ? 'active' : hasScript ? 'pending' : 'blocked',
      detail: planApproved
        ? `Approved hash ${String(latestApproval?.plan_hash || '').slice(0, 8)}`
        : hasStoryboard
          ? `Draft status ${activeStoryboard?.status || 'draft'}`
          : 'Awaiting storyboard build',
      action:
        pid && !planApproved
          ? hasStoryboard
            ? {
                actionId: 'create_compile_graph',
                label: 'Compile & Approve Plan',
                params: { projectId: pid },
                variant: 'primary',
              }
            : {
                actionId: 'create_generate_storyboard',
                label: 'Generate Storyboard',
                params: { projectId: pid },
                variant: hasScript ? 'secondary' : 'subtle',
              }
          : undefined,
    },
    {
      id: 'render_export',
      label: 'Cloud Render & Exports',
      status: renderDone ? 'completed' : planApproved ? 'active' : 'blocked',
      detail: latestRenderJob
        ? `${latestRenderJob.status} (${latestRenderJob.progress ?? 0}%)`
        : planApproved
          ? 'Ready for deterministic render preflight'
          : 'Locked until plan hash approved',
      action:
        pid && planApproved
          ? {
              actionId: renderDone ? 'create_export_platform' : 'create_submit_render',
              label: renderDone ? 'Export Social Cuts' : 'Submit Render',
              params: { projectId: pid, platform: 'youtube_shorts' },
              variant: 'primary',
            }
          : undefined,
    },
  ];

  const trackerActions: CreateProgressTrackerPayload['actions'] = [];
  if (pid) {
    trackerActions.push({
      actionId: 'create_run_preflight',
      label: 'Run Render Preflight',
      params: { projectId: pid },
      variant: 'subtle',
    });
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-progress-${pid || 'workspace'}`,
    type: 'create_progress_tracker',
    revision: Math.max(1, params.revision ?? doneSteps + 1),
    status: 'ready',
    title: `Create Pipeline · ${titleName}`.slice(0, 160),
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      projectTitle: titleName.slice(0, 160),
      aspectRatio: ratio,
      currentStage: String(ctx?.currentStage || 'idea_research').slice(0, 80),
      overallPct,
      activeBrand: activeBrandRow
        ? {
            id: String(activeBrandRow.id),
            name: String(activeBrandRow.name || 'Primary Brand').slice(0, 160),
            niche: activeBrandRow.niche ? String(activeBrandRow.niche).slice(0, 160) : null,
            status: String(activeBrandRow.status || 'draft').slice(0, 40),
          }
        : null,
      campaignsCount,
      ideasCount,
      activeScript: activeScript
        ? {
            id: String(activeScript.id),
            title: String(activeScript.title || 'Draft Script').slice(0, 200),
            actualWords: Math.max(0, Number(activeScript.actual_count ?? 0)),
            targetWords: Math.max(0, Number(activeScript.target_count ?? 0)),
            revisionId: activeScriptRev?.id ? String(activeScriptRev.id) : null,
            revisionNumber: activeScriptRev?.revision_number
              ? Math.max(1, Number(activeScriptRev.revision_number))
              : undefined,
            qaStatus: activeScriptRev?.qa_status
              ? String(activeScriptRev.qa_status).slice(0, 40)
              : undefined,
            approved: scriptApproved,
          }
        : null,
      activeVoiceover: latestVoiceover
        ? {
            id: String(latestVoiceover.id),
            status: String(latestVoiceover.status || 'draft').slice(0, 40),
            durationSec:
              latestVoiceover.duration_sec != null
                ? Math.max(0, Number(latestVoiceover.duration_sec))
                : null,
            voiceId: latestVoiceover.voice_id ? String(latestVoiceover.voice_id).slice(0, 120) : null,
          }
        : null,
      activeStoryboard: activeStoryboard
        ? {
            id: String(activeStoryboard.id),
            status: String(activeStoryboard.status || 'draft').slice(0, 40),
            scenesCount: Math.max(0, storyboardScenesCount),
            revisionNumber: activeStoryboardRev?.revision_number
              ? Math.max(1, Number(activeStoryboardRev.revision_number))
              : undefined,
          }
        : null,
      productionPlan: latestApproval
        ? {
            planId: latestApproval.plan_id ? String(latestApproval.plan_id) : null,
            revisionId: latestApproval.plan_revision_id ? String(latestApproval.plan_revision_id) : null,
            approved: planApproved,
            planHash: latestApproval.plan_hash ? String(latestApproval.plan_hash).slice(0, 128) : null,
          }
        : null,
      latestRender: latestRenderJob
        ? {
            jobId: String(latestRenderJob.id),
            status: String(latestRenderJob.status || 'queued').slice(0, 40),
            progress: Math.max(0, Math.min(100, Number(latestRenderJob.progress ?? 0))),
            stage: latestRenderJob.stage ? String(latestRenderJob.stage).slice(0, 120) : null,
            outputAssetId: latestRenderJob.output_asset_id
              ? String(latestRenderJob.output_asset_id).slice(0, 120)
              : null,
          }
        : null,
      exportsCount,
      steps,
      actions: trackerActions.length > 0 ? trackerActions : undefined,
    },
  };
}

function parseJsonSection(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

function computeClientBrandDiff(baseRev: any, targetRev: any) {
  if (!baseRev || !targetRev) return [];
  const pairs = [
    ['identity', 'identity_json'],
    ['audience', 'audience_json'],
    ['writingIdentity', 'writing_identity_json'],
    ['visualIdentity', 'visual_identity_json'],
    ['contentStrategy', 'content_strategy_json'],
    ['businessInfo', 'business_info_json'],
  ] as const;
  const diffs: CreateBrandIntelligencePayload['diffEntries'] = [];
  for (const [label, col] of pairs) {
    const a = parseJsonSection(baseRev[col]);
    const b = parseJsonSection(targetRev[col]);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const sa = a[k] === undefined || a[k] === null ? null : typeof a[k] === 'string' ? (a[k] as string) : JSON.stringify(a[k]);
      const sb = b[k] === undefined || b[k] === null ? null : typeof b[k] === 'string' ? (b[k] as string) : JSON.stringify(b[k]);
      if (sa === sb) continue;
      diffs.push({
        field: `${label}.${k}`.slice(0, 120),
        before: sa ? sa.slice(0, 260) : null,
        after: sb ? sb.slice(0, 260) : null,
        kind: sa === null ? 'added' : sb === null ? 'removed' : 'changed',
      });
    }
  }
  return diffs.slice(0, 25);
}

export function buildCreateBrandIntelligenceFromController(params: {
  projectId: string | null | undefined;
  projectTitle?: string | null;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_brand_intelligence', CreateBrandIntelligencePayload> {
  const pid = params.projectId || null;
  const detail = params.createController.selectedBrandDetail;
  const bp = detail?.profile ?? params.createController.brandProfiles?.[0] ?? null;
  const revs = Array.isArray(detail?.revisions) ? detail.revisions : [];
  const curRev = revs[0] ?? null;
  const rawEvidence = curRev ? (Array.isArray(curRev.evidence_json) ? curRev.evidence_json : (() => { try { return JSON.parse(curRev.evidence_json || '[]'); } catch { return []; } })()) : [];

  const evidence: CreateBrandIntelligencePayload['evidence'] = (Array.isArray(rawEvidence) ? rawEvidence : [])
    .slice(0, 40)
    .map((ev: any) => ({
      field: String(ev?.field || 'identity.brandName').slice(0, 120),
      valueText: (typeof ev?.value === 'string' ? ev.value : JSON.stringify(ev?.value ?? '')).slice(0, 320),
      sourceRef: String(ev?.sourceRef || '').slice(0, 160),
      sourceLocation: String(ev?.sourceLocation || 'Brand profile').slice(0, 240),
      extractedAt: String(ev?.extractedAt || new Date().toISOString()).slice(0, 64),
      evidenceStatus: String(ev?.evidenceStatus || 'suggested').slice(0, 40),
      verifiedByUser: Boolean(ev?.verifiedByUser),
      version: Math.max(1, Number(ev?.version ?? 1)),
    }));

  const actions: NonNullable<CreateBrandIntelligencePayload['actions']> = [];
  if (!bp) {
    actions.push({
      actionId: 'create_save_brand_profile',
      label: 'Initialize Brand Profile',
      params: { projectId: pid, name: String(params.projectTitle || 'Primary Brand').slice(0, 120) },
      variant: 'primary',
    });
  } else {
    actions.push({
      actionId: 'create_brand_analyze',
      label: 'Analyze Sources & Synthesize',
      params: { brandId: String(bp.id), projectId: pid },
      variant: 'secondary',
    });
    if (curRev && bp.approved_revision_id !== curRev.id) {
      actions.push({
        actionId: 'create_brand_approve',
        label: `Approve Revision #${curRev.revision_number ?? 1}`,
        params: {
          brandId: String(bp.id),
          revisionId: String(curRev.id),
          contentHash: String(curRev.content_hash || ''),
        },
        variant: 'primary',
      });
    }
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-brand-${bp?.id || 'setup'}`,
    type: 'create_brand_intelligence',
    revision: Math.max(1, params.revision ?? curRev?.revision_number ?? 1),
    status: bp ? (bp.status === 'approved' ? 'ready' : 'needs_input') : 'needs_input',
    title: bp ? `Brand Intelligence · ${String(bp.name || 'Brand').slice(0, 100)}` : 'Brand Intelligence Setup',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      brandProfile: bp
        ? {
            id: String(bp.id),
            name: String(bp.name || 'Brand').slice(0, 160),
            industry: String(bp.industry || '').slice(0, 120),
            niche: String(bp.niche || '').slice(0, 120),
            customNiche: String(bp.custom_niche || '').slice(0, 120),
            status: String(bp.status || 'draft').slice(0, 40),
            currentRevisionId: bp.current_revision_id ? String(bp.current_revision_id) : null,
            approvedRevisionId: bp.approved_revision_id ? String(bp.approved_revision_id) : null,
          }
        : null,
      suggestedNiches: (params.createController.suggestedNiches || []).slice(0, 20),
      activeRevision: curRev
        ? {
            id: String(curRev.id),
            revisionNumber: Math.max(1, Number(curRev.revision_number ?? 1)),
            contentHash: String(curRev.content_hash || '').slice(0, 128),
            createdByKind: String(curRev.created_by_kind || 'user').slice(0, 40),
            summary: String(curRev.summary || 'Brand revision').slice(0, 260),
            approvedAt: curRev.approved_at ? String(curRev.approved_at).slice(0, 64) : null,
            approvedBy: curRev.approved_by ? String(curRev.approved_by).slice(0, 160) : null,
            sections: {
              identity: parseJsonSection(curRev.identity_json),
              audience: parseJsonSection(curRev.audience_json),
              writingIdentity: parseJsonSection(curRev.writing_identity_json),
              visualIdentity: parseJsonSection(curRev.visual_identity_json),
              contentStrategy: parseJsonSection(curRev.content_strategy_json),
              businessInfo: parseJsonSection(curRev.business_info_json),
            },
          }
        : null,
      evidence,
      sources: (Array.isArray(detail?.sources) ? detail.sources : []).slice(0, 25).map((s: any) => ({
        id: String(s.id),
        category: String(s.category || 'brand_doc').slice(0, 60),
        title: String(s.title || 'Source').slice(0, 200),
        sourceUrl: s.source_url ? String(s.source_url).slice(0, 500) : null,
        extractionStatus: String(s.extraction_status || 'extracted').slice(0, 40),
        extractedPreview: s.extracted_text ? String(s.extracted_text).slice(0, 320) : undefined,
        createdAt: s.created_at ? String(s.created_at).slice(0, 64) : undefined,
      })),
      revisions: revs.slice(0, 15).map((r: any) => ({
        id: String(r.id),
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        createdByKind: String(r.created_by_kind || 'user').slice(0, 40),
        summary: String(r.summary || '').slice(0, 260),
        contentHash: String(r.content_hash || '').slice(0, 128),
        approvedAt: r.approved_at ? String(r.approved_at).slice(0, 64) : null,
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
      })),
      diffEntries: revs.length >= 2 ? computeClientBrandDiff(revs[1], revs[0]) : [],
      actions: actions.length > 0 ? actions : undefined,
    },
  };
}

export function buildCreateResearchHubFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_research_hub', CreateResearchHubPayload> {
  const pid = params.projectId || null;
  const runs = Array.isArray(params.createController.researchData?.runs)
    ? params.createController.researchData.runs
    : [];
  const rawIdeas = Array.isArray(params.createController.researchData?.ideas)
    ? params.createController.researchData.ideas
    : [];
  const latestRun = runs[0] ?? null;
  const rawFilters = parseJsonSection(latestRun?.filters_json) as any;
  const rawResolved = parseJsonSection(latestRun?.resolved_params_json) as any;
  const parseArr = (raw: unknown): any[] => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
      try {
        const p = JSON.parse(raw);
        return Array.isArray(p) ? p : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  const mappedIdeas: CreateResearchHubPayload['ideas'] = rawIdeas.slice(0, 25).map((idea: any, i: number) => {
    const sc = parseJsonSection(idea.scores_json ?? idea.scores) as any;
    const evRefs = parseArr(idea.evidence_refs_json ?? idea.evidence_refs);
    const srcDates = parseArr(idea.source_dates_json);
    const cat =
      idea.trend_category === 'trending_now' ||
      idea.trend_category === 'emerging_opportunity' ||
      idea.trend_category === 'breakout_content' ||
      idea.trend_category === 'evergreen_demand'
        ? idea.trend_category
        : 'original_ai_idea';
    const st =
      idea.status === 'SAVED' ||
      idea.status === 'SELECTED' ||
      idea.status === 'IN_PRODUCTION' ||
      idea.status === 'PUBLISHED' ||
      idea.status === 'REJECTED' ||
      idea.status === 'ARCHIVED'
        ? idea.status
        : 'DISCOVERED';

    return {
      id: String(idea.id),
      rankOrder: Math.max(1, Number(idea.rank_order ?? i + 1)),
      title: String(idea.title || 'Untitled Idea').slice(0, 200),
      topicDescription: String(idea.topic_description || '').slice(0, 420),
      originalAngle: String(idea.original_angle || '').slice(0, 320),
      suggestedHook: String(idea.suggested_hook || '').slice(0, 280),
      recommendedFormat: String(idea.recommended_format || 'short').slice(0, 40),
      trendCategory: cat,
      overallScore: Math.max(0, Math.min(10, Number(sc.overall ?? 0))),
      scoreBreakdown: {
        nicheRelevance: Math.max(0, Math.min(1, Number(sc.nicheRelevance ?? 0.8))),
        audienceDemand: Math.max(0, Math.min(1, Number(sc.audienceDemand ?? 0.75))),
        trendFreshness: Math.max(0, Math.min(1, Number(sc.trendFreshness ?? 0.7))),
        platformSuitability: Math.max(0, Math.min(1, Number(sc.platformSuitability ?? 0.85))),
        contentGap: Math.max(0, Math.min(1, Number(sc.contentGap ?? 0.75))),
        originality: Math.max(0, Math.min(1, Number(sc.originality ?? 0.8))),
        brandFit: Math.max(0, Math.min(1, Number(sc.brandFit ?? 0.75))),
        rationale: String(sc.rationale || 'Transparent multi-factor evaluation.').slice(0, 280),
      },
      evidenceRefs: evRefs.slice(0, 6).map((x) => String(x).slice(0, 400)),
      sourceDates: srcDates.slice(0, 6).map((x) => String(x).slice(0, 64)),
      countryRegion: String(idea.country_region || 'global').slice(0, 40),
      estimatedDurationSec: Math.max(10, Math.min(3600, Number(idea.estimated_duration_sec ?? 60))),
      calendarDate: idea.calendar_date ? String(idea.calendar_date).slice(0, 32) : null,
      status: st,
      duplicateSimilarity:
        typeof idea.duplicate_similarity === 'number'
          ? Math.max(0, Math.min(1, idea.duplicate_similarity))
          : undefined,
    };
  });

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-research-${pid || 'hub'}`,
    type: 'create_research_hub',
    revision: Math.max(1, params.revision ?? mappedIdeas.length + 1),
    status: mappedIdeas.length > 0 ? 'ready' : 'needs_input',
    title: `Research & Idea Hub (${mappedIdeas.length} ideas)`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      latestRun: latestRun
        ? {
            id: String(latestRun.id),
            query: String(latestRun.query || '').slice(0, 300),
            niche: rawResolved.niche ? String(rawResolved.niche).slice(0, 160) : undefined,
            platform: rawFilters.platform ? String(rawFilters.platform).slice(0, 60) : undefined,
            country: rawFilters.country ? String(rawFilters.country).slice(0, 40) : undefined,
            language: rawFilters.language ? String(rawFilters.language).slice(0, 24) : undefined,
            dateWindow: rawFilters.dateWindow ? String(rawFilters.dateWindow).slice(0, 24) : undefined,
            status: String(latestRun.status || 'completed').slice(0, 40),
            sourcesConsulted: parseArr(latestRun.sources_consulted_json).map((s) =>
              String(s?.source || s?.url || 'public_signal').slice(0, 160),
            ),
            limitations: parseArr(latestRun.limitations_json).map((l) => String(l).slice(0, 260)),
            createdAt: latestRun.created_at ? String(latestRun.created_at).slice(0, 64) : undefined,
          }
        : null,
      ideas: mappedIdeas,
    },
  };
}

export function buildCreateCampaignBriefFromController(params: {
  projectId: string | null | undefined;
  aspectRatio?: AspectRatio;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_campaign_brief', CreateCampaignBriefPayload> {
  const pid = params.projectId || null;
  const fallbackAr: '9:16' | '16:9' | '1:1' | '4:5' =
    params.aspectRatio === '16:9' || params.aspectRatio === '1:1' || params.aspectRatio === '4:5'
      ? params.aspectRatio
      : '9:16';
  const rawCamps = Array.isArray(params.createController.campaigns) ? params.createController.campaigns : [];
  const rawIdeas = Array.isArray(params.createController.researchData?.ideas)
    ? params.createController.researchData.ideas
    : [];
  const selIdea = rawIdeas.find((i: any) => i.status === 'SELECTED') ?? null;
  const activeBrand = params.createController.brandProfiles?.[0] ?? null;

  const campaigns: CreateCampaignBriefPayload['campaigns'] = rawCamps.slice(0, 15).map((c: any) => {
    const ar = String(c.aspect_ratio || fallbackAr);
    const safeAr: '9:16' | '16:9' | '1:1' | '4:5' =
      ar === '16:9' || ar === '1:1' || ar === '4:5' ? ar : '9:16';
    const st: 'draft' | 'active' | 'completed' | 'archived' =
      c.status === 'active' || c.status === 'completed' || c.status === 'archived' ? c.status : 'draft';
    const cons = parseJsonSection(c.constraints_json) as any;
    return {
      id: String(c.id),
      title: String(c.title || 'Campaign Brief').slice(0, 160),
      objective: String(c.objective || '').slice(0, 600),
      niche: String(c.niche || '').slice(0, 120),
      targetAudience: String(c.target_audience || '').slice(0, 300),
      primaryPlatform: String(c.primary_platform || 'youtube_shorts').slice(0, 60),
      aspectRatio: safeAr,
      language: String(c.language || 'en').slice(0, 24),
      writingDirection: String(c.writing_direction || '').slice(0, 400),
      visualDirection: String(c.visual_direction || '').slice(0, 400),
      durationTargetSec: Math.max(10, Math.min(3600, Number(c.duration_target_sec ?? 60))),
      status: st,
      brandProfileId: c.brand_profile_id ? String(c.brand_profile_id) : null,
      selectedIdeaId: cons.selectedIdeaId ? String(cons.selectedIdeaId) : null,
      updatedAt: c.updated_at ? String(c.updated_at).slice(0, 64) : undefined,
    };
  });

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-campaign-${pid || 'brief'}`,
    type: 'create_campaign_brief',
    revision: Math.max(1, params.revision ?? campaigns.length + 1),
    status: campaigns.length > 0 ? 'ready' : 'needs_input',
    title: `Campaign & Video Briefs (${campaigns.length})`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      campaigns,
      activeBrandId: activeBrand?.id ? String(activeBrand.id) : null,
      selectedIdeaId: selIdea?.id ? String(selIdea.id) : null,
      selectedIdeaTitle: selIdea?.title ? String(selIdea.title).slice(0, 200) : null,
    },
  };
}

export function buildCreateWritingStyleFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_writing_style', CreateWritingStylePayload> {
  const pid = params.projectId || null;
  const wsData = params.createController.writingStylesData || { catalog: [], durationPresets: [], profiles: [] };
  const cal = (params.createController as any).activeCalibration;
  const measuredAudioSec =
    params.createController.voiceData?.sessions?.[0]?.measured_duration_sec ??
    params.createController.contextData?.latestVoiceover?.measured_duration_sec ??
    null;

  const targetDur = Number(cal?.targetDurationSec ?? params.createController.activeScriptRev?.target_duration_sec ?? 60);
  const expectedWpm = Number(cal?.expectedWpm ?? params.createController.activeScriptRev?.expected_wpm ?? 140);
  const targetWordCount = Number(cal?.targetWordCount ?? params.createController.activeScriptRev?.target_word_count ?? Math.round((targetDur / 60) * expectedWpm));

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-style-${pid || 'ws'}`,
    type: 'create_writing_style',
    revision: Math.max(1, params.revision ?? (wsData.profiles?.length ?? 0) + 1),
    status: 'ready',
    title: `Writing Style & Duration (${targetDur}s · ${targetWordCount}w)`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      catalog: (wsData.catalog || []).slice(0, 20).map((c: any) => ({
        id: String(c.id),
        name: String(c.name).slice(0, 120),
        explanation: String(c.explanation || '').slice(0, 320),
        exampleHook: String(c.exampleHook || '').slice(0, 260),
        toneDescription: String(c.toneDescription || '').slice(0, 160),
        suitableVideoTypes: Array.isArray(c.suitableVideoTypes) ? c.suitableVideoTypes.slice(0, 6).map(String) : [],
        narrativeTraits: Array.isArray(c.narrativeTraits) ? c.narrativeTraits.slice(0, 6).map(String) : [],
      })),
      durationPresets: (wsData.durationPresets || []).slice(0, 16).map((p: any) => ({
        id: String(p.id),
        label: String(p.label).slice(0, 48),
        seconds: Math.max(5, Number(p.seconds ?? 60)),
        category: p.category === 'medium' || p.category === 'long' ? p.category : 'short',
      })),
      profiles: (wsData.profiles || []).slice(0, 15).map((p: any) => {
        const an = parseJsonSection(p.analysis_json) as any;
        const hyb = Array.isArray(p.hybrid_components_json)
          ? p.hybrid_components_json
          : (() => { try { return JSON.parse(p.hybrid_components_json || '[]'); } catch { return []; } })();
        return {
          id: String(p.id),
          name: String(p.name || 'Custom Style').slice(0, 140),
          baseStyle: String(p.base_style || 'educational_explainer').slice(0, 64),
          isHybrid: Boolean(p.is_hybrid),
          hybridComponents: Array.isArray(hyb) ? hyb.slice(0, 6).map(String) : [],
          toneDescription: String(p.tone_description || '').slice(0, 200),
          customDirection: String(p.custom_direction || '').slice(0, 600),
          analysisSummary: Object.keys(an).length > 0
            ? {
                hookStructure: an.hookStructure ? String(an.hookStructure).slice(0, 200) : undefined,
                sentenceLengthProfile: an.sentenceLengthProfile ? String(an.sentenceLengthProfile).slice(0, 160) : undefined,
                pacing: an.pacing ? String(an.pacing).slice(0, 48) : undefined,
                copyrightNotice: an.copyrightNotice ? String(an.copyrightNotice).slice(0, 220) : undefined,
                qaWarnings: Array.isArray(an.qaWarnings)
                  ? an.qaWarnings.slice(0, 6).map(String)
                  : Array.isArray(an.qa?.warnings)
                    ? an.qa.warnings.slice(0, 6).map(String)
                    : undefined,
              }
            : undefined,
        };
      }),
      calibration: {
        language: String(cal?.language || params.createController.activeScript?.language || 'en').slice(0, 24),
        expectedWpm: Math.max(60, Math.min(240, expectedWpm)),
        targetWordCount: Math.max(10, targetWordCount),
        targetDurationSec: Math.max(5, targetDur),
        estimatedMinutes: Number((targetWordCount / Math.max(60, expectedWpm)).toFixed(2)),
        disclaimer: String(cal?.disclaimer || 'Estimated spoken duration prior to ElevenLabs synthesis and alignment.').slice(0, 240),
        measuredAudioSec: measuredAudioSec != null ? Number(measuredAudioSec) : null,
      },
    },
  };
}

export function buildCreateScriptStudioFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_script_studio', CreateScriptStudioPayload> {
  const pid = params.projectId || null;
  const sc = params.createController.activeScript ?? null;
  const curRev = params.createController.activeScriptRev ?? null;
  const revs = sc
    ? (params.createController.scriptsData?.revisions || []).filter((r: any) => r.script_id === sc.id)
    : [];

  const segsRaw = Array.isArray(curRev?.segments_json)
    ? curRev.segments_json
    : (() => { try { return JSON.parse(curRev?.segments_json || '[]'); } catch { return []; } })();
  const lockedRaw = Array.isArray(curRev?.locked_segment_ids_json)
    ? curRev.locked_segment_ids_json
    : (() => { try { return JSON.parse(curRev?.locked_segment_ids_json || '[]'); } catch { return []; } })();
  const qaRaw = parseJsonSection(curRev?.qa_report_json) as any;
  const qaSt = (v: unknown): 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =>
    v === 'PASS' || v === 'WARNING' || v === 'BLOCKED' ? v : 'NEEDS_REVISION';

  const prevRev = revs.find((r: any) => curRev && r.id !== curRev.id) ?? null;
  const prevSegsRaw = prevRev
    ? (Array.isArray(prevRev.segments_json)
        ? prevRev.segments_json
        : (() => { try { return JSON.parse(prevRev.segments_json || '[]'); } catch { return []; } })())
    : [];
  const prevMap = new Map<string, any>(Array.isArray(prevSegsRaw) ? prevSegsRaw.map((s: any) => [String(s.id), s]) : []);
  const diffEntries: CreateScriptStudioPayload['diffEntries'] = Array.isArray(segsRaw) && prevRev
    ? segsRaw.slice(0, 25).map((s: any) => {
        const b = prevMap.get(String(s.id));
        const beforeTxt = b ? String(b.text || '') : '';
        const afterTxt = String(s.text || '');
        const wcB = beforeTxt.trim() ? beforeTxt.trim().split(/\s+/).length : 0;
        const wcA = afterTxt.trim() ? afterTxt.trim().split(/\s+/).length : 0;
        const kind: 'unchanged' | 'changed' | 'added' = !b ? 'added' : beforeTxt !== afterTxt ? 'changed' : 'unchanged';
        return {
          segmentId: String(s.id),
          type: String(s.type || 'main_explanation').slice(0, 48),
          kind,
          before: beforeTxt.slice(0, 800),
          after: afterTxt.slice(0, 800),
          wordDelta: wcA - wcB,
        };
      })
    : [];

  const measuredAudioSec =
    params.createController.voiceData?.sessions?.[0]?.measured_duration_sec ??
    params.createController.contextData?.latestVoiceover?.measured_duration_sec ??
    null;
  const storyboardInvalidated = Boolean(params.createController.activeStoryboard?.status === 'invalidated');

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-script-${pid || 'studio'}`,
    type: 'create_script_studio',
    revision: Math.max(1, params.revision ?? revs.length + 1),
    status: sc ? 'ready' : 'needs_input',
    title: sc ? `Script Studio · ${String(sc.title).slice(0, 80)} (v${curRev?.revision_number ?? 1})` : 'Script Studio',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      script: sc
        ? {
            id: String(sc.id),
            title: String(sc.title || 'Draft Script').slice(0, 180),
            language: String(sc.language || 'en').slice(0, 24),
            version: Math.max(1, Number(sc.version ?? 1)),
            targetCount: Math.max(10, Number(sc.target_count ?? 140)),
            actualCount: Math.max(0, Number(sc.actual_count ?? 0)),
          }
        : null,
      activeRevision: curRev
        ? {
            id: String(curRev.id),
            revisionNumber: Math.max(1, Number(curRev.revision_number ?? 1)),
            writingStyleId: curRev.writing_style_id ? String(curRev.writing_style_id) : null,
            targetDurationSec: Math.max(5, Number(curRev.target_duration_sec ?? 60)),
            expectedWpm: Math.max(60, Math.min(240, Number(curRev.expected_wpm ?? 140))),
            targetWordCount: Math.max(10, Number(curRev.target_word_count ?? 140)),
            actualWordCount: Math.max(0, Number(curRev.actual_word_count ?? 0)),
            estimatedDurationSec: Math.max(0, Number(curRev.estimated_duration_sec ?? 0)),
            qaStatus: qaSt(curRev.qa_status),
            contentHash: String(curRev.content_hash || '').slice(0, 128),
            isApproved: Boolean(curRev.is_approved),
            editSource: String(curRev.edit_source || 'manual_edit').slice(0, 40),
            editSummary: String(curRev.edit_summary || '').slice(0, 260),
            lockedSegmentIds: (Array.isArray(lockedRaw) ? lockedRaw : []).slice(0, 30).map(String),
            segments: (Array.isArray(segsRaw) ? segsRaw : []).slice(0, 30).map((s: any, idx: number) => ({
              id: String(s.id || `seg-${idx + 1}`).slice(0, 120),
              order: Math.max(1, Number(s.order ?? idx + 1)),
              type: String(s.type || 'main_explanation').slice(0, 48),
              text: String(s.text || '').slice(0, 4000),
              wordCount: Math.max(0, Number(s.wordCount ?? 0)),
              estimatedDurationSec: Math.max(0, Number(s.estimatedDurationSec ?? 0)),
              writingDirection: String(s.writingDirection || '').slice(0, 220),
              deliverySuggestion: String(s.deliverySuggestion || 'neutral').slice(0, 64),
              sourceRefs: Array.isArray(s.sourceRefs) ? s.sourceRefs.slice(0, 8).map(String) : [],
              qaStatus: qaSt(s.qaStatus ?? 'PASS'),
              locked: Boolean(s.locked || (Array.isArray(lockedRaw) && lockedRaw.includes(String(s.id)))),
            })),
            qaChecks: Array.isArray(qaRaw.checks)
              ? qaRaw.checks.slice(0, 8).map((c: any) => ({
                  dimension:
                    c.dimension === 'hook' ||
                    c.dimension === 'narrative' ||
                    c.dimension === 'retention' ||
                    c.dimension === 'factual' ||
                    c.dimension === 'brand' ||
                    c.dimension === 'speech'
                      ? c.dimension
                      : 'narrative',
                  status: qaSt(c.status),
                  score: Math.max(0, Math.min(100, Number(c.score ?? 80))),
                  findings: Array.isArray(c.findings) ? c.findings.slice(0, 6).map((f: any) => String(f).slice(0, 260)) : [],
                  suggestions: Array.isArray(c.suggestions) ? c.suggestions.slice(0, 6).map((sg: any) => String(sg).slice(0, 260)) : [],
                }))
              : [],
            calibrationNote: String(qaRaw.calibrationNote || '').slice(0, 260),
          }
        : null,
      revisions: revs.slice(0, 15).map((r: any) => ({
        id: String(r.id),
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        actualWordCount: Math.max(0, Number(r.actual_word_count ?? 0)),
        estimatedDurationSec: Math.max(0, Number(r.estimated_duration_sec ?? 0)),
        qaStatus: String(r.qa_status || 'PASS').slice(0, 32),
        editSource: String(r.edit_source || 'manual_edit').slice(0, 40),
        editSummary: String(r.edit_summary || '').slice(0, 200),
        isApproved: Boolean(r.is_approved),
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
      })),
      diffEntries,
      measuredAudioSec: measuredAudioSec != null ? Number(measuredAudioSec) : null,
      storyboardInvalidated,
    },
  };
}

export function buildCreateVoiceoverStudioFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_voiceover_studio', CreateVoiceoverStudioPayload> {
  const pid = params.projectId || null;
  const c = params.createController as any;
  const vData = c.voiceData || { configured: false, voices: [], sessions: [], voiceoverAssets: [] };
  const modelsRaw = Array.isArray(c.voiceModels) ? c.voiceModels : [];
  const sess = (Array.isArray(vData.sessions) ? vData.sessions[0] : null) ?? null;

  const sc = c.activeScript ?? c.contextData?.latestScript ?? null;
  const scRev = c.activeScriptRev ?? c.contextData?.latestScriptRevision ?? null;
  const scSegsRaw = Array.isArray(scRev?.segments_json)
    ? scRev.segments_json
    : (() => { try { return JSON.parse(scRev?.segments_json || '[]'); } catch { return []; } })();
  const sampleText = String(scSegsRaw?.[0]?.text || 'Sample narration cadence check.').slice(0, 280);

  const sessSegs = Array.isArray(sess?.segments_json)
    ? sess.segments_json
    : (() => { try { return JSON.parse(sess?.segments_json || '[]'); } catch { return []; } })();
  const sessSettings = parseJsonSection(sess?.settings_json) as any;
  const sessDict = Array.isArray(sess?.pronunciation_dict_json)
    ? sess.pronunciation_dict_json
    : (() => { try { return JSON.parse(sess?.pronunciation_dict_json || '[]'); } catch { return []; } })();
  const sessAlign = parseJsonSection(sess?.alignment_json) as any;
  const sessQa = parseJsonSection(sess?.qa_report_json) as any;
  const qaSt = (v: unknown): 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =>
    v === 'PASS' || v === 'WARNING' || v === 'BLOCKED' ? v : 'NEEDS_REVISION';

  const uploadedRaw = Array.isArray(vData.voiceoverAssets)
    ? vData.voiceoverAssets
    : (c.assetsData?.assets || []).filter((a: any) => a.kind === 'voiceover' && a.scan_status !== 'infected');

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-voiceover-${pid || 'studio'}`,
    type: 'create_voiceover_studio',
    revision: Math.max(1, params.revision ?? (Array.isArray(sessQa.history) ? sessQa.history.length : 0) + 1),
    status: !scRev?.is_approved ? 'needs_input' : sess ? 'ready' : 'needs_input',
    title: sess
      ? `Voiceover Studio · ${String(sess.voice_name || sess.provider || 'Narration').slice(0, 64)} (${Number(sess.measured_duration_sec ?? 0).toFixed(1)}s)`
      : 'Voiceover Studio',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      configured: Boolean(vData.configured),
      configMessage: vData.message ? String(vData.message).slice(0, 320) : null,
      scriptApproved: Boolean(scRev?.is_approved),
      activeScriptId: sc?.id ? String(sc.id) : null,
      activeScriptRevisionId: scRev?.id ? String(scRev.id) : null,
      activeScriptTitle: sc?.title ? String(sc.title).slice(0, 180) : null,
      activeScriptSampleText: sampleText,
      activeScriptWordCount: Math.max(0, Number(scRev?.actual_word_count ?? sc?.actual_count ?? 140)),
      models: modelsRaw.slice(0, 10).map((m: any) => ({
        modelId: String(m.modelId),
        label: String(m.label || m.modelId).slice(0, 120),
        description: String(m.description || '').slice(0, 240),
        languages: Array.isArray(m.languages) ? m.languages.slice(0, 20).map(String) : [],
        maxCharsPerRequest: Math.max(100, Number(m.maxCharsPerRequest ?? 10000)),
        supportsSpeed: Boolean(m.supportsSpeed),
        supportsStability: Boolean(m.supportsStability),
        supportsSimilarity: Boolean(m.supportsSimilarity),
        supportsStyle: Boolean(m.supportsStyle),
        supportsSpeakerBoost: Boolean(m.supportsSpeakerBoost),
        supportsPronunciationDict: Boolean(m.supportsPronunciationDict),
        supportsPauseTags: Boolean(m.supportsPauseTags ?? true),
        supportsAudioTags: Boolean(m.supportsAudioTags),
        supportsParagraphDelivery: Boolean(m.supportsParagraphDelivery),
        supportsSentenceDelivery: Boolean(m.supportsSentenceDelivery),
      })),
      voices: (Array.isArray(vData.voices) ? vData.voices : []).slice(0, 40).map((v: any) => ({
        voiceId: String(v.voiceId),
        name: String(v.name || v.voiceId).slice(0, 120),
        language: String(v.language || 'en').slice(0, 40),
        accent: String(v.accent || 'neutral').slice(0, 60),
        presentation: String(v.presentation || 'general').slice(0, 80),
        age: String(v.age || 'middle_aged').slice(0, 40),
        useCase: String(v.useCase || 'narration').slice(0, 60),
        category: String(v.category || 'premade').slice(0, 40),
        description: String(v.description || '').slice(0, 200),
        previewUrl: v.previewUrl ? String(v.previewUrl).slice(0, 400) : null,
        cloningPermitted: Boolean(v.cloningPermitted ?? true),
      })),
      uploadedAssets: uploadedRaw.slice(0, 25).map((a: any) => ({
        id: String(a.id),
        originalName: String(a.original_name || a.id).slice(0, 200),
        durationSec: a.duration != null ? Math.max(0, Number(a.duration)) : null,
        sizeBytes: Math.max(0, Math.trunc(Number(a.size ?? 0))),
      })),
      lastAudition:
        c.lastVoiceAudition && c.lastVoiceAudition.audioUrl
          ? {
              voiceId: String(c.lastVoiceAudition.voiceId || ''),
              audioUrl: String(c.lastVoiceAudition.audioUrl).slice(0, 400),
              measuredSampleSec: Math.max(0, Number(c.lastVoiceAudition.measuredSampleSec ?? 0)),
              measuredWpm: Math.max(0, Number(c.lastVoiceAudition.measuredWpm ?? 140)),
              calibratedScriptDurationSec: Math.max(
                0,
                Number(c.lastVoiceAudition.calibratedScriptDurationSec ?? 0),
              ),
              note: String(c.lastVoiceAudition.note || '').slice(0, 260),
            }
          : null,
      activeSession: sess
        ? {
            id: String(sess.id),
            status: String(sess.status || 'draft').slice(0, 32),
            provider: String(sess.provider || 'elevenlabs').slice(0, 32),
            voiceId: String(sess.voice_id || '').slice(0, 120),
            voiceName: String(sess.voice_name || '').slice(0, 120),
            modelId: String(sess.model_id || 'eleven_multilingual_v2').slice(0, 80),
            globalDelivery: String(sess.global_delivery || 'neutral').slice(0, 32),
            contentHash: String(sess.content_hash || '').slice(0, 128),
            qaStatus: qaSt(sess.qa_status),
            measuredDurationSec: Math.max(0, Number(sess.measured_duration_sec ?? 0)),
            combinedAssetId: sess.combined_asset_id ? String(sess.combined_asset_id) : null,
            combinedAudioUrl: sess.combined_asset_id
              ? `/api/assets/${encodeURIComponent(String(sess.combined_asset_id))}/file`
              : null,
            approvedAt: sess.approved_at ? String(sess.approved_at).slice(0, 64) : null,
            cloningPermissionConfirmed: Boolean(sessSettings.cloningPermissionConfirmed),
            settings: {
              ...(typeof sessSettings.speed === 'number' ? { speed: sessSettings.speed } : {}),
              ...(typeof sessSettings.stability === 'number' ? { stability: sessSettings.stability } : {}),
              ...(typeof sessSettings.similarityBoost === 'number'
                ? { similarityBoost: sessSettings.similarityBoost }
                : {}),
              ...(typeof sessSettings.style === 'number' ? { style: sessSettings.style } : {}),
              ...(typeof sessSettings.speakerBoost === 'boolean'
                ? { speakerBoost: sessSettings.speakerBoost }
                : {}),
            },
            pronunciationDict: (Array.isArray(sessDict) ? sessDict : []).slice(0, 30).map((d: any) => ({
              term: String(d.term || '').slice(0, 120),
              spokenAs: String(d.spokenAs || '').slice(0, 120),
            })),
            alignmentSource: sessAlign.alignmentSource ? String(sessAlign.alignmentSource).slice(0, 48) : undefined,
            qaWarnings: (Array.isArray(sessQa.warnings) ? sessQa.warnings : []).slice(0, 20).map((w: any) => String(w).slice(0, 280)),
            segments: (Array.isArray(sessSegs) ? sessSegs : []).slice(0, 30).map((s: any, idx: number) => ({
              segmentId: String(s.segmentId || `seg-${idx + 1}`).slice(0, 120),
              order: Math.max(1, Number(s.order ?? idx + 1)),
              text: String(s.text || '').slice(0, 2500),
              delivery: String(s.delivery || 'neutral').slice(0, 32),
              deliveryInstruction: s.deliveryInstruction ? String(s.deliveryInstruction).slice(0, 240) : undefined,
              pauseAfterSec: Math.max(0, Math.min(4, Number(s.pauseAfterSec ?? 0.25))),
              estimatedDurationSec: Math.max(0, Number(s.estimatedDurationSec ?? 0)),
              measuredDurationSec: Math.max(0, Number(s.measuredDurationSec ?? 0)),
              assetId: s.assetId ? String(s.assetId).slice(0, 120) : null,
              audioUrl: s.assetId ? `/api/assets/${encodeURIComponent(String(s.assetId))}/file` : null,
              status: String(s.status || 'pending').slice(0, 32),
              alignmentSource: s.alignmentSource ? String(s.alignmentSource).slice(0, 48) : undefined,
              wordTimings: (Array.isArray(s.wordTimings) ? s.wordTimings : []).slice(0, 80).map((w: any) => ({
                word: String(w.word || '').slice(0, 80),
                startSec: Math.max(0, Number(w.startSec ?? 0)),
                endSec: Math.max(0, Number(w.endSec ?? 0)),
                ...(typeof w.uncertain === 'boolean' ? { uncertain: w.uncertain } : {}),
                ...(w.source ? { source: String(w.source).slice(0, 40) } : {}),
              })),
              qaWarnings: (Array.isArray(s.qaWarnings) ? s.qaWarnings : []).slice(0, 8).map((w: any) => String(w).slice(0, 240)),
            })),
            history: (Array.isArray(sessQa.history) ? sessQa.history : []).slice(0, 15).map((h: any, idx: number) => ({
              revisionNumber: Math.max(1, Number(h.revisionNumber ?? idx + 1)),
              createdAt: String(h.createdAt || '').slice(0, 64),
              summary: String(h.summary || 'Revision').slice(0, 200),
              contentHash: String(h.contentHash || '').slice(0, 128),
              measuredDurationSec: Math.max(0, Number(h.measuredDurationSec ?? 0)),
              combinedAssetId: h.combinedAssetId ? String(h.combinedAssetId) : null,
            })),
          }
        : null,
    },
  };
}

export function buildCreateVisualProfileFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_visual_profile', CreateVisualProfilePayload> {
  const pid = params.projectId || null;
  const c = params.createController;
  const styles = Array.isArray(c.assetsData?.styles) ? c.assetsData.styles : [];
  const rawAssets = Array.isArray(c.assetsData?.assets) ? c.assetsData.assets : [];
  const reCandidates = Array.isArray(c.contextData?.availableReStyles) ? c.contextData.availableReStyles : [];

  const qaSt = (v: unknown): 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =>
    v === 'PASS' || v === 'WARNING' || v === 'BLOCKED' ? v : 'NEEDS_REVISION';

  const mappedProfiles = styles.slice(0, 12).map((p: any) => {
    const col = parseJsonSection(p.color_rules_json) as any;
    const cam = parseJsonSection(p.camera_rules_json) as any;
    const anim = parseJsonSection(p.animation_vocabulary_json) as any;
    const trans = parseJsonSection(p.transition_rules_json) as any;
    const typo = parseJsonSection(p.typography_rules_json) as any;
    const snd = parseJsonSection(p.sound_direction_json) as any;
    const qa = parseJsonSection(p.qa_report_json) as any;
    const frames = Array.isArray(p.reference_frames_json)
      ? p.reference_frames_json
      : (() => { try { return JSON.parse(p.reference_frames_json || '[]'); } catch { return []; } })();
    const uq = Array.isArray(p.unresolved_questions_json)
      ? p.unresolved_questions_json
      : (() => { try { return JSON.parse(p.unresolved_questions_json || '[]'); } catch { return []; } })();
    const revs = Array.isArray(p.revisions) ? p.revisions : [];
    const appMode =
      p.application_mode === 'faithful' || p.application_mode === 'original_framora'
        ? p.application_mode
        : 'enhanced_cinematic';
    return {
      id: String(p.id),
      name: String(p.name || 'Visual Style Profile').slice(0, 160),
      applicationMode: appMode as 'faithful' | 'enhanced_cinematic' | 'original_framora',
      description: String(p.description || '').slice(0, 600),
      palette: (Array.isArray(col.palette) ? col.palette : ['#18181B', '#D97757']).slice(0, 10).map(String),
      shotDurationTargetSec: Math.max(0.2, Math.min(60, Number(cam.shotDurationTargetSec ?? 3.2))),
      allowedMoves: (Array.isArray(cam.allowedMoves) ? cam.allowedMoves : ['static', 'zoom_in']).slice(0, 12).map(String),
      motionTempo: String(anim.motionTempo || 'cinematic_smooth').slice(0, 60),
      contrastProfile: String(col.contrastProfile || 'high_clarity').slice(0, 80),
      lightingDirection: String(col.lightingDirection || 'soft_key_clean_fill').slice(0, 160),
      transitionPrimary: String(trans.primary || 'crossfade').slice(0, 48),
      transitionDurationSec: Math.max(0, Math.min(5, Number(trans.transitionDurationSec ?? 0.35))),
      typographyPosition: String(typo.position || 'lower_third').slice(0, 48),
      typographyFontStyle: String(typo.fontStyle || 'clean_sans_bold').slice(0, 60),
      soundMood: String(snd.mood || 'focused_modern_underscore').slice(0, 160),
      targetLufs: Math.max(-40, Math.min(0, Number(snd.targetLufs ?? -14))),
      estimatedBpm: typeof snd.estimatedBpm === 'number' ? Math.max(30, Math.min(300, snd.estimatedBpm)) : null,
      qaStatus: qaSt(qa.status ?? 'PASS'),
      confidence: Math.max(0, Math.min(1, Number(p.analysis_confidence ?? 0.75))),
      rightsConfirmed: Boolean(p.rights_confirmed),
      isApproved: Boolean(p.is_approved),
      contentHash: String(p.content_hash || '').slice(0, 128),
      version: Math.max(1, Number(p.version ?? 1)),
      currentRevisionId: p.current_revision_id ? String(p.current_revision_id) : null,
      approvedRevisionId: p.approved_revision_id ? String(p.approved_revision_id) : null,
      sourceReStyleId: p.source_re_style_id ? String(p.source_re_style_id) : null,
      unresolvedQuestions: (Array.isArray(uq) ? uq : []).slice(0, 12).map((q: any, idx: number) => ({
        id: String(q.id || `uq-${idx}`),
        domain: String(q.domain || 'general').slice(0, 60),
        question: String(q.question || '').slice(0, 300),
        blocking: Boolean(q.blocking),
        answer: q.answer ? String(q.answer).slice(0, 300) : null,
      })),
      qaIssues: (Array.isArray(qa?.checks?.issues) ? qa.checks.issues : []).slice(0, 16).map(String),
      inspectedFrames: (Array.isArray(frames) ? frames : []).slice(0, 20).map((f: any) => ({
        assetId: String(f.assetId || ''),
        kind: String(f.kind || 'image').slice(0, 32),
        ...(typeof f.width === 'number' ? { width: Math.max(0, Math.trunc(f.width)) } : {}),
        ...(typeof f.height === 'number' ? { height: Math.max(0, Math.trunc(f.height)) } : {}),
        ...(typeof f.durationSec === 'number' ? { durationSec: Math.max(0, f.durationSec) } : {}),
        ...(typeof f.cutsPerMin === 'number' ? { cutsPerMin: Math.max(0, f.cutsPerMin) } : {}),
        contactSheetUrl: null,
        motionStripUrl: null,
      })),
      revisions: revs.slice(0, 20).map((rv: any) => ({
        id: String(rv.id),
        revisionNumber: Math.max(1, Number(rv.revision_number ?? 1)),
        applicationMode:
          rv.application_mode === 'faithful' || rv.application_mode === 'original_framora'
            ? rv.application_mode
            : ('enhanced_cinematic' as const),
        editSource: String(rv.edit_source || 'analyzed').slice(0, 40),
        changeSummary: String(rv.change_summary || '').slice(0, 240),
        contentHash: String(rv.content_hash || '').slice(0, 128),
        approvedAt: rv.approved_at ? String(rv.approved_at).slice(0, 64) : null,
        createdAt: rv.created_at ? String(rv.created_at).slice(0, 64) : undefined,
      })),
    };
  });

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-visual-${pid || 'studio'}`,
    type: 'create_visual_profile',
    revision: Math.max(1, params.revision ?? mappedProfiles.length + 1),
    status: mappedProfiles.some((p) => p.isApproved) ? 'ready' : 'needs_input',
    title: mappedProfiles[0]
      ? `Visual Style Profile · ${mappedProfiles[0].name} (v${mappedProfiles[0].version})`
      : 'Visual Reference & Style Intelligence',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      copyrightSafeguard:
        'Generates original compositions inspired by general visual, pacing, and lighting structure; never pixel-copies third-party footage.',
      modes: [
        { id: 'faithful', label: 'Faithful Broad Direction', description: 'Closely follows measured structure without pixel-copying.' },
        { id: 'enhanced_cinematic', label: 'Enhanced Cinematic Interpretation', description: 'Elevates clarity and camera motion polish.' },
        { id: 'original_framora', label: 'Original FRAMORA Interpretation', description: 'Synthesizes original brand-native direction.' },
      ],
      profiles: mappedProfiles,
      reStyleCandidates: reCandidates.slice(0, 10).map((rs: any) => ({
        id: String(rs.id),
        name: String(rs.name).slice(0, 160),
        productionType: rs.productionType ? String(rs.productionType).slice(0, 60) : null,
        revisionNumber: Math.max(1, Number(rs.revisionNumber ?? 1)),
        contentHash: String(rs.contentHash || '').slice(0, 128),
      })),
      referenceAssets: rawAssets
        .filter((a: any) => ['videos', 'images', 'backgrounds', 'illustrations', 'other'].includes(String(a.category || 'other')))
        .slice(0, 25)
        .map((a: any) => ({
          id: String(a.id),
          originalName: String(a.display_name || a.original_name || a.id).slice(0, 200),
          kind: String(a.kind || 'reference_image').slice(0, 60),
          category: String(a.category || 'other').slice(0, 60),
          rightsConfirmed: Boolean(a.rights_confirmed),
        })),
    },
  };
}

export function buildCreateAssetLibraryFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_asset_library', CreateAssetLibraryPayload> {
  const pid = params.projectId || null;
  const c = params.createController;
  const rawAssets = Array.isArray(c.assetsData?.assets) ? c.assetsData.assets : [];
  const rawChars = Array.isArray(c.assetsData?.characters) ? c.assetsData.characters : [];
  const cats = Array.isArray(c.assetsData?.categories) && c.assetsData.categories.length > 0
    ? c.assetsData.categories
    : [
        'characters', 'backgrounds', 'images', 'videos', 'voiceovers',
        'music', 'sound_effects', 'fonts', 'logos', 'illustrations', 'overlays', 'other',
      ];

  const mappedAssets = rawAssets.slice(0, 40).map((a: any) => ({
    id: String(a.id),
    originalName: String(a.original_name || a.id).slice(0, 200),
    displayName: String(a.display_name || a.original_name || a.id).slice(0, 200),
    category: String(a.category || 'other').slice(0, 40),
    kind: String(a.kind || 'other').slice(0, 60),
    detectedMime: String(a.detected_mime || a.mime || 'application/octet-stream').slice(0, 120),
    sizeBytes: Math.max(0, Math.trunc(Number(a.size ?? 0))),
    durationSec: a.duration != null ? Math.max(0, Number(a.duration)) : null,
    width: a.width != null ? Math.max(0, Math.trunc(Number(a.width))) : null,
    height: a.height != null ? Math.max(0, Math.trunc(Number(a.height))) : null,
    checksum: String(a.checksum || '').slice(0, 128),
    licenseType: String(a.license_type || 'user_owned').slice(0, 80),
    rightsHolder: String(a.rights_holder || '').slice(0, 160),
    rightsConfirmed: Boolean(a.rights_confirmed),
    archived: Boolean(a.archived),
    version: Math.max(1, Number(a.version ?? 1)),
    replacesAssetId: a.replaces_asset_id ? String(a.replaces_asset_id) : null,
    replacedByAssetId: a.replaced_by_asset_id ? String(a.replaced_by_asset_id) : null,
    previewUrl: `/api/assets/${encodeURIComponent(String(a.id))}/file`,
    usageRefs: (Array.isArray(a.usageRefs) ? a.usageRefs : []).slice(0, 20).map(String),
    dependentScenes: (Array.isArray(a.dependentScenes) ? a.dependentScenes : []).slice(0, 20).map(String),
  }));

  const mappedChars = rawChars.slice(0, 20).map((ch: any) => {
    const revs = Array.isArray(ch.revisions) ? ch.revisions : [];
    const curRev = revs.find((r: any) => r.id === ch.current_revision_id) || revs[0] || null;
    const appObj = curRev ? parseJsonSection(curRev.appearance_json) : {};
    const propObj = curRev ? parseJsonSection(curRev.proportions_json) : {};
    const colObj = curRev ? parseJsonSection(curRev.colors_json) : {};
    const clothObj = curRev ? parseJsonSection(curRev.clothing_json) : {};
    const animObj = curRev ? parseJsonSection(curRev.animation_constraints_json) : {};
    const exprArr = curRev?.expressions_json
      ? (Array.isArray(curRev.expressions_json)
          ? curRev.expressions_json
          : (() => { try { return JSON.parse(curRev.expressions_json || '[]'); } catch { return ['neutral']; } })())
      : ['neutral'];
    const refArr = curRev?.reference_asset_ids_json
      ? (Array.isArray(curRev.reference_asset_ids_json)
          ? curRev.reference_asset_ids_json
          : (() => { try { return JSON.parse(curRev.reference_asset_ids_json || '[]'); } catch { return []; } })())
      : [];
    const st: 'draft' | 'approved' | 'archived' =
      ch.status === 'approved' || ch.status === 'archived' ? ch.status : 'draft';
    return {
      id: String(ch.id),
      name: String(ch.name || 'Character').slice(0, 160),
      status: st,
      currentRevisionId: ch.current_revision_id ? String(ch.current_revision_id) : null,
      approvedRevisionId: ch.approved_revision_id ? String(ch.approved_revision_id) : null,
      revisionCount: revs.length,
      activeRevision: curRev
        ? {
            id: String(curRev.id),
            revisionNumber: Math.max(1, Number(curRev.revision_number ?? 1)),
            contentHash: String(curRev.content_hash || '').slice(0, 128),
            appearanceSummary: Object.entries(appObj).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 320) || 'Default look',
            proportionsSummary: Object.entries(propObj).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 240) || 'Balanced proportions',
            clothingSummary: Object.entries(clothObj).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 240) || 'Standard outfit',
            paletteColors: Array.isArray((colObj as any).palette)
              ? (colObj as any).palette.slice(0, 10).map(String)
              : Object.values(colObj).slice(0, 10).map(String),
            expressions: (Array.isArray(exprArr) ? exprArr : ['neutral']).slice(0, 15).map(String),
            referenceAssetIds: (Array.isArray(refArr) ? refArr : []).slice(0, 12).map(String),
            maxRotationDeg: Math.max(0, Math.min(360, Number((animObj as any).maxRotationDeg ?? 15))),
            preserveSilhouette: Boolean((animObj as any).preserveSilhouette ?? true),
            approvedAt: curRev.approved_at ? String(curRev.approved_at).slice(0, 64) : null,
          }
        : null,
    };
  });

  const continuityReports = Object.values(c.continuityReports || {}).slice(0, 20).map((rep: any) => ({
    characterId: String(rep.characterId),
    status: (rep.status === 'PASS' || rep.status === 'DRIFT_DETECTED' ? rep.status : 'WARNING') as 'PASS' | 'WARNING' | 'DRIFT_DETECTED',
    draftRevisionNumber: Math.max(1, Number(rep.draftRevisionNumber ?? 1)),
    approvedRevisionNumber: Math.max(0, Number(rep.approvedRevisionNumber ?? 0)),
    preservesApprovedVideos: Boolean(rep.preservesApprovedVideos ?? true),
    issues: (Array.isArray(rep.issues) ? rep.issues : []).slice(0, 12).map((iss: any) => ({
      field: String(iss.field || 'general').slice(0, 60),
      severity: (iss.severity === 'blocker' || iss.severity === 'info' ? iss.severity : 'warning') as 'info' | 'warning' | 'blocker',
      detail: String(iss.detail || '').slice(0, 260),
    })),
  }));

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-assets-${pid || 'studio'}`,
    type: 'create_asset_library',
    revision: Math.max(1, params.revision ?? mappedAssets.length + mappedChars.length + 1),
    status: mappedAssets.length > 0 || mappedChars.length > 0 ? 'ready' : 'needs_input',
    title: `12-Category Assets (${mappedAssets.length}) & Characters (${mappedChars.length})`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      categories: cats.slice(0, 16).map(String),
      categoryCounts: c.assetsData?.categoryCounts || {},
      assets: mappedAssets,
      characters: mappedChars,
      continuityReports,
    },
  };
}

export function buildCreateStoryboardStudioFromController(params: {
  projectId: string | null | undefined;
  projectTitle?: string | null;
  aspectRatio?: AspectRatio;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_storyboard_studio', CreateStoryboardStudioPayload> {
  const pid = params.projectId || null;
  const c = params.createController;
  const sb = c.activeStoryboard ?? c.contextData?.storyboard ?? null;
  const rev = c.activeStoryboardRev ?? null;
  const revs = Array.isArray(c.storyboardsData?.revisions) ? c.storyboardsData.revisions : [];
  const hierarchy = c.storyboardHierarchy ?? null;

  const parseArr = <T>(v: unknown, fb: T): T => {
    if (typeof v !== 'string') return (v as T) ?? fb;
    try { return JSON.parse(v) as T; } catch { return fb; }
  };

  const lockedSet = new Set<string>(parseArr<string[]>(rev?.locked_scene_ids_json, []));
  const approvedSet = new Set<string>(parseArr<string[]>(rev?.approved_scene_ids_json, []));
  const qaRep = parseArr<Record<string, unknown>>(rev?.qa_report_json, {});

  const rawSequences = Array.isArray(hierarchy?.sequences) ? hierarchy.sequences.slice(0, 10) : [];
  const mappedSequences = rawSequences.map((seq: any, sqIdx: number) => ({
    id: String(seq.id || `seq_${sqIdx + 1}`),
    order: Number(seq.order ?? sqIdx + 1),
    title: String(seq.title || `Sequence ${sqIdx + 1}`).slice(0, 160),
    scenes: (Array.isArray(seq.scenes) ? seq.scenes.slice(0, 30) : []).map((scn: any, scIdx: number) => {
      const sid = String(scn.id || `scn_${scIdx + 1}`);
      return {
        id: sid,
        order: Number(scn.order ?? scIdx + 1),
        title: String(scn.title || `Scene ${scIdx + 1}`).slice(0, 160),
        durationSec: Math.max(0.5, Number(scn.durationSec ?? 5)),
        background: String(scn.background || '').slice(0, 320),
        narrationText: String(scn.narrationText || '').slice(0, 800),
        transition: String(scn.transition || 'cut').slice(0, 40),
        musicCue: String(scn.musicCue || '').slice(0, 180),
        soundEffectCues: (Array.isArray(scn.soundEffectCues) ? scn.soundEffectCues : []).slice(0, 8).map((x: any) => String(x).slice(0, 80)),
        locked: lockedSet.has(sid) || scn.status === 'locked',
        approved: approvedSet.has(sid) || scn.status === 'approved',
        characterIds: (Array.isArray(scn.characterIds) ? scn.characterIds : []).slice(0, 12).map(String),
        assetIds: (Array.isArray(scn.assetIds) ? scn.assetIds : []).slice(0, 12).map(String),
        shots: (Array.isArray(scn.shots) ? scn.shots.slice(0, 8) : []).map((sh: any, shIdx: number) => ({
          id: String(sh.id || `sh_${shIdx + 1}`),
          order: Number(sh.order ?? shIdx + 1),
          title: String(sh.title || `Shot ${shIdx + 1}`).slice(0, 160),
          visualDescription: String(sh.visualDescription || '').slice(0, 360),
          durationSec: Math.max(0.5, Number(sh.durationSec ?? 3)),
          cameraMove: String(sh.cameraMove || 'static').slice(0, 40),
          animationInstruction: String(sh.animationInstruction || '').slice(0, 220),
          characterIds: (Array.isArray(sh.characterIds) ? sh.characterIds : []).slice(0, 12).map(String),
          assetIds: (Array.isArray(sh.assetIds) ? sh.assetIds : []).slice(0, 12).map(String),
        })),
      };
    }),
  }));

  const graphRaw = c.compiledGraph ?? c.storyboardsData?.latestGraph ?? null;
  const graphNodesRaw = Array.isArray(graphRaw?.nodes)
    ? graphRaw.nodes
    : parseArr<any[]>(graphRaw?.nodes_json, []);
  const graphExecLevels = Array.isArray(graphRaw?.executionLevels)
    ? graphRaw.executionLevels
    : [];
  const mappedGraph = graphRaw
    ? {
        id: String(graphRaw.id || graphRaw.graphId || ''),
        graphHash: String(graphRaw.graph_hash || graphRaw.graphHash || ''),
        status: String(graphRaw.status || 'compiled'),
        totalNodes: graphNodesRaw.length,
        executionLevels: graphExecLevels
          .slice(0, 16)
          .map((lvl: any) => (Array.isArray(lvl) ? lvl.slice(0, 16).map(String) : [])),
        nodes: graphNodesRaw.slice(0, 32).map((n: any) => {
          const nid = String(n.id);
          const lvlIdx = graphExecLevels.findIndex((lvl: any) => Array.isArray(lvl) && lvl.includes(nid));
          const rawDeps = Array.isArray(n.dependencyIds) ? n.dependencyIds : Array.isArray(n.dependsOn) ? n.dependsOn : [];
          const mappedState: 'pending' | 'ready' | 'running' | 'completed' | 'cached' | 'invalidated' | 'failed' =
            n.state === 'cached_reused' || n.state === 'cached'
              ? 'cached'
              : n.state === 'ready' ||
                  n.state === 'running' ||
                  n.state === 'completed' ||
                  n.state === 'invalidated' ||
                  n.state === 'failed'
                ? n.state
                : 'pending';
          const rawLabel = n.label
            ? String(n.label)
            : `${String(n.type || nid).replace(/_/g, ' ')}${n.sceneId ? ` (${String(n.sceneId).slice(0, 8)})` : ''}`;
          const checksum =
            n.outputChecksum ??
            (n.outputRefs && typeof n.outputRefs === 'object' ? (n.outputRefs as any).checksum : null);
          return {
            id: nid,
            type: String(n.type || 'unknown'),
            label: rawLabel.slice(0, 120),
            level: Math.max(0, Math.min(16, Number(n.level ?? (lvlIdx >= 0 ? lvlIdx : 0)))),
            dependsOn: rawDeps.slice(0, 12).map(String),
            state: mappedState,
            cacheHit: Boolean(n.cacheHit || n.state === 'cached_reused' || n.state === 'cached'),
            outputChecksum: checksum ? String(checksum).slice(0, 160) : null,
          };
        }),
      }
    : null;

  const latestApproval = c.videoState?.approval ?? c.contextData?.latestApproval ?? null;
  const approvalStatus: 'draft' | 'approved' | 'superseded' =
    latestApproval?.approval_status === 'approved'
      ? 'approved'
      : latestApproval?.approval_status === 'superseded'
        ? 'superseded'
        : sb?.status === 'approved'
          ? 'approved'
          : 'draft';

  const rawRatio = String(hierarchy?.aspectRatio || params.aspectRatio || '9:16');
  const sbRatio: AspectRatio =
    rawRatio === '16:9' || rawRatio === '1:1' || rawRatio === '4:5' ? rawRatio : '9:16';

  const sceneTotal = mappedSequences.reduce((acc: number, q: any) => acc + q.scenes.length, 0);
  const sbRevNum = Number(rev?.revision_number ?? 0);
  const qaRawStatus = String((qaRep as any).status ?? 'PASS');
  const qaStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =
    qaRawStatus === 'WARNING' || qaRawStatus === 'NEEDS_REVISION' || qaRawStatus === 'BLOCKED'
      ? qaRawStatus
      : 'PASS';

  const actions: CreateStoryboardStudioPayload['actions'] = [];
  if (!sb) {
    actions.push({
      actionId: 'create_generate_storyboard',
      label: 'Generate Storyboard',
      params: pid ? { projectId: pid } : undefined,
      variant: 'primary',
    });
  } else {
    actions.push({
      actionId: 'create_generate_storyboard',
      label: 'Regenerate Storyboard',
      params: pid ? { projectId: pid } : undefined,
      variant: 'subtle',
    });
    actions.push({
      actionId: 'create_compile_graph',
      label: mappedGraph ? 'Recompile DAG Graph' : 'Compile Production Graph',
      params: pid ? { projectId: pid } : undefined,
      variant: mappedGraph ? 'secondary' : 'primary',
    });
    if (approvalStatus !== 'approved') {
      actions.push({
        actionId: 'create_storyboard_approve_full',
        label: 'Approve Storyboard & Lock Plan Hash',
        params: { storyboardId: String(sb.id) },
        variant: 'primary',
      });
    } else {
      actions.push({
        actionId: 'create_submit_render',
        label: 'Submit Deterministic Render',
        params: pid ? { projectId: pid } : undefined,
        variant: 'primary',
      });
    }
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-storyboard-${pid || 'studio'}`,
    type: 'create_storyboard_studio',
    revision: Math.max(1, params.revision ?? sbRevNum + (mappedGraph ? 1 : 0)),
    status: sb ? 'ready' : 'needs_input',
    title: sb
      ? `Storyboard Studio · ${sceneTotal} scenes · Rev #${sbRevNum}${approvalStatus === 'approved' ? ' (Approved)' : ''}`
      : 'Storyboard Studio · Ready to Generate',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      storyboardId: sb?.id ?? null,
      currentRevisionId: sb?.current_revision_id ?? null,
      approvedRevisionId: sb?.approved_revision_id ?? null,
      planRevisionId: c.videoState?.revision?.id ?? sb?.plan_revision_id ?? null,
      planHash: c.videoState?.revision?.content_hash ?? latestApproval?.plan_hash ?? null,
      approvalStatus,
      approvalId: latestApproval?.id ?? null,
      revisionNumber: sbRevNum,
      videoTitle: String(hierarchy?.videoTitle || params.projectTitle || 'Create Video').slice(0, 160),
      aspectRatio: sbRatio,
      totalDurationSec: Number(hierarchy?.totalDurationSec ?? 0),
      qaStatus,
      qaIssues: (Array.isArray((qaRep as any).issues) ? (qaRep as any).issues : [])
        .slice(0, 20)
        .map((x: any) => String(x).slice(0, 260)),
      lockedSceneIds: [...lockedSet].slice(0, 120),
      approvedSceneIds: [...approvedSet].slice(0, 120),
      prerequisites: {
        hasScript: Boolean(c.activeScriptRev ?? c.contextData?.latestScriptRevision),
        hasVoiceover: Boolean(c.voiceData?.sessions?.[0] ?? c.contextData?.latestVoiceover),
        hasVisualStyle: Boolean((c.assetsData?.styles?.length ?? 0) > 0 || c.contextData?.visualStyle),
      },
      sequences: mappedSequences,
      revisions: revs.slice(0, 12).map((r: any) => ({
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        editSource: String(r.edit_source ?? 'initial').slice(0, 40),
        changeSummary: String(r.change_summary ?? '').slice(0, 240),
        approvedAt: r.approved_at ? String(r.approved_at).slice(0, 64) : null,
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : null,
      })),
      diffFromPrevious: (Array.isArray(c.storyboardsData?.latestDiff) ? c.storyboardsData.latestDiff : [])
        .slice(0, 30)
        .map((d: any) => ({
          sceneId: String(d.sceneId),
          sceneTitle: String(d.sceneTitle || d.sceneId).slice(0, 160),
          kind: (d.kind === 'added' || d.kind === 'removed'
            ? d.kind
            : d.kind === 'modified' || d.kind === 'changed'
              ? 'changed'
              : 'unchanged') as 'added' | 'removed' | 'changed' | 'unchanged',
          summary: String(
            d.summary ||
              (Array.isArray(d.changes) ? d.changes.join('; ') : '') ||
              (d.kind === 'added' ? 'Added scene' : d.kind === 'removed' ? 'Removed scene' : 'Updated scene'),
          ).slice(0, 240),
        })),
      graph: mappedGraph,
      actions,
    },
  };
}

export function buildCreateRenderMonitorFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_render_monitor', CreateRenderMonitorPayload> {
  const pid = params.projectId || null;
  const c = params.createController;
  const mon = c.monitorData || {};
  const tel = mon.telemetry || {};
  const latestJob = mon.latestJob ?? c.renderJobs?.[0] ?? c.contextData?.latestRenderJob ?? null;
  const qaRaw = tel.qaReport || null;
  const strictQa = qaRaw?.strictQa || null;
  const jobStatus = String(tel.status || latestJob?.status || 'idle');
  const preflightOk = Boolean(c.preflightResult?.ok ?? c.preflightResult?.ready);

  const qaSummary: CreateRenderMonitorPayload['qaSummary'] = qaRaw
    ? {
        passed: Boolean(qaRaw.pass ?? qaRaw.passed ?? true),
        integratedLufs:
          typeof strictQa?.integratedLoudness === 'number'
            ? strictQa.integratedLoudness
            : typeof qaRaw?.loudness?.integratedLufs === 'number'
              ? qaRaw.loudness.integratedLufs
              : null,
        truePeakDbtp:
          typeof strictQa?.truePeak === 'number'
            ? strictQa.truePeak
            : typeof qaRaw?.loudness?.truePeakDb === 'number'
              ? qaRaw.loudness.truePeakDb
              : null,
        blackCount: Number(qaRaw?.blackFrames?.count ?? 0),
        freezeCount: Array.isArray(strictQa?.freezeIntervals)
          ? strictQa.freezeIntervals.length
          : Array.isArray(qaRaw?.freezeFrames?.intervals)
            ? qaRaw.freezeFrames.intervals.length
            : 0,
        outputChecksum: qaRaw.outputChecksum ? String(qaRaw.outputChecksum).slice(0, 160) : null,
        failures: (Array.isArray(strictQa?.failures) ? strictQa.failures : [])
          .slice(0, 15)
          .map((f: any) => String(f).slice(0, 240)),
      }
    : null;

  const actions: CreateRenderMonitorPayload['actions'] = [];
  actions.push({
    actionId: 'create_run_preflight',
    label: 'Run Render Preflight',
    params: pid ? { projectId: pid } : undefined,
    variant: 'secondary',
  });
  const planApproved = Boolean(
    c.videoState?.approval?.approval_status === 'approved' ||
      c.contextData?.latestApproval?.approval_status === 'approved',
  );
  if (mon.cloudWorkerConfigured && planApproved) {
    actions.push({
      actionId: 'create_submit_render',
      label: 'Start Deterministic Render',
      params: pid ? { projectId: pid } : undefined,
      variant: 'primary',
    });
  }
  if (mon.executionControls?.canCancel && latestJob?.id) {
    actions.push({
      actionId: 'create_cancel_render',
      label: 'Cancel Active Render',
      params: { jobId: String(latestJob.id) },
      variant: 'subtle',
    });
  }
  if (mon.executionControls?.canRetry && latestJob?.id) {
    actions.push({
      actionId: 'create_retry_render',
      label: 'Retry Failed / Cancelled Job',
      params: { jobId: String(latestJob.id) },
      variant: 'primary',
    });
  }
  actions.push({
    actionId: 'create_refresh_render_monitor',
    label: 'Refresh Telemetry',
    params: pid ? { projectId: pid } : undefined,
    variant: 'subtle',
  });

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-monitor-${pid || 'studio'}`,
    type: 'create_render_monitor',
    revision: Math.max(1, params.revision ?? Number(tel.progressPct ?? latestJob?.progress ?? 0) + (mon.events?.length ?? 0) + 1),
    status: jobStatus === 'failed' ? 'error' : !mon.cloudWorkerConfigured && !latestJob ? 'needs_input' : 'ready',
    title: latestJob
      ? `Render Monitor · ${jobStatus.toUpperCase()} (${Number(tel.progressPct ?? latestJob?.progress ?? 0)}%)`
      : `Render Monitor · ${preflightOk ? 'Preflight Ready' : 'Preflight Check'}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      latestJobId: latestJob?.id ? String(latestJob.id) : null,
      status: jobStatus,
      currentStage: String(tel.currentStage || latestJob?.stage || 'none').slice(0, 60),
      progressPct: Math.max(0, Math.min(100, Number(tel.progressPct ?? latestJob?.progress ?? 0))),
      retryCount: Math.max(0, Number(tel.retryCount ?? 0)),
      cacheHits: Math.max(0, Number(tel.cacheHits ?? 0)),
      cacheMisses: Math.max(0, Number(tel.cacheMisses ?? 0)),
      completedScenes: Math.max(0, Number(tel.completedScenes ?? 0)),
      runningScenes: Math.max(0, Number(tel.runningScenes ?? 0)),
      waitingScenes: Math.max(0, Number(tel.waitingScenes ?? 0)),
      failedScenes: Math.max(0, Number(tel.failedScenes ?? 0)),
      errorMessage: tel.errorMessage ? String(tel.errorMessage).slice(0, 400) : null,
      cloudWorkerConfigured: Boolean(mon.cloudWorkerConfigured),
      preflightOk,
      preflightBlockers: (Array.isArray(c.preflightResult?.blockers) ? c.preflightResult.blockers : [])
        .slice(0, 12)
        .map((b: any) => String(b).slice(0, 240)),
      executionControls: {
        canCancel: Boolean(mon.executionControls?.canCancel),
        canRetry: Boolean(mon.executionControls?.canRetry),
        canPause: false,
        canResume: false,
        pauseNote: String(
          mon.executionControls?.pauseNote ||
            'Worker executes atomic DAG stages; use Cancel or Retry.',
        ).slice(0, 260),
      },
      scenePreviews: (Array.isArray(mon.scenePreviews) ? mon.scenePreviews : [])
        .slice(0, 60)
        .map((sp: any) => ({
          sceneId: String(sp.sceneId),
          sceneOrder: Math.max(1, Number(sp.sceneOrder ?? 1)),
          title: String(sp.title || sp.sceneId).slice(0, 160),
          durationSec: Math.max(0, Number(sp.durationSec ?? 0)),
          state: String(sp.state || 'pending').slice(0, 40),
          cached: Boolean(sp.cached),
          thumbUrl: sp.thumbUrl ? String(sp.thumbUrl).slice(0, 320) : null,
          previewVideoUrl: sp.previewVideoUrl ? String(sp.previewVideoUrl).slice(0, 320) : null,
        })),
      events: (Array.isArray(mon.events) ? mon.events : [])
        .slice(-24)
        .map((ev: any) => ({
          id: String(ev.id),
          type: String(ev.type || 'step').slice(0, 40),
          message: String(ev.message || '').slice(0, 300),
          createdAt: ev.createdAt ? String(ev.createdAt).slice(0, 64) : null,
        })),
      history: (Array.isArray(mon.history) ? mon.history : [])
        .slice(0, 10)
        .map((h: any) => ({
          id: String(h.id),
          status: String(h.status || 'queued').slice(0, 40),
          progress: Math.max(0, Math.min(100, Number(h.progress ?? 0))),
          createdAt: h.created_at ? String(h.created_at).slice(0, 64) : null,
        })),
      qaSummary,
      actions,
    },
  };
}

export function buildCreateVideoPreviewFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_video_preview', CreateVideoPreviewPayload> | null {
  const pid = params.projectId || null;
  const mon = params.createController.monitorData || {};
  const mo = mon.mainOutput;
  if (!mo || !mo.jobId) return null;
  const qaRaw = mon.telemetry?.qaReport || {};
  const strictQa = qaRaw?.strictQa || {};
  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-preview-${pid || 'studio'}`,
    type: 'create_video_preview',
    revision: Math.max(1, params.revision ?? (mon.outputs?.length ?? 1) + 1),
    status: mo.qaPassed ? 'ready' : 'error',
    title: `Verified Video Preview · ${mo.width}x${mo.height} · ${Number(mo.durationSec ?? 0).toFixed(1)}s`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      jobId: String(mo.jobId),
      streamUrl: String(mo.streamUrl),
      durationSec: Math.max(0, Number(mo.durationSec ?? 0)),
      width: Math.max(64, Number(mo.width ?? 720)),
      height: Math.max(64, Number(mo.height ?? 1280)),
      codec: String(mo.codec || 'h264').slice(0, 40),
      sizeBytes: Math.max(0, Number(mo.sizeBytes ?? 0)),
      qaPassed: Boolean(mo.qaPassed),
      integratedLufs:
        typeof strictQa?.integratedLoudness === 'number'
          ? strictQa.integratedLoudness
          : typeof qaRaw?.loudness?.integratedLufs === 'number'
            ? qaRaw.loudness.integratedLufs
            : null,
      truePeakDbtp:
        typeof strictQa?.truePeak === 'number'
          ? strictQa.truePeak
          : typeof qaRaw?.loudness?.truePeakDb === 'number'
            ? qaRaw.loudness.truePeakDb
            : null,
      outputChecksum: qaRaw?.outputChecksum ? String(qaRaw.outputChecksum).slice(0, 160) : null,
      sceneMarkers: (Array.isArray(mon.scenePreviews) ? mon.scenePreviews : [])
        .slice(0, 60)
        .map((sp: any) => ({
          sceneId: String(sp.sceneId),
          sceneOrder: Math.max(1, Number(sp.sceneOrder ?? 1)),
          title: String(sp.title || sp.sceneId).slice(0, 160),
          durationSec: Math.max(0, Number(sp.durationSec ?? 0)),
          previewVideoUrl: sp.previewVideoUrl ? String(sp.previewVideoUrl).slice(0, 320) : null,
        })),
      actions: [
        {
          actionId: 'create_followup_prompt',
          label: 'Export Platform Variants (Shorts / Reels / TikTok)',
          params: { prompt: 'Export YouTube Shorts and Instagram Reels variants' },
          variant: 'primary',
        },
      ],
    },
  };
}

export function buildCreateTimelineEditorFromController(params: {
  projectId: string | null | undefined;
  aspectRatio?: AspectRatio;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_timeline_editor', CreateTimelineEditorPayload> {
  const pid = params.projectId || null;
  const c = params.createController;
  const activeTl = c.activeTimeline ?? null;
  const curRev = c.activeTimelineRev ?? null;
  const cursor = c.timelinesData?.activeCursor ?? null;
  const parseJ = <T>(raw: unknown, fb: T): T => {
    if (raw === null || raw === undefined) return fb;
    if (typeof raw !== 'string') return raw as T;
    try { return JSON.parse(raw) as T; } catch { return fb; }
  };
  const tracksRaw = parseJ<any[]>(curRev?.tracks_json, []);
  const clipsRaw = parseJ<any[]>(curRev?.clips_json, []);
  const groupsRaw = parseJ<any[]>(curRev?.groups_json, []);
  const markersRaw = parseJ<any[]>(curRev?.markers_json, []);
  const graph = c.compiledGraph;
  const gNodes: any[] = Array.isArray(graph?.nodes) ? graph.nodes : [];

  const actions: CreateTimelineEditorPayload['actions'] = [];
  if (!activeTl && pid) {
    actions.push({
      actionId: 'create_timeline_init',
      label: 'Initialize 8-Track Timeline',
      params: { projectId: pid },
      variant: 'primary',
    });
  } else if (activeTl) {
    if (cursor?.canUndo) {
      actions.push({
        actionId: 'create_timeline_undo',
        label: 'Undo Revision',
        params: { timelineId: String(activeTl.id) },
        variant: 'secondary',
      });
    }
    if (cursor?.canRedo) {
      actions.push({
        actionId: 'create_timeline_redo',
        label: 'Redo Revision',
        params: { timelineId: String(activeTl.id) },
        variant: 'secondary',
      });
    }
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-timeline-${pid || 'studio'}`,
    type: 'create_timeline_editor',
    revision: Math.max(1, params.revision ?? Number(curRev?.revision_number ?? 1)),
    status: activeTl ? 'ready' : 'needs_input',
    title: activeTl
      ? `Timeline Editor · Rev #${Number(curRev?.revision_number ?? 1)} (${tracksRaw.length} tracks · ${clipsRaw.length} clips)`
      : 'Multi-Track Timeline · Ready to Initialize',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      timelineId: activeTl?.id ? String(activeTl.id) : null,
      revisionId: curRev?.id ? String(curRev.id) : null,
      revisionNumber: Number(curRev?.revision_number ?? 0),
      aspectRatio: String(activeTl?.aspect_ratio || params.aspectRatio || '9:16'),
      resolution: String(activeTl?.resolution || '720x1280'),
      fps: Number(activeTl?.fps ?? 30),
      durationMs: Number(activeTl?.duration_ms ?? 0),
      canUndo: Boolean(cursor?.canUndo),
      canRedo: Boolean(cursor?.canRedo),
      redoCount: Number(cursor?.redoCount ?? 0),
      canInitialize: !activeTl && Boolean(c.activeStoryboardRev),
      tracks: tracksRaw.slice(0, 12).map((t, i) => ({
        id: String(t.id),
        category: (t.category === 'audio' || t.category === 'text' || t.category === 'effects' ? t.category : 'video') as 'video' | 'audio' | 'text' | 'effects',
        subType: String(t.subType || t.category || 'main').slice(0, 60),
        name: String(t.name || t.id).slice(0, 100),
        order: Number(t.order ?? i + 1),
        muted: Boolean(t.muted),
        locked: Boolean(t.locked),
        visible: t.visible !== false,
      })),
      clips: clipsRaw.slice(0, 80).map((cl) => ({
        id: String(cl.id),
        trackId: String(cl.trackId),
        sceneId: cl.sceneId ? String(cl.sceneId) : null,
        assetId: cl.assetId ? String(cl.assetId) : null,
        label: String(cl.label || 'Clip').slice(0, 140),
        kind: (cl.kind === 'audio' || cl.kind === 'text' || cl.kind === 'effect' ? cl.kind : 'video') as 'video' | 'audio' | 'text' | 'effect',
        startMs: Math.max(0, Math.round(Number(cl.startMs ?? 0))),
        endMs: Math.max(0, Math.round(Number(cl.endMs ?? 0))),
        groupId: cl.groupId ? String(cl.groupId) : null,
        keyframesCount: Array.isArray(cl.keyframes) ? cl.keyframes.length : 0,
        warmth: typeof cl.properties?.warmth === 'number' ? cl.properties.warmth : null,
        scale: typeof cl.properties?.scale === 'number' ? cl.properties.scale : null,
        opacity: typeof cl.properties?.opacity === 'number' ? cl.properties.opacity : null,
        volume: typeof cl.properties?.volume === 'number' ? cl.properties.volume : null,
        muted: typeof cl.properties?.muted === 'boolean' ? cl.properties.muted : undefined,
        transitionType: cl.properties?.transitionType ? String(cl.properties.transitionType).slice(0, 40) : null,
        transitionDurationMs: typeof cl.properties?.durationMs === 'number' ? Math.round(cl.properties.durationMs) : null,
        captionText: typeof cl.properties?.text === 'string' ? cl.properties.text.slice(0, 240) : null,
        zIndex: typeof cl.properties?.zIndex === 'number' ? Math.round(cl.properties.zIndex) : null,
      })),
      groups: groupsRaw.slice(0, 24).map((g) => ({
        id: String(g.id),
        name: String(g.name || g.id).slice(0, 100),
        clipIds: Array.isArray(g.clipIds) ? g.clipIds.slice(0, 40).map(String) : [],
      })),
      markers: markersRaw.slice(0, 40).map((m) => ({
        id: String(m.id),
        timeMs: Math.max(0, Math.round(Number(m.timeMs ?? 0))),
        label: String(m.label || 'Marker').slice(0, 100),
        color: m.color ? String(m.color).slice(0, 24) : null,
      })),
      revisions: (c.timelinesData?.revisions || []).slice(0, 16).map((r) => ({
        id: String(r.id),
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        editSource: String(r.edit_source || 'manual_edit').slice(0, 40),
        summary: String(r.summary || '').slice(0, 240),
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : null,
      })),
      selectiveGraph: graph
        ? {
            graphId: String(graph.id || graph.graphId || ''),
            status: String(graph.status || 'compiled').slice(0, 40),
            cacheHits: gNodes.filter((n) => n.state === 'cached_reused').length,
            totalNodes: gNodes.length,
            unchangedNodeIds: gNodes.filter((n) => n.state === 'cached_reused').map((n) => String(n.id)),
            regeneratedNodeIds: gNodes.filter((n) => n.state !== 'cached_reused').map((n) => String(n.id)),
          }
        : null,
      actions,
    },
  };
}

export function buildCreateExportHubFromController(params: {
  projectId: string | null | undefined;
  createController: CreateWorkspaceController;
  revision?: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'create_export_hub', CreateExportHubPayload> {
  const pid = params.projectId || null;
  const c = params.createController;
  const exList = Array.isArray(c.exportsData?.exports) ? c.exportsData.exports : [];
  const plats = Array.isArray(c.exportsData?.platforms) ? c.exportsData.platforms : [];
  const hasVerifiedRender = Boolean(c.monitorData?.mainOutput?.jobId || c.renderJobs?.some((j: any) => j.status === 'completed'));

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-create-exports-${pid || 'studio'}`,
    type: 'create_export_hub',
    revision: Math.max(1, params.revision ?? exList.length + 1),
    status: exList.some((e) => e.status === 'failed') ? 'error' : 'ready',
    title: `9-Platform Export Hub · ${exList.length} variant(s)`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: pid,
      hasVerifiedRender,
      latestRenderJobId: c.monitorData?.latestJob?.id ?? c.renderJobs?.[0]?.id ?? null,
      timelineRevisionId: c.activeTimeline?.current_revision_id ?? null,
      platforms: plats.slice(0, 9).map((p: any) => ({
        platform: String(p.platform),
        configVersion: String(p.configVersion || '2026.1'),
        aspectRatio: String(p.aspectRatio || '9:16'),
        resolution: String(p.resolution || '1080x1920'),
        maxDurationSec: Number(p.maxDurationSec ?? 180),
        cropStrategy: String(p.cropStrategy || 'smart_center'),
        titleSafeZone: {
          topPct: Number(p.titleSafeZone?.topPct ?? 8),
          bottomPct: Number(p.titleSafeZone?.bottomPct ?? 16),
          leftPct: Number(p.titleSafeZone?.leftPct ?? 6),
          rightPct: Number(p.titleSafeZone?.rightPct ?? 6),
        },
        captionPlacement: {
          anchor: String(p.captionPlacement?.anchor || 'bottom_safe'),
          maxWidthPct: Number(p.captionPlacement?.maxWidthPct ?? 80),
        },
      })),
      exports: exList.slice(0, 30).map((ex: any) => ({
        id: String(ex.id),
        platform: String(ex.platform),
        configVersion: String(ex.configVersion || ex.config_version || '2026.1'),
        aspectRatio: String(ex.aspectRatio || ex.aspect_ratio || '9:16'),
        resolution: String(ex.resolution || '1080x1920'),
        cropStrategy: String(ex.cropStrategy || ex.crop_strategy || 'smart_center'),
        status: String(ex.status || 'queued'),
        outputAssetId: ex.outputAssetId ?? ex.output_asset_id ?? null,
        outputChecksum: ex.outputChecksum ?? ex.output_checksum ?? null,
        downloadUrl: ex.downloadUrl ? String(ex.downloadUrl).slice(0, 400) : null,
        streamUrl: ex.streamUrl ? String(ex.streamUrl).slice(0, 320) : null,
        qaPassed:
          typeof ex.qaReport?.passed === 'boolean'
            ? ex.qaReport.passed
            : typeof ex.qaReport?.pass === 'boolean'
              ? ex.qaReport.pass
              : null,
        errorMessage: ex.errorMessage ? String(ex.errorMessage).slice(0, 320) : null,
        createdAt: ex.created_at ? String(ex.created_at).slice(0, 64) : null,
      })),
      note: 'Verified non-stretched MP4 downloads only. Social platform OAuth publishing is separate.',
    },
  };
}
