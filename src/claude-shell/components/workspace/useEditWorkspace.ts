import { useCallback, useEffect, useState } from 'react';
import {
  editModeApi,
  editStudioApi,
  workspaceApi,
  parseJsonSafe,
  type EditModeCapabilities,
} from '../../../lib/api';

export interface UseEditWorkspaceOptions {
  projectId?: string;
  enabled?: boolean;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export function useEditWorkspace({ projectId, enabled = true, onToast }: UseEditWorkspaceOptions) {
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<EditModeCapabilities | null>(null);
  const [contextData, setContextData] = useState<any>(null);
  const [mediaData, setMediaData] = useState<{ media: any[]; segments: any[]; transcripts: any[] }>({
    media: [],
    segments: [],
    transcripts: [],
  });
  const [searchMatches, setSearchMatches] = useState<any[]>([]);
  const [stylesList, setStylesList] = useState<any[]>([]);
  const [selectedStyleDetail, setSelectedStyleDetail] = useState<{ style: any; revisions: any[] } | null>(null);
  const [briefs, setBriefs] = useState<any[]>([]);
  const [sbData, setSbData] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [workerStatus, setWorkerStatus] = useState<any>(null);
  const [originalSources, setOriginalSources] = useState<Array<{ assetId: string; originalName: string; mediaRole: string; streamUrl: string }>>([]);
  const [cacheStatus, setCacheStatus] = useState<any>(null);
  const [intelligenceData, setIntelligenceData] = useState<any>(null);
  const [reliabilityData, setReliabilityData] = useState<any>(null);
  const [tlData, setTlData] = useState<any>(null);
  const [shortsResult, setShortsResult] = useState<any[]>([]);
  const [exportsData, setExportsData] = useState<{ exports: any[]; platforms: any[] }>({
    exports: [],
    platforms: [],
  });

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const [capsRes, ctxRes, stylesRes] = await Promise.allSettled([
        editModeApi.getCapabilities(),
        editModeApi.getContext(projectId || null),
        editStudioApi.listStyles(projectId),
      ]);
      if (capsRes.status === 'fulfilled') setCapabilities(capsRes.value);
      if (ctxRes.status === 'fulfilled') setContextData(ctxRes.value.context);
      if (stylesRes.status === 'fulfilled') setStylesList(stylesRes.value.styles || []);

      if (projectId) {
        const [mRes, bRes, sbRes, jRes, tlRes, exRes, cacheRes, intelRes, relRes] = await Promise.allSettled([
          editStudioApi.listMedia(projectId),
          editStudioApi.listBriefs(projectId),
          editStudioApi.getStoryboard(projectId),
          editStudioApi.listJobs(projectId),
          editStudioApi.getTimeline(projectId),
          editStudioApi.listExports(projectId),
          editStudioApi.getCacheStatus(projectId),
          editStudioApi.getIntelligence(projectId),
          editStudioApi.getReliability(projectId),
        ]);
        if (mRes.status === 'fulfilled') setMediaData(mRes.value);
        if (bRes.status === 'fulfilled') setBriefs(bRes.value.briefs || []);
        if (sbRes.status === 'fulfilled') setSbData(sbRes.value);
        if (jRes.status === 'fulfilled') {
          setJobs(jRes.value.jobs || []);
          if (jRes.value.workerStatus) setWorkerStatus(jRes.value.workerStatus);
          if (Array.isArray(jRes.value.originalSources)) setOriginalSources(jRes.value.originalSources);
        }
        if (tlRes.status === 'fulfilled') setTlData(tlRes.value);
        if (exRes.status === 'fulfilled') setExportsData(exRes.value);
        if (cacheRes.status === 'fulfilled') setCacheStatus(cacheRes.value);
        if (intelRes.status === 'fulfilled') setIntelligenceData(intelRes.value);
        if (relRes.status === 'fulfilled') setReliabilityData(relRes.value);
      }
    } finally {
      setLoading(false);
    }
  }, [enabled, projectId]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  const activeStoryboardRev = sbData?.revisions?.[0] || null;
  const storyboardHierarchy = activeStoryboardRev
    ? parseJsonSafe<any>(activeStoryboardRev.hierarchy_json, null)
    : null;
  const lockedNodeIds: string[] = activeStoryboardRev
    ? parseJsonSafe<string[]>(activeStoryboardRev.locked_node_ids_json, [])
    : [];
  const missingWarnings: string[] = activeStoryboardRev
    ? parseJsonSafe<string[]>(activeStoryboardRev.missing_footage_json, [])
    : [];
  const activeTimeline = tlData?.timeline || null;
  const activeTimelineRev = tlData?.revisions?.[0] || null;
  const timelineClips: any[] = activeTimelineRev
    ? parseJsonSafe<any[]>(activeTimelineRev.clips_json, [])
    : [];
  const timelineProposals: any[] = tlData?.proposals || [];
  const latestJob = jobs[0] || null;

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
      await refresh();
    } catch (err: any) {
      onToast?.('Edit operation failed', err?.message || 'Unable to complete action', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const uploadAndRegisterMedia = (file: File, role: string) =>
    runAction('upload-media', async () => {
      if (!projectId) throw new Error('Select a project first');
      const kind =
        role === 'reference_video'
          ? 'reference_video'
          : role === 'reference_image' || role === 'image_graphic' || role === 'logo_watermark'
            ? 'reference_image'
            : role === 'voiceover' || role === 'music'
              ? 'voiceover'
              : 'broll';
      const up = await workspaceApi.uploadAsset(file, { projectId, kind });
      await editStudioApi.registerMedia(projectId, {
        assetId: up.asset.id,
        mediaRole: role,
        sourceOrigin: role === 'flattened_video' ? 'external_flattened' : 'uploaded',
        rightsConfirmed: false,
      });
      onToast?.('Media uploaded & registered', `${file.name} (${role})`);
    });

  const analyzeProjectMedia = () =>
    runAction('analyze-media', async () => {
      if (!projectId) throw new Error('Select a project first');
      await editStudioApi.analyzeMedia(projectId);
      onToast?.('Footage analysis complete', 'Metadata, scene cuts, and silences extracted via FFprobe/FFmpeg.');
    });

  const searchProjectMedia = (query: string) =>
    runAction('search-media', async () => {
      if (!projectId || !query.trim()) return;
      const res = await editStudioApi.searchMedia(projectId, query.trim());
      setSearchMatches(res.matches || []);
    });

  const attachTranscript = (assetId: string, fullText: string) =>
    runAction('attach-transcript', async () => {
      if (!projectId || !assetId || !fullText.trim()) throw new Error('Asset and caption text required');
      await editStudioApi.attachTranscript(projectId, { assetId, fullText: fullText.trim() });
      onToast?.('Transcript indexed', 'Captions indexed for semantic moment search.');
    });

  const createEditBrief = (data: { goal: string; aspectRatio: string; targetDurationSec: number }) =>
    runAction('create-brief', async () => {
      if (!projectId) throw new Error('Select a project first');
      await editStudioApi.createBrief(projectId, data);
      onToast?.('Edit brief saved', 'Production constraints updated.');
    });

  const generateEditStoryboard = (opts?: {
    goal?: string;
    aspectRatio?: string;
    targetDurationSec?: number;
    styleRecipeId?: string | null;
  }) =>
    runAction('gen-sb', async () => {
      if (!projectId) throw new Error('Select a project first');
      await editStudioApi.generateStoryboard(projectId, {
        goal: opts?.goal || 'Edited deliverable',
        aspectRatio: opts?.aspectRatio || '9:16',
        targetDurationSec: opts?.targetDurationSec || 12,
        styleRecipeId: opts?.styleRecipeId ?? null,
        removeSilences: true,
      });
      onToast?.('Edit storyboard generated', 'Inspect sequences and approve manifest hash to render.');
    });

  const toggleShotLock = (shotId: string) =>
    runAction(`lock-${shotId}`, async () => {
      if (!projectId || !storyboardHierarchy) throw new Error('No storyboard loaded');
      const nextLocks = lockedNodeIds.includes(shotId)
        ? lockedNodeIds.filter((l) => l !== shotId)
        : [...lockedNodeIds, shotId];
      await editStudioApi.updateStoryboard(projectId, {
        hierarchy: storyboardHierarchy,
        lockedNodeIds: nextLocks,
        changeSummary: `Updated lock for shot ${shotId}`,
      });
      onToast?.('Shot lock updated', lockedNodeIds.includes(shotId) ? 'Unlocked shot' : 'Locked shot');
    });

  const compileAndApproveManifest = () =>
    runAction('approve-manifest', async () => {
      if (!projectId || !activeStoryboardRev) throw new Error('Generate an edit storyboard first');
      await editStudioApi.compileAndApprove(projectId, {
        storyboardRevisionId: activeStoryboardRev.id,
        storyboardHash: activeStoryboardRev.content_hash,
      });
      onToast?.('Manifest hash approved', 'Ready for deterministic edit execution.');
    });

  const executeApprovedEdit = () =>
    runAction('exec-edit', async () => {
      if (!projectId || !sbData?.latestApproval) throw new Error('Approve storyboard manifest first');
      await editStudioApi.executeEditJob(projectId, {
        manifestId: sbData.latestApproval.manifest_id,
        approvalId: sbData.latestApproval.id,
      });
      onToast?.('Edit job executed', 'Verified output & QA checks updated.');
    });

  const analyzeReferenceStyle = (data: {
    name: string;
    referenceUrl?: string;
    sourceNotes?: string;
    rightsConfirmed: boolean;
  }) =>
    runAction('analyze-style', async () => {
      if (!data.rightsConfirmed) throw new Error('Confirm reference rights first');
      const res = await editStudioApi.analyzeStyle({ ...data, projectId: projectId || null });
      if (res?.style?.id) {
        const detail = await editStudioApi.getStyle(res.style.id).catch(() => null);
        if (detail) setSelectedStyleDetail(detail);
      }
      onToast?.('Editing style recipe extracted', data.name);
    });

  const inspectStyle = (styleId: string) =>
    runAction('inspect-style', async () => {
      const detail = await editStudioApi.getStyle(styleId);
      setSelectedStyleDetail(detail);
    });

  const cloneStyleRecipe = (styleId: string) =>
    runAction(`clone-${styleId}`, async () => {
      await editStudioApi.cloneStyle(styleId);
      onToast?.('Editing style cloned', 'Created editable project recipe copy.');
    });

  const applyTimelineProposal = (proposalId: string) =>
    runAction(`apply-prop-${proposalId}`, async () => {
      await editStudioApi.applyProposal(proposalId, true);
      onToast?.('Selective revision applied', 'New timeline revision committed.');
    });

  const undoTimeline = () =>
    runAction('undo-tl', async () => {
      if (!activeTimeline?.id) throw new Error('No timeline available');
      await editStudioApi.undoTimeline(activeTimeline.id);
      onToast?.('Undid last timeline revision', 'Restored prior state cleanly.');
    });

  const redoTimeline = () =>
    runAction('redo-tl', async () => {
      if (!activeTimeline?.id) throw new Error('No timeline available');
      await editStudioApi.redoTimeline(activeTimeline.id);
      onToast?.('Redid timeline revision', 'Reapplied next revision cleanly.');
    });

  const createSocialExport = (platform: string) =>
    runAction(`export-${platform}`, async () => {
      if (!projectId) throw new Error('Project required');
      await editStudioApi.createExport(projectId, { platform });
      onToast?.('Platform export created', `Formatted export job queued for ${platform}.`);
    });

  const repurposeShorts = () =>
    runAction('shorts', async () => {
      if (!projectId) throw new Error('Project required');
      const res = await editStudioApi.repurposeShorts(projectId, {
        count: 3,
        aspectRatio: '9:16',
        clipDurationSec: 30,
      });
      setShortsResult(res?.shorts || res?.candidates || []);
      onToast?.('Top Shorts candidates generated', 'Review suggested 9:16 highlight slices.');
    });

  return {
    loading,
    busyAction,
    capabilities,
    contextData,
    mediaData,
    searchMatches,
    stylesList,
    selectedStyleDetail,
    briefs,
    sbData,
    activeStoryboardRev,
    storyboardHierarchy,
    lockedNodeIds,
    missingWarnings,
    jobs,
    workerStatus,
    originalSources,
    cacheStatus,
    intelligenceData,
    reliabilityData,
    latestJob,
    tlData,
    activeTimeline,
    activeTimelineRev,
    timelineClips,
    timelineProposals,
    shortsResult,
    exportsData,
    refresh,
    uploadAndRegisterMedia,
    analyzeProjectMedia,
    searchProjectMedia,
    attachTranscript,
    createEditBrief,
    generateEditStoryboard,
    toggleShotLock,
    compileAndApproveManifest,
    executeApprovedEdit,
    analyzeReferenceStyle,
    inspectStyle,
    cloneStyleRecipe,
    applyTimelineProposal,
    undoTimeline,
    redoTimeline,
    createSocialExport,
    repurposeShorts,
  };
}

export type EditWorkspaceController = ReturnType<typeof useEditWorkspace>;
