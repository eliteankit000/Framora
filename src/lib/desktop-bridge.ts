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
  telemetryOptIn: boolean;
  crashReportsOptIn: boolean;
  byokEnabled: boolean;
  advancedToolsEnabled: boolean;
  autoCheckUpdates: boolean;
  updateChannel: 'stable' | 'beta';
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
};
