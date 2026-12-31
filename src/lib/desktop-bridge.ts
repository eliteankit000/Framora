/**
 * Typed thin bridge between the React frontend and the Tauri v2 Rust core.
 * Safe no-op/typed error when running in the web browser build (zero Node runtime required).
 * Never exposes raw filesystem, shell, process, or secret-read APIs.
 */

export interface DesktopAppInfo {
  productName: string;
  version: string;
  os: string;
  arch: string;
  isDesktop: boolean;
  phaseStatus: string;
}

export interface DesktopStartupMetrics {
  processStartUnixMs: number;
  coldWebviewProfile: boolean;
  migrationDoneMs: number | null;
  dbReadyMs: number | null;
  backendReadyMs: number | null;
  setupEnterMs: number | null;
  shellInitializedMs: number | null;
  pageLoadStartedMs: number | null;
  pageLoadFinishedMs: number | null;
  frontendReportReceivedMs: number | null;
  webviewDomReadyRelMs: number | null;
  frontendFirstPaintRelMs: number | null;
  workspaceInteractiveRelMs: number | null;
}

export interface DesktopSettings {
  schemaVersion: 1;
  cloudApiOrigin: string | null;
  updateFeedOrigin: string | null;
  telemetryOptIn: boolean;
  crashReportsOptIn: boolean;
  byokEnabled: boolean;
  advancedToolsEnabled: boolean;
  autoCheckUpdates: boolean;
  updateChannel: 'stable' | 'beta';
}

export interface DesktopUpdateStatus {
  enabled: boolean;
  configuredOrigin: string | null;
  channel: string;
  message: string;
}

export interface CatalogToolSpec {
  id: string;
  name: string;
  version: string;
  publisher: string;
  trustTier: string;
  license: string;
  copyleftWarning: string | null;
  supportStatus: 'supported' | 'disabled' | 'unsupported';
  unsupportedReason: string | null;
  installMethod: 'zip_archive' | 'python_packages' | 'unsupported';
  sourceUrl: string | null;
  expectedSha256: string | null;
}

export interface InstallPreview {
  previewId: string;
  toolId: string;
  toolName: string;
  version: string;
  publisher: string;
  trustTier: string;
  license: string;
  copyleftWarning: string | null;
  sourceUrl: string;
  expectedSha256: string | null;
  installDir: string;
  exactCommand: string;
  commandSha256: string;
  isCommandMode: boolean;
  adminBlocked: boolean;
  internetOnlyDuringInstall: boolean;
  runtimeNetworkOff: boolean;
}

export interface InstallApprovalReceipt {
  previewId: string;
  toolId: string;
  version: string;
  commandSha256: string;
  approvalNonce: string;
  actor: 'human_user';
  triggerSource: 'interactive_user_click' | 'advanced_user_command_bar';
}

export interface InstalledToolRecord {
  toolId: string;
  version: string;
  trustTier: string;
  publisher: string;
  license: string;
  sourceUrl: string;
  sha256: string;
  installDir: string;
  healthStatus: string;
  installedAt: string;
  commandSha256: string | null;
  installLogPath: string | null;
}

export type AllowlistedSecretKey =
  | 'session_token'
  | 'refresh_token'
  | 'byok_openai'
  | 'byok_anthropic'
  | 'byok_elevenlabs';

export interface DesktopDiagnosticsBundle {
  generatedAt: string;
  app: DesktopAppInfo;
  telemetryOptIn: boolean;
  redactedLogTail: string;
}

export interface DesktopProjectSummary {
  id: string;
  title: string;
  aspectRatio: string;
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  activeRevisionId: string | null;
  updatedAt: string;
}

export interface DesktopProjectDiskUsage {
  assetsBytes: number;
  outputsBytes: number;
  cacheBytes: number;
  revisionsBytes: number;
  otherBytes: number;
  totalBytes: number;
}

export interface DesktopHardwareProfile {
  os: string;
  arch: string;
  logicalCpus: number;
  totalRamMb: number;
  recommendedThreads: number;
  maxHeavyWorkers: number;
  maxConcurrentGpuJobs: number;
}

