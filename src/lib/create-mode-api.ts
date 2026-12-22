import { api } from './api';

export const createStudioApi = {
  // Module B: Brand Intelligence
  listBrandProfiles: () => api.get<{ profiles: any[]; suggestedNiches: string[] }>('/api/create/brand-profiles'),
  createBrandProfile: (data: {
    name: string;
    industry?: string;
    niche?: string;
    customNiche?: string;
    identity?: Record<string, unknown>;
    audience?: Record<string, unknown>;
    writingIdentity?: Record<string, unknown>;
    visualIdentity?: Record<string, unknown>;
    contentStrategy?: Record<string, unknown>;
    businessInfo?: Record<string, unknown>;
  }) => api.post<{ profileId: string; revisionId: string; contentHash: string }>('/api/create/brand-profiles', data),
  getBrandProfile: (id: string) =>
    api.get<{ profile: any; revisions: any[]; sources: any[] }>(`/api/create/brand-profiles/${encodeURIComponent(id)}`),
  addBrandRevision: (id: string, data: Record<string, unknown>) =>
    api.post<{ revisionId: string; revisionNumber: number; contentHash: string }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/revisions`, data),
  approveBrandProfile: (id: string, revisionId: string, contentHash: string) =>
    api.post<{ approvedRevisionId: string; contentHash: string }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/approve`, { revisionId, contentHash }),
  addBrandSource: (id: string, data: {
    category: string;
    title: string;
    projectId?: string | null;
    assetId?: string;
    sourceUrl?: string;
  }) => api.post<{ sourceId: string; extractionStatus: string; extractedTextPreview: string; metadata?: Record<string, unknown> }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/sources`, data),
  removeBrandSource: (id: string, sourceId: string) =>
    api.del<{ ok: boolean }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}`),
  analyzeBrandSources: (id: string, projectId?: string | null) =>
    api.post<{ brandProfileId: string; revisionId: string; revisionNumber?: number; contentHash?: string; evidenceCount: number }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/analyze`, { projectId: projectId ?? null }),
  brandFieldDecision: (id: string, revisionId: string, data: { fieldPath: string; decision: 'verify' | 'reject' | 'edit'; value?: unknown }) =>
    api.post<{ revisionId: string; revisionNumber: number; contentHash: string }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revisionId)}/field-decision`, data),
  diffBrandRevisions: (id: string, baseRevId?: string, targetRevId?: string) => {
    const sp = new URLSearchParams();
    if (baseRevId) sp.set('baseRevId', baseRevId);
    if (targetRevId) sp.set('targetRevId', targetRevId);
    const qs = sp.toString();
    return api.get<{ baseRevisionId: string | null; targetRevisionId: string | null; diff: any[] }>(`/api/create/brand-profiles/${encodeURIComponent(id)}/diff${qs ? `?${qs}` : ''}`);
  },

  // Module C & D: Campaigns & Evidence-Backed Research
  listCampaigns: (projectId?: string) =>
    api.get<{ campaigns: any[] }>(`/api/create/campaigns${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  getCampaign: (id: string) =>
    api.get<{ campaign: any }>(`/api/create/campaigns/${encodeURIComponent(id)}`),
  createCampaign: (data: Record<string, unknown>) => api.post<{ campaignId: string }>('/api/create/campaigns', data),
  updateCampaign: (id: string, data: Record<string, unknown>) =>
    api.patch<{ campaign: any }>(`/api/create/campaigns/${encodeURIComponent(id)}`, data),
  runResearch: (data: {
    projectId?: string | null;
    campaignId?: string | null;
    query: string;
    niche?: string;
    country?: string;
    language?: string;
    platform?: string;
    dateWindow?: string;
    requestedCount?: number;
    enableNetworkSignals?: boolean;
  }) => api.post<any>('/api/create/research/run', data),
  listResearch: () => api.get<{ runs: any[]; ideas: any[] }>('/api/create/research/runs'),
  updateIdea: (id: string, data: { status?: string; calendarDate?: string | null; alternativeAnglePrompt?: string }) =>
    api.patch<{ idea: any }>(`/api/create/ideas/${encodeURIComponent(id)}`, data),
  findSimilarIdeas: (id: string) => api.get<{ similarIdeas: any[] }>(`/api/create/ideas/${encodeURIComponent(id)}/similar`),
  reangleIdea: (id: string, prompt?: string) =>
    api.post<{ idea: any }>(`/api/create/ideas/${encodeURIComponent(id)}/alternative-angle`, { prompt }),

  // Module E & F: Writing Styles & Structured Script Studio
  listWritingStyles: () =>
    api.get<{ catalog: any[]; durationPresets: any[]; profiles: any[] }>('/api/create/writing-styles'),
  createWritingStyle: (data: Record<string, unknown>) =>
    api.post<{ styleId: string; analysis: any }>('/api/create/writing-styles', data),
  calibrateLength: (data: Record<string, unknown>) =>
    api.post<any>('/api/create/writing-styles/calibrate', data),
  listScripts: (projectId: string) =>
    api.get<{ scripts: any[]; revisions: any[]; approvals: any[] }>(`/api/create/scripts?projectId=${encodeURIComponent(projectId)}`),
  generateScript: (data: Record<string, unknown>) => api.post<any>('/api/create/scripts/generate', data),
  addScriptRevision: (scriptId: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/create/scripts/${encodeURIComponent(scriptId)}/revisions`, data),
  composerEditScript: (scriptId: string, data: { instruction: string; selectedSegmentIds?: string[]; apply?: boolean }) =>
    api.post<any>(`/api/create/scripts/${encodeURIComponent(scriptId)}/composer-edit`, data),
  approveScript: (scriptId: string, data: { revisionId: string; contentHash: string; note?: string }) =>
    api.post<any>(`/api/create/scripts/${encodeURIComponent(scriptId)}/approve`, data),

  // Module G: ElevenLabs Voiceover Studio
  getVoiceModels: () => api.get<{ models: any[]; emotions?: any[] }>('/api/create/voiceover/models'),
  listVoices: (filters?: {
    language?: string;
    accent?: string;
    presentation?: string;
    age?: string;
    useCase?: string;
    category?: string;
  }) => {
    const sp = new URLSearchParams();
    if (filters?.language) sp.set('language', filters.language);
    if (filters?.accent) sp.set('accent', filters.accent);
    if (filters?.presentation) sp.set('presentation', filters.presentation);
    if (filters?.age) sp.set('age', filters.age);
    if (filters?.useCase) sp.set('useCase', filters.useCase);
    if (filters?.category) sp.set('category', filters.category);
    const qs = sp.toString();
    return api.get<{ configured: boolean; voices: any[]; message?: string }>(`/api/create/voiceover/voices${qs ? `?${qs}` : ''}`);
  },
  auditionVoice: (data: {
    projectId?: string | null;
    voiceId: string;
    modelId?: string;
    sampleText: string;
    totalScriptWordCount?: number;
    expectedWpm?: number;
    settings?: Record<string, unknown>;
  }) => api.post<any>('/api/create/voiceover/audition', data),
  listVoiceoverSessions: (projectId: string) =>
    api.get<{ sessions: any[]; voiceoverAssets?: any[]; modelCapabilities?: Record<string, any> }>(
      `/api/create/voiceover/sessions?projectId=${encodeURIComponent(projectId)}`,
    ),
  createVoiceoverSession: (data: Record<string, unknown>) =>
    api.post<any>('/api/create/voiceover/sessions', data),
  updateVoiceoverSession: (sessionId: string, data: Record<string, unknown>) =>
    api.patch<any>(`/api/create/voiceover/sessions/${encodeURIComponent(sessionId)}`, data),
  synthesizeVoiceoverSegment: (sessionId: string, segmentId: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/create/voiceover/sessions/${encodeURIComponent(sessionId)}/segments/${encodeURIComponent(segmentId)}/synthesize`, data),
  synthesizeAllVoiceoverSegments: (sessionId: string) =>
    api.post<any>(`/api/create/voiceover/sessions/${encodeURIComponent(sessionId)}/synthesize-all`, {}),
  realignVoiceover: (sessionId: string) =>
    api.post<any>(`/api/create/voiceover/sessions/${encodeURIComponent(sessionId)}/realign`, {}),
  stitchVoiceover: (sessionId: string) =>
    api.post<any>(`/api/create/voiceover/sessions/${encodeURIComponent(sessionId)}/stitch`, {}),
  approveVoiceover: (sessionId: string, contentHash: string) =>
    api.post<any>(`/api/create/voiceover/sessions/${encodeURIComponent(sessionId)}/approve`, { contentHash }),

  // Module H & I: Visual Styles, Assets & Characters
  listVisualStyles: () => api.get<{ profiles: any[] }>('/api/create/visual-styles'),
  getVisualStyle: (id: string) => api.get<any>(`/api/create/visual-styles/${encodeURIComponent(id)}`),
  createVisualStyle: (data: Record<string, unknown>) => api.post<any>('/api/create/visual-styles', data),
  importVisualStyleFromRe: (data: Record<string, unknown>) =>
    api.post<any>('/api/create/visual-styles/from-re-style', data),
  updateVisualStyle: (id: string, data: Record<string, unknown>) =>
    api.patch<any>(`/api/create/visual-styles/${encodeURIComponent(id)}`, data),
  approveVisualStyle: (id: string, contentHash?: string) =>
    api.post<any>(`/api/create/visual-styles/${encodeURIComponent(id)}/approve`, contentHash ? { contentHash } : {}),
  listAssets: (projectId?: string, category?: string, q?: string) => {
    const sp = new URLSearchParams();
    if (projectId) sp.set('projectId', projectId);
    if (category) sp.set('category', category);
    if (q) sp.set('q', q);
    const qs = sp.toString();
    return api.get<{ assets: any[]; categoryCounts?: Record<string, number>; categories?: string[] }>(
      `/api/create/assets${qs ? `?${qs}` : ''}`,
    );
  },
  uploadAssetFile: (formData: FormData) => api.upload<any>('/api/create/assets/upload', formData),
  replaceAssetFile: (assetId: string, formData: FormData) =>
    api.upload<any>(`/api/create/assets/${encodeURIComponent(assetId)}/replace`, formData),
  verifyAssetChecksum: (assetId: string) =>
    api.post<any>(`/api/create/assets/${encodeURIComponent(assetId)}/checksum-verify`, {}),
  updateAssetMetadata: (assetId: string, data: Record<string, unknown>) =>
    api.patch<any>(`/api/create/assets/${encodeURIComponent(assetId)}/metadata`, data),
  listCharacters: () => api.get<{ characters: any[] }>('/api/create/characters'),
  upsertCharacter: (data: Record<string, unknown>) => api.post<any>('/api/create/characters', data),
  approveCharacter: (characterId: string, data: { revisionId?: string; contentHash: string }) =>
    api.post<any>(`/api/create/characters/${encodeURIComponent(characterId)}/approve`, data),
  checkCharacterContinuity: (characterId: string, revisionId?: string) =>
    api.get<any>(
      `/api/create/characters/${encodeURIComponent(characterId)}/continuity${
        revisionId ? `?revisionId=${encodeURIComponent(revisionId)}` : ''
      }`,
    ),

  // Module K & L: Storyboard & Production Graph
  listStoryboards: (projectId: string) =>
    api.get<{ storyboards: any[]; revisions: any[]; graphs?: any[]; latestGraph?: any; latestDiff?: any[] }>(
      `/api/create/storyboards?projectId=${encodeURIComponent(projectId)}`,
    ),
  generateStoryboard: (data: Record<string, unknown>) => api.post<any>('/api/create/storyboards/generate', data),
  updateStoryboard: (id: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/create/storyboards/${encodeURIComponent(id)}/revisions`, data),
  toggleSceneLock: (storyboardId: string, sceneId: string, locked: boolean) =>
    api.post<any>(
      `/api/create/storyboards/${encodeURIComponent(storyboardId)}/scenes/${encodeURIComponent(sceneId)}/lock`,
      { locked },
    ),
  approveScene: (storyboardId: string, sceneId: string, approved: boolean) =>
    api.post<any>(
      `/api/create/storyboards/${encodeURIComponent(storyboardId)}/scenes/${encodeURIComponent(sceneId)}/approve`,
      { approved },
    ),
  getStoryboardDiff: (storyboardId: string, fromRev?: number, toRev?: number) => {
    const q = new URLSearchParams();
    if (fromRev) q.set('fromRev', String(fromRev));
    if (toRev) q.set('toRev', String(toRev));
    const qs = q.toString();
    return api.get<any>(`/api/create/storyboards/${encodeURIComponent(storyboardId)}/diff${qs ? `?${qs}` : ''}`);
  },
  composerPatchStoryboard: (id: string, data: { instruction: string; sceneIndex?: number; apply?: boolean }) =>
    api.post<any>(`/api/create/storyboards/${encodeURIComponent(id)}/composer-patch`, data),
  approveStoryboard: (id: string, note?: string) =>
    api.post<any>(`/api/create/storyboards/${encodeURIComponent(id)}/approve`, { note }),
  listGraphs: (projectId: string) =>
    api.get<{ graphs: any[]; latestGraph: any }>(`/api/create/graphs?projectId=${encodeURIComponent(projectId)}`),
  compileGraph: (data: Record<string, unknown>) => api.post<any>('/api/create/graphs/compile', data),
  invalidateGraphNodes: (graphId: string, data: { nodeIds: string[]; resetFailedOnly?: boolean }) =>
    api.post<any>(`/api/create/graphs/${encodeURIComponent(graphId)}/invalidate`, data),

  // Module M, N, O, Q: Preflight, Monitor, Timeline & Platform Exports
  runPreflight: (data: { projectId: string; planRevisionId: string; planHash: string }) =>
    api.post<any>('/api/create/render/preflight', data),
  getRenderMonitor: (projectId: string) =>
    api.get<any>(`/api/create/render/monitor?projectId=${encodeURIComponent(projectId)}`),
  cancelRenderJob: (jobId: string) =>
    api.post<any>(`/api/render-jobs/${encodeURIComponent(jobId)}/cancel`, {}),
  retryRenderJob: (jobId: string) =>
    api.post<any>(
      `/api/render-jobs/${encodeURIComponent(jobId)}/retry`,
      { idempotencyKey: `cm_retry_${jobId}_${Date.now()}` },
      { headers: { 'Idempotency-Key': `cm_retry_${jobId}_${Date.now()}` } },
    ),
  listTimelines: (projectId: string) =>
    api.get<{ timelines: any[]; revisions: any[]; activeCursor?: any }>(`/api/create/timelines?projectId=${encodeURIComponent(projectId)}`),
  initializeTimeline: (data: { projectId: string; storyboardRevisionId?: string | null }) =>
    api.post<any>('/api/create/timelines/initialize', data),
  mutateTimeline: (id: string, data: Record<string, unknown>) =>
    api.post<any>(`/api/create/timelines/${encodeURIComponent(id)}/revisions`, data),
  undoTimeline: (id: string) =>
    api.post<any>(`/api/create/timelines/${encodeURIComponent(id)}/undo`, { triggerSelectiveGraphCheck: true }),
  redoTimeline: (id: string) =>
    api.post<any>(`/api/create/timelines/${encodeURIComponent(id)}/redo`, { triggerSelectiveGraphCheck: true }),
  restoreTimeline: (id: string, revisionNumber: number) =>
    api.post<any>(`/api/create/timelines/${encodeURIComponent(id)}/restore`, { revisionNumber }),
  composerPatchTimeline: (
    id: string,
    data: {
      instruction: string;
      selectedClipIds?: string[];
      selectedTrackIds?: string[];
      timeRangeSec?: { start: number; end: number } | null;
      playheadSec?: number | null;
      apply?: boolean;
    },
  ) =>
    api.post<any>(`/api/create/timelines/${encodeURIComponent(id)}/composer-patch`, data),
  listPlatformSpecs: () => api.get<{ platforms: any[] }>('/api/create/exports/platforms'),
  listExports: (projectId: string) =>
    api.get<{ exports: any[] }>(`/api/create/exports?projectId=${encodeURIComponent(projectId)}`),
  createExport: (data: Record<string, unknown>) => api.post<any>('/api/create/exports', data),
  createBatchExports: (data: Record<string, unknown>) => api.post<any>('/api/create/exports/batch', data),
};
