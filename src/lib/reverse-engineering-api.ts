import { api } from './api';

export interface ReAnalyzerCapability {
  id: string;
  group: string;
  label: string;
  state: 'measured' | 'inferred' | 'unavailable' | 'blocked';
  engine: string;
  reason: string;
}

export interface ReverseEngineeringCapabilities {
  authorized: boolean;
  internalOnly: boolean;
  publicEnabled: boolean;
  killSwitchActive: boolean;
  reason: string;
  userRole: string;
  entitlementSource: string;
  environment: {
    ffmpegAvailable: boolean;
    pythonAvailable: boolean;
    dockerAvailable: boolean;
    cloudRenderConfigured: boolean;
    openaiConfigured: boolean;
    anthropicConfigured: boolean;
  };
  analyzers: ReAnalyzerCapability[];
  demoPack: {
    packId: string;
    title: string;
    attribution: string;
    aspectRatio: '9:16';
    durationSec: 10;
  };
}

export const reverseEngineeringApi = {
  getCapabilities: () =>
    api.get<ReverseEngineeringCapabilities>('/api/reverse-engineering/capabilities'),
  switchMode: (conversationId: string, mode: 'create' | 'edit' | 'reverse_engineering') =>
    api.patch<{ mode: 'create' | 'edit' | 'reverse_engineering'; conversationId: string; projectId: string; context: any }>(
      `/api/composer/sessions/${encodeURIComponent(conversationId)}/mode`,
      { mode },
    ),

  // Multi-video reference sets & jobs
  listSets: (projectId?: string | null) =>
    api.get<{ sets: any[] }>(`/api/reverse-engineering/sets${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  createSet: (data: {
    title?: string;
    notes?: string;
    projectId?: string | null;
    conversationId?: string | null;
    modeGoal?: 'extract_style' | 'build_template' | 'style_and_template';
    targetAspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
    sources: Array<{
      assetId: string;
      role?: 'overall' | 'pacing' | 'color' | 'typography' | 'transitions' | 'audio' | 'camera';
      resourceType?: 'video' | 'image' | 'audio' | 'script' | 'document' | 'instruction' | 'production_asset' | 'style_package' | 'other';
      userLabel?: string;
      purposeNote?: string;
      focusSelection?: {
        startSec?: number;
        endSec?: number;
        frames?: number[];
        passageRange?: string;
        note?: string;
      };
      rightsConfirmed: boolean;
    }>;
    autoStart?: boolean;
    idempotencyKey?: string;
    styleName?: string;
  }) => api.post<any>('/api/reverse-engineering/sets', data),
  getSet: (setId: string) => api.get<any>(`/api/reverse-engineering/sets/${encodeURIComponent(setId)}`),
  addSetResources: (
    setId: string,
    resources: Array<{
      assetId: string;
      role?: 'overall' | 'pacing' | 'color' | 'typography' | 'transitions' | 'audio' | 'camera';
      resourceType?: 'video' | 'image' | 'audio' | 'script' | 'document' | 'instruction' | 'production_asset' | 'style_package' | 'other';
      userLabel?: string;
      purposeNote?: string;
      focusSelection?: { startSec?: number; endSec?: number; frames?: number[]; passageRange?: string; note?: string };
      rightsConfirmed: boolean;
    }>,
  ) => api.post<{ resources: any[] }>(`/api/reverse-engineering/sets/${encodeURIComponent(setId)}/resources`, { resources }),
  updateSetResource: (
    setId: string,
    sourceId: string,
    data: {
      userLabel?: string;
      purposeNote?: string;
      role?: 'overall' | 'pacing' | 'color' | 'typography' | 'transitions' | 'audio' | 'camera';
      focusSelection?: { startSec?: number; endSec?: number; frames?: number[]; passageRange?: string; note?: string };
      lifecycleState?: 'active' | 'removed';
    },
  ) =>
    api.patch<{ resource: any }>(
      `/api/reverse-engineering/sets/${encodeURIComponent(setId)}/resources/${encodeURIComponent(sourceId)}`,
      data,
    ),
  getJob: (jobId: string) => api.get<{ job: any }>(`/api/reverse-engineering/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) =>
    api.post<{ job: any }>(`/api/reverse-engineering/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
  triggerWorkerStep: () =>
    api.post<{ processed: boolean; jobId?: string; status?: string }>('/api/reverse-engineering/worker/step', {}),

  // My Styles, Progress & Coverage Analyzer, 14-Domain Intelligence, Approvals, Test Lab, Save & Pin
  listStyles: () => api.get<{ styles: any[] }>('/api/reverse-engineering/styles'),
  getStyle: (styleId: string) => api.get<any>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}`),
  getStyleProgress: (styleId: string) =>
    api.get<{
      progress: any;
      coverage: any;
      rendererReport: any;
      analyzerCapabilities: ReAnalyzerCapability[];
      approval: any | null;
      spec14Domains: Record<string, Record<string, any>>;
      domainStates: Record<string, { domain: string; state: string; skipReason?: string }>;
      propertyEvidence: any[];
      trainingSessions: any[];
    }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/progress`),
  updateStyleDomain: (
    styleId: string,
    data: {
      domain: string;
      state: 'detected' | 'inferred' | 'missing' | 'not_applicable' | 'user_skipped' | 'unsupported' | 'unverified';
      skipReason?: string;
      expectedBaseHash?: string;
    },
  ) => api.patch<any>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/domains`, data),
  approveStyleRevision: (
    styleId: string,
    data: { expectedRevisionId?: string; expectedContentHash?: string; acknowledgedLimitations?: string[] },
  ) => api.post<{ approval: any }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/approve-revision`, data),
  runTestLab: (
    styleId: string,
    testType: 'style_showcase' | 'typography_test' | 'motion_test' | 'audio_test' | 'full_scene_test' | 'script_to_video_test' = 'style_showcase',
    options?: { aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5'; durationSec?: number },
  ) =>
    api.post<{ preview: any }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/test-runs`, {
      testType,
      ...(options?.aspectRatio ? { aspectRatio: options.aspectRatio } : {}),
      ...(options?.durationSec ? { durationSec: options.durationSec } : {}),
    }),
  saveStyleMetadata: (
    styleId: string,
    data: {
      name: string;
      productionType: '2d' | '3d' | '2.5d';
      styleCategory: string;
      description?: string;
      preferredTargetMode?: 'create' | 'edit' | null;
      visibilityIntent?: 'private' | 'public_review';
    },
  ) => api.post<{ style: any }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/save`, data),
  pinProjectStyle: (projectId: string, data: { styleProfileId: string; revisionId?: string; targetMode: 'create' | 'edit' }) =>
    api.post<any>(`/api/reverse-engineering/projects/${encodeURIComponent(projectId)}/pin-style`, data),
  renderPreview: (
    styleId: string,
    options?: { aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5'; durationSec?: number; testType?: string },
  ) => api.post<{ preview: any }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/preview`, options || {}),
  proposeDiff: (styleId: string, data: { prompt: string; expectedBaseHash?: string }) =>
    api.post<any>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/proposals`, data),
  decideProposal: (
    styleId: string,
    proposalId: string,
    data: { decision: 'approve' | 'reject'; expectedBaseHash?: string },
  ) =>
    api.post<any>(
      `/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/proposals/${encodeURIComponent(proposalId)}/decide`,
      data,
    ),
  rollbackRevision: (styleId: string, data: { targetRevisionId: string; expectedBaseHash?: string }) =>
    api.post<{ revision: any }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/rollback`, data),
  applyStyle: (styleId: string, data: { projectId: string; targetMode: 'create' | 'edit' }) =>
    api.post<any>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/apply`, data),
  submitStyleForReview: (
    styleId: string,
    data: { title?: string; description?: string; category?: string; rightsAttested: boolean; submissionNotes?: string },
  ) => api.post<{ submission: any }>(`/api/reverse-engineering/styles/${encodeURIComponent(styleId)}/submit`, data),

  // Personal Video Templates (separate library)
  listTemplates: () => api.get<{ templates: any[] }>('/api/reverse-engineering/templates'),
  createTemplate: (data: {
    name: string;
    description?: string;
    projectId?: string | null;
    sourceStyleProfileId?: string | null;
    defaultAspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
    targetDurationSec?: number;
  }) => api.post<any>('/api/reverse-engineering/templates', data),

  // Curated catalog & Admin moderation
  getCuratedCatalog: () => api.get<{ styles: any[] }>('/api/reverse-engineering/catalog'),
  listAdminSubmissions: () => api.get<{ submissions: any[] }>('/api/reverse-engineering/admin/submissions'),
  reviewSubmission: (
    submissionId: string,
    data: { decision: 'approve_publish' | 'request_changes' | 'reject' | 'disable_published'; reviewNotes?: string },
  ) =>
    api.post<any>(`/api/reverse-engineering/admin/submissions/${encodeURIComponent(submissionId)}/review`, data),
};