export interface DesktopEngineRecord {
  id: string;
  displayName: string;
  enabled: boolean;
  status: 'ready' | 'missing' | 'sandbox_failed' | 'disabled';
  sandboxTested: boolean;
  version: string | null;
  binaryPath: string | null;
  reason: string | null;
}

export interface DesktopCapabilitiesReport {
  hardware: DesktopHardwareProfile;
  registry: {
    engines: Record<string, DesktopEngineRecord>;
  };
}

export interface DesktopAssetRecord {
  assetId: string;
  originalName: string;
  sha256: string;
  bytes: number;
  ext: string;
  storedRelPath: string;
  role: string;
  rightsConfirmed: boolean;
  importedAt: string;
}

export interface DesktopRevisionRecord {
  revisionId: string;
  parentRevisionId: string | null;
  contentHash: string;
  summary: string;
  approvedByActorKind: string;
  approvedAt: string;
  files: string[];
  rolledBackFrom: string | null;
}

export interface DesktopAssetIntegrityReport {
  checkedAssets: number;
  verifiedBytes: number;
  ok: boolean;
  errors: string[];
}

export interface DesktopProjectOpenBundle {
  manifest: DesktopProjectSummary & { schemaVersion: number; createdAt: string };
  currentContentHash: string;
  timeline: Record<string, unknown>;
  script: Record<string, unknown>;
  assets: DesktopAssetRecord[];
  revisions: DesktopRevisionRecord[];
  autosaveDraft: { savedAt: string; payloadSha256: string; payload: unknown } | null;
  latestOutputs: string[];
  integrityOk: boolean;
  integrityErrors: string[];
}

export interface CuratedSkillSpec {
  id: string;
  name: string;
  version: string;
  description: string;
  trustTier: 'tier1_curated' | 'tier2_unverified';
  supportStatus: 'supported' | 'disabled';
  disabledReason: string | null;
  requiredEngines: string[];
  defaultEngine: string;
  category: string;
}

export interface InstalledSkillRecord {
  skillId: string;
  version: string;
  trustTier: string;
  sha256: string;
  enabled: boolean;
  revoked: boolean;
  revokeReason: string | null;
  installDir: string;
  installedAt: string;
}

export interface TimelineSceneInput {
  index: number;
  durationSec: number;
  title: string;
  bodyText: string;
  engineId: string;
  bgHex?: string;
  accentHex?: string;
}

export type PatchOperation =
  | { op: 'set_script'; title: string; narrationText: string; segments: string[] }
  | { op: 'set_timeline_scenes'; scenes: TimelineSceneInput[] }
  | { op: 'set_render_profile'; width: number; height: number; fpsNum: number; fpsDen: number; engineId: string }
  | { op: 'attach_local_asset'; assetId: string; role: string };

export interface AiPatchProposal {
  summary: string;
  skillId: string;
  baseRevisionId: string | null;
  baseContentHash: string;
  proposedBy: 'human_user' | 'ai_assistant';
  operations: PatchOperation[];
}

export interface PatchDryRunPreview {
  proposalSha256: string;
  summary: string;
  skillId: string;
  baseRevisionId: string | null;
  baseContentHash: string;
  changedFiles: string[];
  beforeTimeline: Record<string, unknown>;
  afterTimeline: Record<string, unknown>;
  beforeScript: Record<string, unknown>;
  afterScript: Record<string, unknown>;
  proposedWidth: number;
  proposedHeight: number;
  proposedFpsNum: number;
  proposedFpsDen: number;
}

export interface AppliedPatchResult {
  revision: DesktopRevisionRecord;
  newContentHash: string;
  proposalSha256: string;
  backupDirName: string;
}

export interface LocalRenderResult {
  jobId: string;
  revisionId: string;
  outputRelPath: string;
  outputFullPath: string;
  qaReport: {
    overallPass: boolean;
    fullDecodePass: boolean;
    durationSec: number;
    width: number;
    height: number;
    videoCodec: string;
    audioCodec: string | null;
    integratedLufs: number | null;
    sha256: string;
  };
  usedKokoro: boolean;
  usedBlender: boolean;
}

