import { api } from './api';

export interface EditModeCapabilities {
  authorized: boolean;
  internalOnly: boolean;
  publicEnabled: boolean;
  killSwitchActive: boolean;
  canUnlockInWorkspace?: boolean;
  reason: string;
  userRole: string;
  entitlementSource: string;
  providers: {
    openaiConfigured: boolean;
    transcriptionConfigured: boolean;
    elevenlabsConfigured: boolean;
    cloudRenderConfigured: boolean;
    ffmpegAvailable: boolean;
  };
  supportedAspectRatios?: string[];
  rendererAspectRatios?: string[];
  reframeModes?: Array<{ id: string; label: string; description: string }>;
}

export const editModeApi = {
  getCapabilities: () => api.get<EditModeCapabilities>('/api/edit/capabilities'),
  getContext: (projectId?: string | null) =>
    api.get<{ context: any }>(`/api/edit/context${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  getSession: (conversationId: string) =>
    api.get<{ conversation: any; session: any; context: any }>(`/api/edit/sessions/${encodeURIComponent(conversationId)}`),
  switchMode: (conversationId: string, mode: 'create' | 'edit' | 'reverse_engineering') =>
    api.patch<{
      mode: 'create' | 'edit' | 'reverse_engineering';
      previousMode?: 'create' | 'edit' | 'reverse_engineering';
      changed?: boolean;
      announcement?: any | null;
      conversationId: string;
      projectId: string;
      allowedTools?: string[];
      sharedCapabilities?: string[];
      context: any;
    }>(
      `/api/composer/sessions/${encodeURIComponent(conversationId)}/mode`,
      { mode },
    ),
  orchestrate: (data: {
    prompt: string;
    conversationId?: string | null;
    projectId?: string | null;
    selectionContext?: Record<string, unknown>;
    aspectRatio?: '9:16' | '16:9' | '1:1';
  }) => api.post<any>('/api/edit/orchestrate', data),
  cancelRun: (runId: string) => api.post<{ ok: boolean; runId: string }>('/api/edit/orchestrator/cancel', { runId }),
  getAgents: () => api.get<{ registry: any[]; executions: any[] }>('/api/edit/agents'),
  listAdminUsers: () => api.get<{ users: any[]; settings: Record<string, string> }>('/api/edit/admin/users'),
  setUserEntitlement: (userId: string, enabled: boolean, note = '') =>
    api.post<{ ok: boolean }>('/api/edit/admin/entitlements', { userId, enabled, note }),
  updateReleaseGate: (data: { killSwitch?: boolean; publicEnabled?: boolean; confirmReleaseApproval?: boolean }) =>
    api.patch<{ ok: boolean }>('/api/edit/admin/release-gate', data),
};

export const editStudioApi = {
  // Media intake & footage intelligence
  listMedia: (projectId: string) =>
    api.get<{ media: any[]; segments: any[]; transcripts: any[] }>(`/api/edit/projects/${encodeURIComponent(projectId)}/media`),
  registerMedia: (projectId: string, data: { assetId: string; mediaRole?: string; sourceOrigin?: string; sourceProjectId?: string; rightsConfirmed?: boolean; notes?: string }) =>
    api.post<{ media: any }>(`/api/edit/projects/${encodeURIComponent(projectId)}/media`, data),
  updateMedia: (projectId: string, mediaId: string, data: { mediaRole?: string; rightsConfirmed?: boolean; notes?: string }) =>
    api.patch<{ media: any }>(`/api/edit/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}`, data),
  removeMedia: (projectId: string, mediaId: string) =>
    api.del<{ ok: boolean; deletedId: string; assetId: string }>(`/api/edit/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}`),
  switchSessionProject: (conversationId: string, projectId: string) =>
    api.patch<{ conversation: any; project: any }>(`/api/edit/sessions/${encodeURIComponent(conversationId)}/project`, { projectId }),
  analyzeMedia: (projectId: string, assetIds?: string[]) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/media/analyze`, { assetIds }),
  updateSegment: (
    projectId: string,
    segmentId: string,
    data: { segmentKind?: string; cameraFraming?: string; visualSummary?: string; isBestTake?: boolean; tags?: string[] },
  ) =>
    api.patch<{ segment: any }>(`/api/edit/projects/${encodeURIComponent(projectId)}/segments/${encodeURIComponent(segmentId)}`, data),
  attachTranscript: (
    projectId: string,
    data: { assetId: string; fullText?: string; captionText?: string; segments?: any[]; language?: string },
  ) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/transcripts`, data),
  searchMedia: (
    projectId: string,
    queryOrOpts: string | { query?: string; roleFilter?: string | null; framingFilter?: string | null; minQuality?: number | null; bestOnly?: boolean },
  ) => {
    const sp = new URLSearchParams();
    if (typeof queryOrOpts === 'string') {
      sp.set('q', queryOrOpts);
    } else {
      if (queryOrOpts.query) sp.set('q', queryOrOpts.query);
      if (queryOrOpts.roleFilter) sp.set('role', queryOrOpts.roleFilter);
      if (queryOrOpts.framingFilter) sp.set('framing', queryOrOpts.framingFilter);
      if (typeof queryOrOpts.minQuality === 'number') sp.set('minQuality', String(queryOrOpts.minQuality));
      if (queryOrOpts.bestOnly) sp.set('bestOnly', 'true');
    }
    return api.get<{ matches: any[] }>(`/api/edit/projects/${encodeURIComponent(projectId)}/media/search?${sp.toString()}`);
  },

  // Reference styles & library
  listStyles: (projectId?: string) =>
    api.get<{ styles: any[] }>(`/api/edit/styles${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  analyzeStyle: (data: Record<string, unknown>) =>
    api.post<any>('/api/edit/styles/analyze', data),
  getStyle: (id: string) =>
    api.get<{ style: any; revisions: any[] }>(`/api/edit/styles/${encodeURIComponent(id)}`),
  addStyleRevision: (id: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/edit/styles/${encodeURIComponent(id)}/revisions`, data),
  cloneStyle: (id: string, name?: string) =>
    api.post<any>(`/api/edit/styles/${encodeURIComponent(id)}/clone`, { name }),
  restoreStyleRevision: (id: string, revisionId: string) =>
    api.post<any>(`/api/edit/styles/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}/restore`, {}),
  applyStyleToProject: (id: string, projectId: string) =>
    api.post<{ style: any }>(`/api/edit/styles/${encodeURIComponent(id)}/apply`, { projectId }),
  updateStyle: (id: string, data: { name?: string; description?: string; applicationMode?: string; isArchived?: boolean }) =>
    api.patch<{ style: any }>(`/api/edit/styles/${encodeURIComponent(id)}`, data),
  archiveStyle: (id: string, archived: boolean) =>
    api.patch<any>(`/api/edit/styles/${encodeURIComponent(id)}`, { isArchived: archived }),

  // Edit Brief & Storyboard & Approval
  listBriefs: (projectId: string) =>
    api.get<{ briefs: any[] }>(`/api/edit/projects/${encodeURIComponent(projectId)}/briefs`),
  createBrief: (projectId: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/briefs`, data),
  updateBrief: (projectId: string, briefId: string, data: Record<string, unknown>) =>
    api.patch<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/briefs/${encodeURIComponent(briefId)}`, data),
  getStoryboard: (projectId: string) =>
    api.get<{ latestBrief?: any; storyboard: any; revisions: any[]; latestManifest: any; latestApproval: any; latestGraph?: any }>(`/api/edit/projects/${encodeURIComponent(projectId)}/storyboard`),
  generateStoryboard: (projectId: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/storyboard/generate`, data),
  swapStoryboardBroll: (
    projectId: string,
    data: { shotId: string; brollAssetId: string | null; brollInSec?: number; brollOutSec?: number },
  ) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/storyboard/swap-broll`, data),
  updateStoryboard: (projectId: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/storyboard/revisions`, data),
  restoreStoryboardRevision: (projectId: string, revisionId: string) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/storyboard/revisions/${encodeURIComponent(revisionId)}/restore`, {}),
  compileAndApprove: (projectId: string, data: { storyboardRevisionId: string; storyboardHash: string; note?: string }) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/approve`, data),

  // Execution, QA & Verified Preview
  executeEditJob: (projectId: string, data: { manifestId: string; approvalId: string; jobKind?: string }) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/jobs/execute`, data),
  listJobs: (projectId: string) =>
    api.get<{ workerStatus?: any; originalSources?: Array<{ assetId: string; originalName: string; mediaRole: string; streamUrl: string }>; jobs: any[] }>(`/api/edit/projects/${encodeURIComponent(projectId)}/jobs`),
  getCacheStatus: (projectId: string) =>
    api.get<{ totalCachedEntries: number; entriesByType: Record<string, number>; warmDagNodesCount: number; graphNodesCount: number; graphStatus: string | null; entries: any[] }>(
      `/api/edit/projects/${encodeURIComponent(projectId)}/cache-status`,
    ),
  invalidateCache: (projectId: string, data?: { nodeIds?: string[]; shotIds?: string[]; all?: boolean }) =>
    api.post<{ invalidatedCount: number; invalidatedNodeIds: string[] }>(
      `/api/edit/projects/${encodeURIComponent(projectId)}/cache/invalidate`,
      data || { all: true },
    ),
  getIntelligence: (projectId: string) =>
    api.get<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/intelligence`),
  applyBeatSync: (projectId: string, toleranceSec?: number) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/intelligence/apply-beat-sync`, {
      toleranceSec,
    }),
  applySmartReframe: (
    projectId: string,
    data: { reframeMode?: string; effectPreset?: string; shotIds?: string[] },
  ) => api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/intelligence/apply-reframe`, data),
  swapTake: (
    projectId: string,
    data: { segmentId: string; shotId?: string | null; mode?: 'replace_shot' | 'insert_cutaway' },
  ) => api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/intelligence/swap-take`, data),
  acceptVerifiedDraft: (projectId: string, data?: { jobId?: string; note?: string }) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/draft/accept`, data || {}),

  // Selection Timeline & Conversational Proposals & Exports
  getTimeline: (projectId: string) =>
    api.get<{ timeline: any; revisions: any[]; proposals: any[] }>(`/api/edit/projects/${encodeURIComponent(projectId)}/timeline`),
  createProposal: (timelineId: string, data: { instruction: string; selection: Record<string, unknown> }) =>
    api.post<any>(`/api/edit/timelines/${encodeURIComponent(timelineId)}/proposals`, data),
  applyProposal: (proposalId: string, executeSelective?: boolean) =>
    api.post<any>(`/api/edit/proposals/${encodeURIComponent(proposalId)}/apply`, { executeSelective }),
  rejectProposal: (proposalId: string) =>
    api.post<any>(`/api/edit/proposals/${encodeURIComponent(proposalId)}/reject`, {}),
  undoTimeline: (timelineId: string, executeSelective?: boolean) =>
    api.post<any>(`/api/edit/timelines/${encodeURIComponent(timelineId)}/undo`, { executeSelective }),
  redoTimeline: (timelineId: string, executeSelective?: boolean) =>
    api.post<any>(`/api/edit/timelines/${encodeURIComponent(timelineId)}/redo`, { executeSelective }),
  restoreTimelineRevision: (timelineId: string, revisionId: string, executeSelective?: boolean) =>
    api.post<any>(
      `/api/edit/timelines/${encodeURIComponent(timelineId)}/revisions/${encodeURIComponent(revisionId)}/restore`,
      { executeSelective },
    ),
  changeAspectRatio: (
    projectId: string,
    data: { aspectRatio: '16:9' | '9:16' | '1:1'; reframeMode: string; baseRevisionId?: string | null },
  ) =>
    api.post<{
      previousAspectRatio: string;
      aspectRatio: '16:9' | '9:16' | '1:1';
      resolution: string;
      reframeMode: string;
      revision: any | null;
      affectedNodes: string[];
      staleExportsCount: number;
      qaReset: boolean;
      requiresReapproval: boolean;
      noMediaAffected: boolean;
    }>(`/api/edit/projects/${encodeURIComponent(projectId)}/aspect-ratio`, data),
  repurposeShorts: (
    projectId: string,
    data: {
      count?: number;
      aspectRatio?: string;
      clipDurationSec?: number;
      createStoryboardDraft?: boolean;
      candidateTitle?: string;
    },
  ) => api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/repurpose-shorts`, data),
  listExports: (projectId: string) =>
    api.get<{ exports: any[]; platforms: any[] }>(`/api/edit/projects/${encodeURIComponent(projectId)}/exports`),
  createExport: (projectId: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/exports`, data),
  batchExport: (
    projectId: string,
    data: {
      platforms: string[];
      editJobId?: string | null;
      cropStrategy?: 'smart_center' | 'scale_pad';
    },
  ) => api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/exports/batch`, data),
  getReliability: (projectId: string) =>
    api.get<{ workerStatus: any; audit: any }>(`/api/edit/projects/${encodeURIComponent(projectId)}/reliability`),
  recoverStaleJobs: (projectId: string) =>
    api.post<{ recoveredJobIds: string[]; recoveredExportIds: string[] }>(
      `/api/edit/projects/${encodeURIComponent(projectId)}/jobs/recover-stale`,
      {},
    ),
  retryJob: (projectId: string, jobId: string) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}/retry`, {}),
  cancelJob: (projectId: string, jobId: string) =>
    api.post<any>(`/api/edit/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
};
