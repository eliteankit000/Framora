import { useCallback, useEffect, useState } from 'react';
import {
  api,
  createModeApi,
  workspaceApi,
  parseJsonSafe,
  type CreateModeCapabilities,
} from '../../../lib/api';
import { createStudioApi } from '../../../lib/create-mode-api';

export interface UseCreateWorkspaceOptions {
  projectId?: string;
  conversationId?: string;
  enabled?: boolean;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export function useCreateWorkspace({
  projectId,
  conversationId,
  enabled = true,
  onToast,
}: UseCreateWorkspaceOptions) {
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<CreateModeCapabilities | null>(null);
  const [contextData, setContextData] = useState<any>(null);
  const [brandProfiles, setBrandProfiles] = useState<any[]>([]);
  const [suggestedNiches, setSuggestedNiches] = useState<string[]>([]);
  const [selectedBrandDetail, setSelectedBrandDetail] = useState<{
    profile: any;
    revisions: any[];
    sources: any[];
  } | null>(null);
  const [researchData, setResearchData] = useState<{ runs: any[]; ideas: any[] }>({ runs: [], ideas: [] });
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [writingStylesData, setWritingStylesData] = useState<{
    catalog: any[];
    durationPresets: any[];
    profiles: any[];
  }>({ catalog: [], durationPresets: [], profiles: [] });
  const [activeCalibration, setActiveCalibration] = useState<any | null>(null);
  const [scriptsData, setScriptsData] = useState<{ scripts: any[]; revisions: any[]; approvals: any[] }>({
    scripts: [],
    revisions: [],
    approvals: [],
  });
  const [scriptDiffPreview, setScriptDiffPreview] = useState<any[] | null>(null);
  const [voiceModels, setVoiceModels] = useState<any[]>([]);
  const [voiceData, setVoiceData] = useState<{
    configured: boolean;
    message?: string;
    voices: any[];
    sessions: any[];
    voiceoverAssets?: any[];
  }>({
    configured: false,
    voices: [],
    sessions: [],
    voiceoverAssets: [],
  });
  const [lastVoiceAudition, setLastVoiceAudition] = useState<any | null>(null);
  const [assetsData, setAssetsData] = useState<{
    assets: any[];
    categoryCounts?: Record<string, number>;
    categories?: string[];
    characters: any[];
    styles: any[];
  }>({
    assets: [],
    categoryCounts: {},
    categories: [],
    characters: [],
    styles: [],
  });
  const [continuityReports, setContinuityReports] = useState<Record<string, any>>({});
  const [storyboardsData, setStoryboardsData] = useState<{
    storyboards: any[];
    revisions: any[];
    graphs?: any[];
    latestGraph?: any;
    latestDiff?: any[];
  }>({
    storyboards: [],
    revisions: [],
  });
  const [compiledGraph, setCompiledGraph] = useState<any>(null);
  const [timelinesData, setTimelinesData] = useState<{ timelines: any[]; revisions: any[]; activeCursor?: any }>({
    timelines: [],
    revisions: [],
    activeCursor: null,
  });
  const [videoState, setVideoState] = useState<{ videoProject: any; plan: any; revision: any; approval: any } | null>(null);
  const [latestPlan, setLatestPlan] = useState<any>(null);
  const [monitorData, setMonitorData] = useState<any>(null);
  const [exportsData, setExportsData] = useState<{ exports: any[]; platforms: any[] }>({ exports: [], platforms: [] });
  const [preflightResult, setPreflightResult] = useState<any>(null);
  const [renderJobs, setRenderJobs] = useState<any[]>([]);

  const loadBrandDetail = useCallback(async (brandId: string) => {
    if (!brandId) {
      setSelectedBrandDetail(null);
      return;
    }
    try {
      const detail = await createStudioApi.getBrandProfile(brandId);
      setSelectedBrandDetail(detail);
    } catch {
      // ignore stale brand lookup
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const [
        capsRes,
        ctxRes,
        brandsRes,
        resRes,
        campRes,
        wsRes,
        vmRes,
        charsRes,
        stylesRes,
        platformsRes,
      ] = await Promise.allSettled([
        createModeApi.getCapabilities(),
        createModeApi.getContext(projectId || null),
        createStudioApi.listBrandProfiles(),
        createStudioApi.listResearch(),
        createStudioApi.listCampaigns(projectId || undefined),
        createStudioApi.listWritingStyles(),
        createStudioApi.getVoiceModels(),
        createStudioApi.listCharacters(),
        createStudioApi.listVisualStyles(),
        createStudioApi.listPlatformSpecs(),
      ]);

      if (capsRes.status === 'fulfilled') setCapabilities(capsRes.value);
      if (ctxRes.status === 'fulfilled') setContextData(ctxRes.value.context);
      if (brandsRes.status === 'fulfilled') {
        const profiles = brandsRes.value.profiles || [];
        setBrandProfiles(profiles);
        setSuggestedNiches(brandsRes.value.suggestedNiches || []);
        const currentSelectedId = selectedBrandDetail?.profile?.id;
        const targetId = profiles.some((p: any) => p.id === currentSelectedId)
          ? currentSelectedId
          : profiles[0]?.id;
        if (targetId) void loadBrandDetail(targetId);
      }
      if (resRes.status === 'fulfilled') {
        setResearchData({ runs: resRes.value.runs || [], ideas: resRes.value.ideas || [] });
      }
      if (campRes.status === 'fulfilled') setCampaigns(campRes.value.campaigns || []);
      if (wsRes.status === 'fulfilled') setWritingStylesData(wsRes.value);
      if (vmRes.status === 'fulfilled') setVoiceModels(vmRes.value.models || []);

      const baseAssets: any[] = [];
      const characters = charsRes.status === 'fulfilled' ? charsRes.value.characters || [] : [];
      const styles = stylesRes.status === 'fulfilled' ? stylesRes.value.profiles || [] : [];
      const platforms = platformsRes.status === 'fulfilled' ? platformsRes.value.platforms || [] : [];

      if (projectId) {
        const [scRes, vVoicesRes, vSessRes, aRes, sbRes, tlRes, vidRes, monRes, exRes, jobsRes] = await Promise.allSettled([
          createStudioApi.listScripts(projectId),
          createStudioApi.listVoices(),
          createStudioApi.listVoiceoverSessions(projectId),
          createStudioApi.listAssets(projectId),
          createStudioApi.listStoryboards(projectId),
          createStudioApi.listTimelines(projectId),
          api.get<{ videoProject: any; plan: any; revision: any; approval: any }>(`/api/projects/${encodeURIComponent(projectId)}/video`),
          createStudioApi.getRenderMonitor(projectId),
          createStudioApi.listExports(projectId),
          api.get<{ jobs: any[] }>('/api/render-jobs'),
        ]);

        if (scRes.status === 'fulfilled') setScriptsData(scRes.value);
        setVoiceData({
          configured: vVoicesRes.status === 'fulfilled' ? Boolean(vVoicesRes.value.configured) : false,
          message: vVoicesRes.status === 'fulfilled' ? vVoicesRes.value.message : undefined,
          voices: vVoicesRes.status === 'fulfilled' ? vVoicesRes.value.voices || [] : [],
          sessions: vSessRes.status === 'fulfilled' ? vSessRes.value.sessions || [] : [],
          voiceoverAssets: vSessRes.status === 'fulfilled' ? vSessRes.value.voiceoverAssets || [] : [],
        });
        setAssetsData({
          assets: aRes.status === 'fulfilled' ? aRes.value.assets || [] : baseAssets,
          categoryCounts: aRes.status === 'fulfilled' ? aRes.value.categoryCounts || {} : {},
          categories: aRes.status === 'fulfilled' ? aRes.value.categories || [] : [],
          characters,
          styles,
        });
        if (sbRes.status === 'fulfilled') {
          setStoryboardsData(sbRes.value);
          if (sbRes.value.latestGraph) {
            setCompiledGraph(sbRes.value.latestGraph);
          }
        }
        if (tlRes.status === 'fulfilled') setTimelinesData(tlRes.value);
        if (vidRes.status === 'fulfilled') setVideoState(vidRes.value);
        if (monRes.status === 'fulfilled') setMonitorData(monRes.value);
        setExportsData({
          exports: exRes.status === 'fulfilled' ? exRes.value.exports || [] : [],
          platforms,
        });
        if (jobsRes.status === 'fulfilled') {
          setRenderJobs((jobsRes.value.jobs || []).filter((j: any) => j.project_id === projectId));
        }
      } else {
        setAssetsData({ assets: baseAssets, characters, styles });
        setExportsData({ exports: [], platforms });
      }

      if (conversationId) {
        workspaceApi.listPlans(conversationId).then((r) => setLatestPlan(r?.plans?.[0] || null)).catch(() => {});
      }
    } finally {
      setLoading(false);
    }
  }, [conversationId, enabled, loadBrandDetail, projectId, selectedBrandDetail?.profile?.id]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  const activeScript = scriptsData.scripts[0] || null;
  const activeScriptRev = activeScript
    ? scriptsData.revisions.find((r) => r.script_id === activeScript.id && r.id === activeScript.current_revision_id) ||
      scriptsData.revisions.find((r) => r.script_id === activeScript.id) ||
      scriptsData.revisions[0] ||
      null
    : null;

  const activeStoryboard = storyboardsData.storyboards[0] || null;
  const activeStoryboardRev = activeStoryboard
    ? storyboardsData.revisions.find((r) => r.id === activeStoryboard.current_revision_id) ||
      storyboardsData.revisions[0] ||
      null
    : null;
  const storyboardHierarchy = parseJsonSafe<any>(activeStoryboardRev?.hierarchy_json, null);

  const activeTimeline = timelinesData.timelines[0] || null;
  const activeTimelineRev = activeTimeline
    ? timelinesData.revisions.find((r) => r.id === activeTimeline.current_revision_id) ||
      timelinesData.revisions[0] ||
      null
    : null;
  const timelineTracks = parseJsonSafe<any[]>(activeTimelineRev?.tracks_json, []);
  const timelineClips = parseJsonSafe<any[]>(activeTimelineRev?.clips_json, []);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
      await refresh();
    } catch (err: any) {
      onToast?.('Action failed', err?.message || 'Unable to complete request', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const createBrandProfile = (data: { name: string; industry?: string; niche?: string; customNiche?: string }) =>
    runAction('brand-create', async () => {
      const res = await createStudioApi.createBrandProfile(data);
      await loadBrandDetail(res.profileId);
      onToast?.('Brand profile created', `${data.name} saved.`);
    });

  const addBrandSource = (
    brandId: string,
    sourceUrlOrOpts: string,
    title?: string,
    opts?: { category?: string; assetId?: string },
  ) =>
    runAction('brand-source', async () => {
      const category = opts?.category || (opts?.assetId ? 'brand_doc' : 'website_url');
      const trimmedUrl = sourceUrlOrOpts.trim();
      const out = await createStudioApi.addBrandSource(brandId, {
        category,
        title: title?.trim() || trimmedUrl || 'Brand source',
        projectId: projectId || null,
        ...(opts?.assetId ? { assetId: opts.assetId } : { sourceUrl: trimmedUrl }),
      });
      await loadBrandDetail(brandId);
      onToast?.('Brand source attached', `Extraction status: ${out.extractionStatus}`);
    });

  const removeBrandSource = (brandId: string, sourceId: string) =>
    runAction('brand-source-del', async () => {
      await createStudioApi.removeBrandSource(brandId, sourceId);
      await loadBrandDetail(brandId);
      onToast?.('Brand source removed', 'Source unlinked from brand profile.');
    });

  const analyzeBrandSources = (brandId: string) =>
    runAction('brand-analyze', async () => {
      await createStudioApi.analyzeBrandSources(brandId, projectId || null);
      await loadBrandDetail(brandId);
      onToast?.('Brand sources analyzed', 'Suggestions generated with citations.');
    });

  const brandFieldDecision = (
    brandId: string,
    revisionId: string,
    fieldPath: string,
    decision: 'verify' | 'reject' | 'edit',
    value?: unknown,
  ) =>
    runAction('brand-field-decision', async () => {
      await createStudioApi.brandFieldDecision(brandId, revisionId, { fieldPath, decision, value });
      await loadBrandDetail(brandId);
      onToast?.('Brand revision updated', `Marked "${fieldPath}" (${decision}) cleanly.`);
    });

  const restoreBrandRevision = (brandId: string, restoreFromRevisionId: string) =>
    runAction('brand-restore', async () => {
      await createStudioApi.addBrandRevision(brandId, { restoreFromRevisionId });
      await loadBrandDetail(brandId);
      onToast?.('Brand revision restored', 'Restored snapshot into a new editable draft revision.');
    });

  const approveBrandProfile = (brandId: string, revisionId: string, contentHash: string) =>
    runAction('brand-approve', async () => {
      await createStudioApi.approveBrandProfile(brandId, revisionId, contentHash);
      await loadBrandDetail(brandId);
      onToast?.('Brand profile approved', 'Exact revision hash locked.');
    });

  const runResearch = (
    query: string,
    niche?: string,
    opts?: { country?: string; language?: string; platform?: string; dateWindow?: string; requestedCount?: number; enableNetworkSignals?: boolean },
  ) =>
    runAction('research-run', async () => {
      await createStudioApi.runResearch({
        projectId: projectId || null,
        query,
        niche,
        country: opts?.country,
        language: opts?.language,
        platform: opts?.platform,
        dateWindow: opts?.dateWindow,
        requestedCount: opts?.requestedCount ?? 8,
        enableNetworkSignals: opts?.enableNetworkSignals,
      });
      onToast?.('Research completed', 'Ranked topic ideas ready.');
    });

  const updateIdeaStatus = (ideaId: string, status: string, calendarDate?: string | null) =>
    runAction(`idea-${ideaId}`, async () => {
      await createStudioApi.updateIdea(ideaId, {
        status,
        ...(calendarDate !== undefined ? { calendarDate } : {}),
      });
      onToast?.('Idea updated', `Marked ${status}.`);
    });

  const scheduleIdeaCalendar = (ideaId: string, calendarDate: string | null) =>
    runAction(`idea-cal-${ideaId}`, async () => {
      await createStudioApi.updateIdea(ideaId, { calendarDate });
      onToast?.('Calendar updated', calendarDate ? `Scheduled for ${calendarDate}.` : 'Cleared calendar date.');
    });

  const reangleIdea = (ideaId: string, prompt?: string) =>
    runAction(`idea-reangle-${ideaId}`, async () => {
      await createStudioApi.reangleIdea(ideaId, prompt);
      onToast?.('Alternative angle generated', 'Updated idea angle & hook without losing evidence.');
    });

  const createCampaignBrief = (data: {
    title: string;
    objective?: string;
    niche?: string;
    targetAudience?: string;
    primaryPlatform?: string;
    aspectRatio?: string;
    language?: string;
    writingDirection?: string;
    visualDirection?: string;
    durationTargetSec?: number;
  }) =>
    runAction('campaign-create', async () => {
      await createStudioApi.createCampaign({ ...data, projectId: projectId || null });
      onToast?.('Campaign brief saved', data.title);
    });

  const updateCampaignBrief = (campaignId: string, data: Record<string, unknown>) =>
    runAction(`campaign-upd-${campaignId}`, async () => {
      await createStudioApi.updateCampaign(campaignId, data);
      onToast?.('Campaign brief updated', 'Saved campaign direction.');
    });

  const saveWritingStyleProfile = (data: {
    name: string;
    baseStyle: string;
    isHybrid?: boolean;
    hybridComponents?: string[];
    customDirection?: string;
    referenceText?: string;
  }) =>
    runAction('ws-save', async () => {
      const res = await createStudioApi.createWritingStyle(data);
      const notice = (res as any)?.analysis?.copyrightNotice || 'Writing style saved cleanly.';
      onToast?.('Writing style activated', notice);
    });

  const calibrateDuration = (data: {
    language?: string;
    targetDurationSec?: number;
    targetWordCount?: number;
    narrationStyle?: string;
    pauseIntensity?: 'tight' | 'balanced' | 'dramatic';
  }) =>
    runAction('ws-calibrate', async () => {
      const res = await createStudioApi.calibrateLength(data);
      setActiveCalibration(res);
      onToast?.(
        'Duration calibrated',
        `Target ${res.targetWordCount} words @ ${res.expectedWpm} WPM (~${res.targetDurationSec}s estimate).`,
      );
    });

  const generateScript = (
    prompt: string,
    opts?: { targetWordCount?: number; writingDirection?: string; targetDurationSec?: number },
  ) =>
    runAction('gen-script', async () => {
      if (!projectId) throw new Error('Select a project first');
      await createStudioApi.generateScript({
        projectId,
        topic: prompt,
        prompt,
        writingStyleId: writingStylesData.profiles?.[0]?.id || undefined,
        writingDirection: opts?.writingDirection || 'educational_explainer',
        targetDurationSec: opts?.targetDurationSec ?? activeCalibration?.targetDurationSec ?? 60,
        targetWordCount: opts?.targetWordCount ?? activeCalibration?.targetWordCount,
      });
      onToast?.('Script revision generated', 'Review WPM calibration, 6-dimension QA, and approve when ready.');
    });

  const saveScriptSegments = (
    segments: any[],
    opts?: {
      scriptId?: string;
      lockedSegmentIds?: string[];
      restoreFromRevisionId?: string;
      editSource?: 'manual_edit' | 'composer_patch' | 'restore';
      editSummary?: string;
    },
  ) =>
    runAction('save-script-segs', async () => {
      const sid = opts?.scriptId || activeScript?.id;
      if (!sid) throw new Error('No script selected');
      await createStudioApi.addScriptRevision(sid, {
        ...(opts?.restoreFromRevisionId
          ? { restoreFromRevisionId: opts.restoreFromRevisionId, editSource: 'restore' }
          : { segments, lockedSegmentIds: opts?.lockedSegmentIds, editSource: opts?.editSource || 'manual_edit' }),
        editSummary: opts?.editSummary || 'Manual segment revision in Create Workspace',
      });
      onToast?.('Script revision saved', 'Created new immutable script revision.');
    });

  const composerEditScriptWithTargets = (
    scriptId: string,
    data: { instruction: string; selectedSegmentIds?: string[]; apply?: boolean },
  ) =>
    runAction('composer-script-edit', async () => {
      const out = await createStudioApi.composerEditScript(scriptId, data);
      if (data.apply === false) {
        setScriptDiffPreview(out.previewDiff || []);
        onToast?.('Script diff preview ready', 'Review proposed changes before applying.');
      } else {
        setScriptDiffPreview(null);
        onToast?.('AI script rewrite applied', 'Committed new revision preserving locked paragraphs.');
      }
    });

  const previewScriptDiff = (instruction: string) =>
    runAction('preview-script-diff', async () => {
      if (!activeScript) throw new Error('No script selected');
      const res = await createStudioApi.composerEditScript(activeScript.id, {
        instruction,
        apply: false,
      });
      setScriptDiffPreview(res.proposedChanges || res.diff || [res]);
      onToast?.('Script diff preview ready', 'Review changes before committing.');
    });

  const applyScriptDiff = (instruction: string) =>
    runAction('apply-script-diff', async () => {
      if (!activeScript) throw new Error('No script selected');
      await createStudioApi.composerEditScript(activeScript.id, {
        instruction,
        apply: true,
      });
      setScriptDiffPreview(null);
      onToast?.('Script changes applied', 'New script revision committed.');
    });

  const approveActiveScript = () =>
    runAction('approve-script', async () => {
      if (!activeScript || !activeScriptRev) throw new Error('No script revision to approve');
      await createStudioApi.approveScript(activeScript.id, {
        revisionId: activeScriptRev.id,
        contentHash: activeScriptRev.content_hash,
      });
      onToast?.('Script revision approved', `Hash locked: ${String(activeScriptRev.content_hash || '').slice(0, 10)}`);
    });

  const createVoiceoverSession = (
    voiceIdOrData:
      | string
      | {
          projectId?: string | null;
          scriptId?: string;
          scriptRevisionId?: string;
          provider?: 'elevenlabs' | 'uploaded' | 'custom';
          voiceId?: string;
          voiceName?: string;
          modelId?: string;
          settings?: Record<string, unknown>;
          globalDelivery?: string;
          pronunciationDict?: Array<{ term: string; spokenAs: string }>;
          cloningPermissionConfirmed?: boolean;
        },
    modelId?: string,
  ) =>
    runAction('vo-create', async () => {
      if (!projectId) throw new Error('Select a project first');
      if (typeof voiceIdOrData === 'string') {
        await createStudioApi.createVoiceoverSession({
          projectId,
          scriptId: activeScript?.id || '',
          scriptRevisionId: activeScriptRev?.id || '',
          voiceId: voiceIdOrData,
          modelId,
        });
      } else {
        await createStudioApi.createVoiceoverSession({
          projectId: voiceIdOrData.projectId || projectId,
          scriptId: voiceIdOrData.scriptId || activeScript?.id || '',
          scriptRevisionId: voiceIdOrData.scriptRevisionId || activeScriptRev?.id || '',
          provider: voiceIdOrData.provider,
          voiceId: voiceIdOrData.voiceId,
          voiceName: voiceIdOrData.voiceName,
          modelId: voiceIdOrData.modelId || modelId,
          settings: voiceIdOrData.settings,
          globalDelivery: voiceIdOrData.globalDelivery,
          pronunciationDict: voiceIdOrData.pronunciationDict,
          cloningPermissionConfirmed: voiceIdOrData.cloningPermissionConfirmed,
        });
      }
      onToast?.('Voiceover session created', 'Ready for segment synthesis.');
    });

  const updateVoiceoverSession = (sessionId: string, data: Record<string, unknown>) =>
    runAction(`vo-upd-${sessionId}`, async () => {
      await createStudioApi.updateVoiceoverSession(sessionId, data);
      onToast?.('Voiceover settings updated', 'Saved model, pronunciation, or timing changes.');
    });

  const auditionVoice = (data: {
    projectId?: string | null;
    voiceId: string;
    modelId?: string;
    sampleText: string;
    totalScriptWordCount?: number;
    settings?: Record<string, unknown>;
  }) =>
    runAction(`vo-audition-${data.voiceId}`, async () => {
      const res = await createStudioApi.auditionVoice({ ...data, projectId: data.projectId || projectId || null });
      setLastVoiceAudition(res);
      onToast?.('Voice audition complete', res.note || `Sample ${res.measuredSampleSec}s`);
    });

  const synthesizeVoiceoverSegment = (
    sessionId: string,
    segmentId: string,
    data: Record<string, unknown>,
  ) =>
    runAction(`vo-synth-${segmentId}`, async () => {
      await createStudioApi.synthesizeVoiceoverSegment(sessionId, segmentId, data);
      onToast?.('Segment synthesized', 'Audio QA & word timing alignment updated.');
    });

  const synthesizeAllVoiceoverSegments = (sessionId: string) =>
    runAction(`vo-synth-all-${sessionId}`, async () => {
      const res = await createStudioApi.synthesizeAllVoiceoverSegments(sessionId);
      onToast?.('Voiceover segments ready', `Processed ${res.synthesizedCount ?? 0} pending segment(s).`);
    });

  const realignAndStitchVoiceover = (sessionId: string) =>
    runAction(`vo-stitch-${sessionId}`, async () => {
      const res = await createStudioApi.stitchVoiceover(sessionId);
      onToast?.('Voiceover stitched & aligned', `Total duration ${Number(res.totalDurationSec ?? 0).toFixed(1)}s`);
    });

  const approveVoiceoverSession = (sessionId: string, contentHash: string) =>
    runAction(`vo-approve-${sessionId}`, async () => {
      await createStudioApi.approveVoiceover(sessionId, contentHash);
      onToast?.('Voiceover approved', `Locked revision hash ${contentHash.slice(0, 10)}.`);
    });

  const createVisualStyle = (data: {
    projectId?: string | null;
    name: string;
    description?: string;
    applicationMode?: 'faithful' | 'enhanced_cinematic' | 'original_framora';
    sourceAssetIds?: string[];
    rightsConfirmed?: boolean;
    colorPalette?: string;
    mood?: string;
  }) =>
    runAction('visual-create', async () => {
      await createStudioApi.createVisualStyle({
        projectId: data.projectId ?? projectId ?? null,
        name: data.name,
        description: data.description || data.mood || undefined,
        applicationMode: data.applicationMode || 'enhanced_cinematic',
        sourceAssetIds: data.sourceAssetIds || [],
        rightsConfirmed: Boolean(data.rightsConfirmed),
      });
      onToast?.('Visual style analyzed', data.name);
    });

  const updateVisualStyle = (id: string, data: Record<string, unknown>) =>
    runAction(`visual-upd-${id}`, async () => {
      await createStudioApi.updateVisualStyle(id, data);
      onToast?.('Visual style revision saved', 'Created new immutable profile revision.');
    });

  const importVisualStyleFromRe = (data: {
    projectId?: string | null;
    reStyleProfileId: string;
    applicationMode?: 'faithful' | 'enhanced_cinematic' | 'original_framora';
    rightsConfirmed: boolean;
  }) =>
    runAction('visual-import-re', async () => {
      await createStudioApi.importVisualStyleFromRe({
        ...data,
        projectId: data.projectId ?? projectId ?? null,
      });
      onToast?.('RE style bridged', 'Imported Reverse Engineering style into Visual Style Profile.');
    });

  const approveVisualStyle = (id: string, contentHash?: string) =>
    runAction(`visual-approve-${id}`, async () => {
      await createStudioApi.approveVisualStyle(id, contentHash);
      onToast?.('Visual style approved', contentHash ? `Locked hash ${contentHash.slice(0, 10)}` : 'Profile approved.');
    });

  const updateAssetMetadata = (assetId: string, data: Record<string, unknown>) =>
    runAction(`asset-meta-${assetId}`, async () => {
      await createStudioApi.updateAssetMetadata(assetId, data);
      onToast?.('Asset metadata updated', 'Saved category, rights, or archive state.');
    });

  const verifyAssetChecksum = (assetId: string) =>
    runAction(`asset-chk-${assetId}`, async () => {
      const res = await createStudioApi.verifyAssetChecksum(assetId);
      onToast?.(
        res.verified ? 'Checksum verified' : 'Checksum mismatch',
        res.verified ? `SHA-256 matched (${String(res.computedChecksum || '').slice(0, 10)})` : res.reason || 'Mismatch',
        res.verified ? 'success' : 'error',
      );
    });

  const upsertCharacter = (data: Record<string, unknown>) =>
    runAction('char-upsert', async () => {
      await createStudioApi.upsertCharacter({
        projectId: (data.projectId as string) ?? projectId ?? null,
        ...data,
        appearance:
          data.appearance && typeof data.appearance === 'object'
            ? data.appearance
            : { summary: String(data.appearanceSummary || data.appearanceNotes || 'Clean vector 2D design') },
        proportions:
          data.proportions && typeof data.proportions === 'object'
            ? data.proportions
            : { ratio: String(data.proportionsSummary || 'balanced') },
        clothing:
          data.clothing && typeof data.clothing === 'object'
            ? data.clothing
            : { outfit: String(data.clothingSummary || 'standard') },
        colors:
          data.colors && typeof data.colors === 'object'
            ? data.colors
            : { palette: Array.isArray(data.paletteHexes) ? data.paletteHexes : ['#D97757', '#18181B'] },
        animationConstraints:
          data.animationConstraints && typeof data.animationConstraints === 'object'
            ? data.animationConstraints
            : {
                maxRotationDeg: typeof data.maxRotationDeg === 'number' ? data.maxRotationDeg : 15,
                preserveSilhouette: data.preserveSilhouette !== false,
              },
      });
      onToast?.('Character profile saved', String(data.name || 'Character'));
    });

  const checkCharacterContinuity = (characterId: string) =>
    runAction(`char-cont-${characterId}`, async () => {
      const rep = await createStudioApi.checkCharacterContinuity(characterId);
      setContinuityReports((prev) => ({ ...prev, [characterId]: rep }));
      onToast?.(`Continuity: ${rep.status}`, `${rep.issues?.length ?? 0} finding(s) reported.`);
    });

  const approveCharacter = (characterId: string, contentHash: string, revisionId?: string) =>
    runAction(`char-approve-${characterId}`, async () => {
      await createStudioApi.approveCharacter(characterId, { contentHash, revisionId });
      onToast?.('Canonical character approved', `Hash locked ${contentHash.slice(0, 10)}.`);
    });

  const generateStoryboard = () =>
    runAction('gen-sb', async () => {
      if (!projectId) throw new Error('Select a project first');
      await createStudioApi.generateStoryboard({ projectId });
      onToast?.('Storyboard generated', 'Review scene beats before approval.');
    });

  const composerPatchStoryboard = (instruction: string, sceneIndex?: number) =>
    runAction('patch-sb', async () => {
      if (!activeStoryboard) throw new Error('Generate a storyboard first');
      await createStudioApi.composerPatchStoryboard(activeStoryboard.id, {
        instruction,
        sceneIndex,
        apply: true,
      });
      onToast?.('Storyboard updated', 'Created a new revision safely.');
    });

  const approveStoryboardAndCompile = () =>
    runAction('approve-sb', async () => {
      if (!activeStoryboard || !projectId) throw new Error('No storyboard ready');
      const ap = await createStudioApi.approveStoryboard(activeStoryboard.id);
      const gr = await createStudioApi.compileGraph({
        projectId,
        storyboardId: activeStoryboard.id,
        storyboardRevisionId: activeStoryboard.current_revision_id,
        planRevisionId: ap.planRevisionId,
        planApprovalId: ap.approvalId,
        planHash: ap.planHash,
      });
      setCompiledGraph(gr);
      onToast?.('Storyboard approved & graph compiled', 'Dependency fingerprints updated.');
    });

  const mutateStoryboardScene = (storyboardId: string, operation: Record<string, unknown>) =>
    runAction('sb-mutate-scene', async () => {
      await createStudioApi.updateStoryboard(storyboardId, { operation });
      onToast?.('Storyboard updated', 'Saved new scene revision.');
    });

  const toggleStoryboardSceneLock = (storyboardId: string, sceneId: string, locked: boolean) =>
    runAction(`sb-lock-${sceneId}`, async () => {
      await createStudioApi.toggleSceneLock(storyboardId, sceneId, locked);
      onToast?.(locked ? 'Scene locked' : 'Scene unlocked', 'Edit protection updated.');
    });

  const approveStoryboardScene = (storyboardId: string, sceneId: string, approved: boolean) =>
    runAction(`sb-approve-${sceneId}`, async () => {
      await createStudioApi.approveScene(storyboardId, sceneId, approved);
      onToast?.(approved ? 'Scene approved' : 'Scene set to draft', 'Scene sign-off updated.');
    });

  const restoreStoryboardRevision = (storyboardId: string, revisionNumber: number) =>
    runAction(`sb-restore-${revisionNumber}`, async () => {
      await createStudioApi.updateStoryboard(storyboardId, {
        restoreFromRevisionNumber: revisionNumber,
        editSource: 'restore',
      });
      onToast?.(`Restored revision #${revisionNumber}`, 'Saved as new latest revision.');
    });

  const patchStoryboardFromStudio = (
    storyboardId: string,
    instruction: string,
    sceneIndex?: number,
    apply = true,
  ) =>
    runAction('sb-patch-studio', async () => {
      const out = await createStudioApi.composerPatchStoryboard(storyboardId, {
        instruction,
        sceneIndex,
        apply,
      });
      onToast?.('AI patch applied', out.changeSummary || 'Created new storyboard revision.');
    });

  const approveStoryboardFull = (storyboardId: string, note?: string) =>
    runAction('sb-approve-full', async () => {
      const ap = await createStudioApi.approveStoryboard(storyboardId, note);
      onToast?.('Storyboard plan hash locked', `Approval ${String(ap.planHash || '').slice(0, 10)}.`);
    });

  const compileProductionGraph = (overrides?: Record<string, unknown>) =>
    runAction('graph-compile-studio', async () => {
      if (!projectId) throw new Error('Select a project first');
      const gr = await createStudioApi.compileGraph({
        projectId,
        storyboardRevisionId: activeStoryboard?.current_revision_id ?? null,
        ...overrides,
      });
      setCompiledGraph(gr);
      onToast?.('Production Graph compiled', `${gr.nodes?.length ?? 11} DAG nodes evaluated.`);
    });

  const invalidateProductionGraph = (graphId: string, nodeIds: string[], resetFailedOnly = false) =>
    runAction('graph-invalidate-studio', async () => {
      const gr = await createStudioApi.invalidateGraphNodes(graphId, { nodeIds, resetFailedOnly });
      setCompiledGraph(gr);
      onToast?.('DAG nodes invalidated', `${gr.invalidatedNodeIds?.length ?? 0} node(s) marked dirty.`);
    });

  const approveProductionPlan = () =>
    runAction('approve-plan', async () => {
      if (!projectId || !videoState?.revision) throw new Error('No production plan revision prepared yet');
      await api.post(`/api/projects/${encodeURIComponent(projectId)}/video/approve`, {
        planRevisionId: videoState.revision.id,
        contentHash: videoState.revision.content_hash,
      });
      onToast?.('Production plan approved', 'Exact revision hash locked for cloud render.');
    });

  const initializeTimeline = () =>
    runAction('init-tl', async () => {
      if (!projectId) throw new Error('Project required');
      await createStudioApi.initializeTimeline({
        projectId,
        storyboardRevisionId: activeStoryboardRev?.id ?? null,
      });
      onToast?.('Timeline initialized', 'Multi-track timeline ready.');
    });

  const patchTimeline = (instruction: string, selectedClipIds?: string[], opts?: { timelineId?: string; apply?: boolean }) =>
    runAction('patch-tl', async () => {
      const targetId = opts?.timelineId || activeTimeline?.id;
      if (!targetId) throw new Error('Initialize timeline first');
      await createStudioApi.composerPatchTimeline(targetId, {
        instruction,
        ...(selectedClipIds && selectedClipIds.length > 0 ? { selectedClipIds } : {}),
        apply: opts?.apply ?? true,
      });
      onToast?.('Timeline updated', 'Applied non-destructive edit revision & re-evaluated DAG.');
    });

  const mutateTimelineOperations = (timelineId: string, operations: Array<Record<string, unknown>>, summary?: string) =>
    runAction('mutate-tl-ops', async () => {
      await createStudioApi.mutateTimeline(timelineId, {
        operations,
        summary,
        triggerSelectiveGraphCheck: true,
      });
      onToast?.('Timeline updated', summary || 'Applied direct timeline operation.');
    });

  const undoTimeline = (timelineId?: string) =>
    runAction('undo-tl', async () => {
      const targetId = timelineId || activeTimeline?.id;
      if (!targetId) throw new Error('Initialize timeline first');
      await createStudioApi.undoTimeline(targetId);
      onToast?.('Timeline undone', 'Restored previous timeline state cleanly.');
    });

  const redoTimeline = (timelineId?: string) =>
    runAction('redo-tl', async () => {
      const targetId = timelineId || activeTimeline?.id;
      if (!targetId) throw new Error('Initialize timeline first');
      await createStudioApi.redoTimeline(targetId);
      onToast?.('Timeline redone', 'Re-applied undone timeline revision cleanly.');
    });

  const restoreTimeline = (timelineId: string, revisionNumber: number) =>
    runAction(`restore-tl-${revisionNumber}`, async () => {
      await createStudioApi.restoreTimeline(timelineId, revisionNumber);
      onToast?.('Timeline restored', `Restored timeline revision v${revisionNumber}.`);
    });

  const toggleTimelineTrackMute = (trackId: string, nextMuted: boolean) =>
    runAction(`mute-${trackId}`, async () => {
      if (!activeTimeline) throw new Error('Initialize timeline first');
      const nextTracks = timelineTracks.map((t: any) =>
        t.id === trackId ? { ...t, muted: nextMuted } : t,
      );
      await createStudioApi.mutateTimeline(activeTimeline.id, {
        tracks: nextTracks,
        editSource: 'manual_edit',
        summary: `${nextMuted ? 'Muted' : 'Unmuted'} track ${trackId}`,
      });
    });

  const runPreflight = () =>
    runAction('preflight', async () => {
      if (!projectId) throw new Error('Project required');
      const planRevisionId =
        videoState?.revision?.id ??
        videoState?.approval?.plan_revision_id ??
        activeStoryboard?.plan_revision_id ??
        contextData?.latestApproval?.plan_revision_id ??
        '';
      const planHash =
        videoState?.revision?.content_hash ??
        videoState?.approval?.plan_hash ??
        contextData?.latestApproval?.plan_hash ??
        '';
      const res = await createStudioApi.runPreflight({
        projectId,
        planRevisionId,
        planHash,
      });
      setPreflightResult(res);
      onToast?.('Preflight checked', res.ok || res.ready ? 'Ready for cloud render.' : 'Missing prerequisites detected.');
    });

  const submitCloudRender = () =>
    runAction('render', async () => {
      if (!projectId) throw new Error('Project required');
      const revisionId =
        videoState?.revision?.id ??
        videoState?.approval?.plan_revision_id ??
        activeStoryboard?.plan_revision_id ??
        contextData?.latestApproval?.plan_revision_id;
      const contentHash =
        videoState?.revision?.content_hash ??
        videoState?.approval?.plan_hash ??
        contextData?.latestApproval?.plan_hash;
      if (!revisionId || !contentHash) {
        throw new Error('Compile and explicitly approve a plan revision hash before submitting a cloud render.');
      }
      await api.post(
        `/api/projects/${encodeURIComponent(projectId)}/video/render`,
        {
          planRevisionId: revisionId,
          planHash: contentHash,
          contentHash,
        },
        {
          headers: {
            'Idempotency-Key': `cm_${projectId}_${revisionId}_${Date.now()}`,
          },
        },
      );
      onToast?.('Cloud render submitted', 'Queued for deterministic execution.');
    });

  const cancelRenderJob = (jobId: string) =>
    runAction(`cancel-render-${jobId}`, async () => {
      await createStudioApi.cancelRenderJob(jobId);
      onToast?.('Render job cancelled', 'Reserved credits released cleanly.');
    });

  const retryRenderJob = (jobId: string) =>
    runAction(`retry-render-${jobId}`, async () => {
      await createStudioApi.retryRenderJob(jobId);
      onToast?.('Render job retried', 'Created new immutable render job.');
    });

  const createSocialExport = (
    platformOrOpts:
      | string
      | {
          platform: string;
          cropStrategy?: 'smart_center' | 'scale_pad';
          timelineRevisionId?: string | null;
        },
  ) =>
    runAction(`export-${typeof platformOrOpts === 'string' ? platformOrOpts : platformOrOpts.platform}`, async () => {
      if (!projectId) throw new Error('Project required');
      const opts = typeof platformOrOpts === 'string' ? { platform: platformOrOpts } : platformOrOpts;
      await createStudioApi.createExport({
        projectId,
        platform: opts.platform,
        cropStrategy: opts.cropStrategy,
        timelineRevisionId: opts.timelineRevisionId ?? activeTimeline?.current_revision_id ?? null,
        executeFfmpegNow: true,
      });
      onToast?.('Export created', `Formatted & verified output for ${opts.platform}.`);
    });

  const createBatchSocialExports = (data: {
    platforms: string[];
    cropStrategy?: 'smart_center' | 'scale_pad';
    timelineRevisionId?: string | null;
  }) =>
    runAction('export-batch', async () => {
      if (!projectId) throw new Error('Project required');
      const res = await createStudioApi.createBatchExports({
        projectId,
        platforms: data.platforms,
        cropStrategy: data.cropStrategy,
        timelineRevisionId: data.timelineRevisionId ?? activeTimeline?.current_revision_id ?? null,
        executeFfmpegNow: true,
      });
      onToast?.('Batch exports processed', `${res.succeededCount ?? 0} of ${res.totalRequested ?? data.platforms.length} variant(s) processed.`);
    });

  return {
    loading,
    busyAction,
    capabilities,
    contextData,
    brandProfiles,
    suggestedNiches,
    selectedBrandDetail,
    loadBrandDetail,
    createBrandProfile,
    addBrandSource,
    removeBrandSource,
    analyzeBrandSources,
    brandFieldDecision,
    restoreBrandRevision,
    approveBrandProfile,
    researchData,
    campaigns,
    runResearch,
    updateIdeaStatus,
    scheduleIdeaCalendar,
    reangleIdea,
    createCampaignBrief,
    updateCampaignBrief,
    writingStylesData,
    activeCalibration,
    scriptsData,
    activeScript,
    activeScriptRev,
    scriptDiffPreview,
    setScriptDiffPreview,
    voiceModels,
    voiceData,
    lastVoiceAudition,
    assetsData,
    continuityReports,
    storyboardsData,
    activeStoryboard,
    activeStoryboardRev,
    storyboardHierarchy,
    compiledGraph,
    timelinesData,
    activeTimeline,
    activeTimelineRev,
    timelineTracks,
    timelineClips,
    videoState,
    latestPlan,
    monitorData,
    exportsData,
    preflightResult,
    renderJobs,
    refresh,
    saveWritingStyleProfile,
    calibrateDuration,
    generateScript,
    saveScriptSegments,
    composerEditScriptWithTargets,
    previewScriptDiff,
    applyScriptDiff,
    approveActiveScript,
    createVoiceoverSession,
    updateVoiceoverSession,
    auditionVoice,
    synthesizeVoiceoverSegment,
    synthesizeAllVoiceoverSegments,
    realignAndStitchVoiceover,
    approveVoiceoverSession,
    createVisualStyle,
    updateVisualStyle,
    importVisualStyleFromRe,
    approveVisualStyle,
    updateAssetMetadata,
    verifyAssetChecksum,
    upsertCharacter,
    checkCharacterContinuity,
    approveCharacter,
    generateStoryboard,
    composerPatchStoryboard,
    approveStoryboardAndCompile,
    mutateStoryboardScene,
    toggleStoryboardSceneLock,
    approveStoryboardScene,
    restoreStoryboardRevision,
    patchStoryboardFromStudio,
    approveStoryboardFull,
    compileProductionGraph,
    invalidateProductionGraph,
    approveProductionPlan,
    initializeTimeline,
    patchTimeline,
    mutateTimelineOperations,
    undoTimeline,
    redoTimeline,
    restoreTimeline,
    toggleTimelineTrackMute,
    runPreflight,
    submitCloudRender,
    cancelRenderJob,
    retryRenderJob,
    createSocialExport,
    createBatchSocialExports,
  };
}

export type CreateWorkspaceController = ReturnType<typeof useCreateWorkspace>;