export interface ReverseAnalyzeResult {
  jobId: string;
  asset: DesktopAssetRecord;
  visionReport: {
    width: number;
    height: number;
    fps: number;
    decodedFrames: number;
    sceneCount: number;
    scenes: Array<{ index: number; startSec: number; endSec: number }>;
  };
  transcriptReport: { text: string; wordCount: number; language: string } | null;
  reportRelPath: string;
}

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  return candidate && typeof candidate.invoke === 'function' ? candidate : null;
}

export function isTauriDesktop(): boolean {
  return getTauriInternals() !== null;
}

async function invokeDesktop<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = getTauriInternals();
  if (!internals) {
    throw new Error(`Desktop IPC command "${cmd}" is unavailable outside the Tauri shell.`);
  }
  return internals.invoke<T>(cmd, args);
}

export const desktopApi = {
  appInfo: () => invokeDesktop<DesktopAppInfo>('app_info'),
  getSettings: () => invokeDesktop<DesktopSettings>('get_settings'),
  updateSettings: (next: DesktopSettings) => invokeDesktop<DesktopSettings>('update_settings', { next }),
  keychainSet: (key: AllowlistedSecretKey, value: string) =>
    invokeDesktop<void>('keychain_set', { key, value }),
  keychainHas: (key: AllowlistedSecretKey) =>
    invokeDesktop<boolean>('keychain_has', { key }),
  keychainDelete: (key: AllowlistedSecretKey) =>
    invokeDesktop<void>('keychain_delete', { key }),
  openSystemBrowserSignIn: (state: string, path?: '/signin' | '/signup' | '/auth/desktop') =>
    invokeDesktop<void>('open_system_browser_signin', { req: { state, path } }),
  logEvent: (level: 'info' | 'warn' | 'error', message: string) =>
    invokeDesktop<void>('log_frontend_event', { level, message }),
  exportRedactedDiagnostics: () =>
    invokeDesktop<DesktopDiagnosticsBundle>('export_redacted_diagnostics'),
  projectCreate: (req: {
    title: string;
    aspectRatio: string;
    width: number;
    height: number;
    fpsNum: number;
    fpsDen: number;
  }) => invokeDesktop<DesktopProjectSummary>('project_create', { req }),
  projectList: () => invokeDesktop<DesktopProjectSummary[]>('project_list'),
  projectDiskUsage: (projectId: string) =>
    invokeDesktop<DesktopProjectDiskUsage>('project_disk_usage', { projectId }),
  projectPurgeCache: (projectId: string) =>
    invokeDesktop<number>('project_purge_cache', { projectId }),
  projectCreateBackup: (projectId: string) =>
    invokeDesktop<string>('project_create_backup', { projectId }),
  updateStatus: () => invokeDesktop<DesktopUpdateStatus>('update_status'),
  toolsListCatalog: () => invokeDesktop<CatalogToolSpec[]>('tools_list_catalog'),
  toolsListInstalled: () => invokeDesktop<InstalledToolRecord[]>('tools_list_installed'),
  toolsPreviewStoreInstall: (req: {
    toolId: string;
    sourceUrlOverride?: string;
    expectedSha256Override?: string;
    isUpdate?: boolean;
  }) =>
    invokeDesktop<InstallPreview>('tools_preview_store_install', {
      req: {
        ...req,
        triggerSource: 'interactive_user_click',
        actor: 'human_user',
      },
    }),
  toolsPreviewCommandInstall: (rawCommand: string) =>
    invokeDesktop<InstallPreview>('tools_preview_command_install', {
      req: {
        rawCommand,
        triggerSource: 'advanced_user_command_bar',
        actor: 'human_user',
      },
    }),
  toolsApprovePreview: (
    previewId: string,
    triggerSource: 'interactive_user_click' | 'advanced_user_command_bar',
  ) =>
    invokeDesktop<InstallApprovalReceipt>('tools_approve_preview', {
      req: { previewId, triggerSource, actor: 'human_user' },
    }),
  toolsExecuteInstall: (receipt: InstallApprovalReceipt) =>
    invokeDesktop<InstalledToolRecord>('tools_execute_install', { receipt }),
  toolsUninstall: (toolId: string, version: string) =>
    invokeDesktop<void>('tools_uninstall', { toolId, version }),
  toolsReadInstallLog: (toolId: string, version: string) =>
    invokeDesktop<string>('tools_read_install_log', { toolId, version }),
  desktopCapabilities: (forceProbe = false) =>
    invokeDesktop<DesktopCapabilitiesReport>('desktop_capabilities', { forceProbe }),
  projectOpen: (projectId: string) =>
    invokeDesktop<DesktopProjectOpenBundle>('project_open', { projectId }),
  projectUpdateMetadata: (req: {
    projectId: string;
    title?: string;
    aspectRatio?: string;
    width?: number;
    height?: number;
    fpsNum?: number;
    fpsDen?: number;
  }) => invokeDesktop<DesktopProjectSummary>('project_update_metadata', { req }),
  projectSaveAutosave: (projectId: string, payload: unknown) =>
    invokeDesktop<{ savedAt: string; payloadSha256: string; payload: unknown }>(
      'project_save_autosave',
      { projectId, payload },
    ),
  projectRecoverAutosave: (projectId: string, clear = false) =>
    invokeDesktop<{ savedAt: string; payloadSha256: string; payload: unknown } | null>(
      'project_recover_autosave',
      { projectId, clear },
    ),
  projectVerifyIntegrity: (projectId: string) =>
    invokeDesktop<DesktopAssetIntegrityReport>('project_verify_integrity', { projectId }),
  projectImportAsset: (req: {
    projectId: string;
    sourceFilePath: string;
    role: string;
    rightsConfirmed: boolean;
  }) => invokeDesktop<DesktopAssetRecord>('project_import_asset', { req }),
  projectExportZip: (projectId: string) =>
    invokeDesktop<string>('project_export_zip', { projectId }),
  projectImportZip: (zipPath: string) =>
    invokeDesktop<DesktopProjectSummary>('project_import_zip', { zipPath }),
  skillsListCurated: () => invokeDesktop<CuratedSkillSpec[]>('skills_list_curated'),
  skillsListInstalled: () => invokeDesktop<InstalledSkillRecord[]>('skills_list_installed'),
  skillsPreviewPatch: (projectId: string, proposal: AiPatchProposal) =>
    invokeDesktop<PatchDryRunPreview>('skills_preview_patch', { projectId, proposal }),
  skillsApproveAndApplyPatch: (
    projectId: string,
    submission: {
      proposal: AiPatchProposal;
      expectedProposalSha256: string;
      actor: 'human_user';
      approvalNonce: string;
    },
  ) => invokeDesktop<AppliedPatchResult>('skills_approve_and_apply_patch', { projectId, submission }),
  skillsRollbackPatch: (projectId: string, targetRevisionId: string) =>
    invokeDesktop<AppliedPatchResult>('skills_rollback_patch', {
      projectId,
      targetRevisionId,
      actor: 'human_user',
    }),
  skillsRevoke: (skillId: string, reason: string) =>
    invokeDesktop<void>('skills_revoke', { skillId, reason }),
  desktopRenderProject: (req: {
    projectId: string;
    expectedContentHash: string;
    requireVoiceover?: boolean;
    allowHardware?: boolean;
  }) => invokeDesktop<LocalRenderResult>('desktop_render_project', { req }),
  desktopReverseAnalyzeFile: (projectId: string, localVideoPath: string) =>
    invokeDesktop<ReverseAnalyzeResult>('desktop_reverse_analyze_file', {
      projectId,
      localVideoPath,
    }),
  getStartupMetrics: () => invokeDesktop<DesktopStartupMetrics>('get_startup_metrics'),
  reportStartupMetrics: (report: {
    domReadyRelMs?: number | null;
    firstPaintRelMs?: number | null;
    workspaceInteractiveRelMs?: number | null;
  }) => invokeDesktop<DesktopStartupMetrics>('report_frontend_startup_metrics', { report }),
};
