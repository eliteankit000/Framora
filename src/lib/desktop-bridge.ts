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
};
