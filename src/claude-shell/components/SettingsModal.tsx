import React, { useState } from 'react';
import {
  X,
  Sliders,
  Palette,
  Plug,
  Paintbrush,
  Shield,
  BarChart3,
  CreditCard,
  Key,
  Sun,
  Moon,
  Check,
  Sparkles,
  Wrench,
  Terminal,
  Trash2,
} from 'lucide-react';
import { ThemeMode, UserProfile } from '../types';
import {
  CatalogToolSpec,
  desktopApi,
  DesktopSettings,
  DesktopUpdateStatus,
  InstallPreview,
  InstalledToolRecord,
  isTauriDesktop,
} from '../../lib/desktop-bridge';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: string;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  user: UserProfile;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'general',
  theme,
  onThemeChange,
  user,
}) => {
  const normalizedInitial = initialTab === 'connectors' ? 'integrations' : initialTab;
  const [activeTab, setActiveTab] = useState(normalizedInitial);
  const [aspectDefault, setAspectDefault] = useState('9:16');
  const [brandColor, setBrandColor] = useState('#D97757');
  const [reviewRenderCuts, setReviewRenderCuts] = useState(true);
  const inDesktop = isTauriDesktop();
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings | null>(null);
  const [updateStatus, setUpdateStatus] = useState<DesktopUpdateStatus | null>(null);
  const [toolCatalog, setToolCatalog] = useState<CatalogToolSpec[]>([]);
  const [installedTools, setInstalledTools] = useState<InstalledToolRecord[]>([]);
  const [commandInput, setCommandInput] = useState('');
  const [pendingPreview, setPendingPreview] = useState<InstallPreview | null>(null);
  const [installLogText, setInstallLogText] = useState<string | null>(null);
  const [toolsMessage, setToolsMessage] = useState<string | null>(null);
  const [toolsBusy, setToolsBusy] = useState(false);

  const refreshDesktopTools = React.useCallback(async () => {
    if (!inDesktop) return;
    try {
      const [settings, upd, catalog, installed] = await Promise.all([
        desktopApi.getSettings(),
        desktopApi.updateStatus(),
        desktopApi.toolsListCatalog(),
        desktopApi.toolsListInstalled(),
      ]);
      setDesktopSettings(settings);
      setUpdateStatus(upd);
      setToolCatalog(catalog);
      setInstalledTools(installed);
    } catch (err) {
      setToolsMessage(err instanceof Error ? err.message : String(err));
    }
  }, [inDesktop]);

  React.useEffect(() => {
    if (isOpen && activeTab === 'tools') {
      void refreshDesktopTools();
    }
  }, [isOpen, activeTab, refreshDesktopTools]);

  React.useEffect(() => {
    setActiveTab(initialTab === 'connectors' ? 'integrations' : initialTab);
  }, [initialTab]);

  React.useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const tabs = [
    { id: 'general', label: 'General', icon: <Sliders size={14} strokeWidth={1.75} /> },
    { id: 'appearance', label: 'Appearance', icon: <Palette size={14} strokeWidth={1.75} /> },
    { id: 'brand_kit', label: 'Brand kit', icon: <Paintbrush size={14} strokeWidth={1.75} /> },
    { id: 'integrations', label: 'Integrations', icon: <Plug size={14} strokeWidth={1.75} /> },
    { id: 'tools', label: 'Desktop Tools', icon: <Wrench size={14} strokeWidth={1.75} /> },
    { id: 'permissions', label: 'Render policy', icon: <Shield size={14} strokeWidth={1.75} /> },
    { id: 'usage', label: 'Usage & Quota', icon: <BarChart3 size={14} strokeWidth={1.75} /> },
    { id: 'billing', label: 'Subscription', icon: <CreditCard size={14} strokeWidth={1.75} /> },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
      className="fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-fadeIn select-none"
      style={{ zIndex: 'var(--z-modal, 60)' as any }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[90dvh] h-[560px] rounded-xl overflow-hidden shadow-2xl flex flex-col border border-[var(--cc-border-strong)]"
        style={{ backgroundColor: 'var(--cc-card)' }}
      >
        {/* Header */}
        <div className="h-12 px-5 flex items-center justify-between claude-hairline-b bg-[var(--cc-sidebar)] shrink-0">
          <span id="settings-modal-title" className="font-semibold text-[14.5px] text-[var(--cc-text)]">
            Workspace Preferences & Account
          </span>
          <button
            type="button"
            aria-label="Close preferences"
            onClick={onClose}
            className="p-1.5 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card)] transition-colors"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Body with responsive navigation */}
        <div className="flex-1 flex flex-col sm:flex-row overflow-hidden">
          {/* Left / Top Nav */}
          <div className="sm:w-52 claude-hairline-b sm:border-b-0 sm:claude-hairline-r bg-[var(--cc-sidebar)] p-2 flex sm:flex-col gap-1 sm:space-y-0.5 overflow-x-auto sm:overflow-y-auto claude-scroll shrink-0">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-control text-[13px] font-medium transition-colors text-left ${
                    isActive
                      ? 'bg-[var(--cc-card)] text-[var(--cc-accent)] font-semibold shadow-xs'
                      : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card)]/40'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Right Tab Content */}
          <div className="flex-1 p-6 overflow-y-auto claude-scroll text-[13.5px] leading-relaxed">
            {/* General Tab */}
            {activeTab === 'general' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">
                    Creator Profile
                  </h3>
                  <p className="text-[12.5px] text-[var(--cc-muted)] mt-1">
                    Manage your account details and social motion channels.
                  </p>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[12px] font-medium text-[var(--cc-muted)] mb-1">
                      Creator / Brand Name
                    </label>
                    <input
                      type="text"
                      defaultValue={user.name}
                      className="w-full max-w-sm px-3 py-1.5 rounded-control bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-text)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[var(--cc-muted)] mb-1">
                      Account Email
                    </label>
                    <input
                      type="email"
                      defaultValue={user.email}
                      disabled
                      className="w-full max-w-sm px-3 py-1.5 rounded-control bg-[var(--cc-sidebar)]/50 border border-[var(--cc-border)] text-[var(--cc-muted)]"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Appearance Tab */}
            {activeTab === 'appearance' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">Studio Theme</h3>
                  <p className="text-[12.5px] text-[var(--cc-muted)] mt-1">
                    Select your preferred interface color theme.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 max-w-md">
                  <button
                    onClick={() => onThemeChange('dark')}
                    className={`p-3.5 rounded-lg border flex items-center justify-between transition-all ${
                      theme === 'dark'
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)] font-medium text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] hover:bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Moon size={16} strokeWidth={1.75} />
                      <span>Dark Theme (Default)</span>
                    </div>
                    {theme === 'dark' && (
                      <Check size={14} strokeWidth={2} style={{ color: 'var(--cc-accent)' }} />
                    )}
                  </button>

                  <button
                    onClick={() => onThemeChange('light')}
                    className={`p-3.5 rounded-lg border flex items-center justify-between transition-all ${
                      theme === 'light'
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)] font-medium text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] hover:bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Sun size={16} strokeWidth={1.75} />
                      <span>Light Theme</span>
                    </div>
                    {theme === 'light' && (
                      <Check size={14} strokeWidth={2} style={{ color: 'var(--cc-accent)' }} />
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Brand Kit Tab */}
            {activeTab === 'brand_kit' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">
                    Brand Kit
                  </h3>
                  <p className="text-[12.5px] text-[var(--cc-muted)] mt-1">
                    Presets for brand colors, watermark logos, and kinetic font styles.
                  </p>
                </div>

                <div className="space-y-4 max-w-md">
                  <div>
                    <label className="block text-[12px] font-medium text-[var(--cc-muted)] mb-1">
                      Primary Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={brandColor}
                        onChange={(e) => setBrandColor(e.target.value)}
                        className="w-8 h-8 rounded-sm border border-[var(--cc-border)] cursor-pointer"
                      />
                      <span className="font-mono text-[13px]">{brandColor}</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-[var(--cc-muted)] mb-1">
                      Default Social Format
                    </label>
                    <select
                      value={aspectDefault}
                      onChange={(e) => setAspectDefault(e.target.value)}
                      className="px-3 py-1.5 rounded-control bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-text)] text-[13px]"
                    >
                      <option value="9:16">9:16 (Instagram Reels / TikTok / YouTube Shorts)</option>
                      <option value="1:1">1:1 (Square Carousel & Feed)</option>
                      <option value="16:9">16:9 (Landscape HD / YouTube)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Integrations Tab */}
            {activeTab === 'integrations' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">
                    Platform Exports & Provider Status
                  </h3>
                  <p className="text-[12.5px] text-[var(--cc-muted)] mt-1">
                    Direct social auto-publishing is excluded from MVP. Use the Exports tab to generate validated MP4 deliverables formatted for Instagram Reels, TikTok, and YouTube Shorts.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {[
                    { name: 'Instagram Reels Export Preset', desc: '9:16 validated MP4 download ready for upload', available: true },
                    { name: 'TikTok Export Preset', desc: '9:16 vertical export formatted via FFmpeg mastering', available: true },
                    { name: 'YouTube Shorts / 16:9 Preset', desc: '720x1280 & 1280x720 deterministic export profiles', available: true },
                    { name: 'Direct Cloud Social Publishing', desc: 'External OAuth channel posting not active in this build', available: false },
                  ].map((c) => (
                    <div
                      key={c.name}
                      className="p-3.5 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-medium text-[13.5px] text-[var(--cc-text)]">{c.name}</div>
                        <div className="text-[12px] text-[var(--cc-muted)]">{c.desc}</div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${
                          c.available
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                            : 'bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-muted)]'
                        }`}
                      >
                        {c.available ? 'Preset Ready' : 'Not Connected'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Permissions Tab */}
            {activeTab === 'permissions' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">
                    Render & Approval Policy
                  </h3>
                  <p className="text-[12.5px] text-[var(--cc-muted)] mt-1">
                    FRAMORA enforces explicit revision-hash approval before cloud rendering and strict server-side asset validation.
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="p-3 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-1">
                    <div className="font-medium text-[13.5px] text-[var(--cc-text)]">Explicit Plan & Revision Approval (Required)</div>
                    <div className="text-[12px] text-[var(--cc-muted)]">
                      Auto-approve is permanently disabled. Every Create, Edit, and Style Foundry render requires explicit user approval bound to the current revision SHA-256 hash.
                    </div>
                  </div>

                  <label className="flex items-start gap-3 p-3 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reviewRenderCuts}
                      onChange={(e) => setReviewRenderCuts(e.target.checked)}
                      className="mt-1"
                    />
                    <div>
                      <div className="font-medium text-[13.5px]">Review each scene before final 60fps export</div>
                      <div className="text-[12px] text-[var(--cc-muted)]">
                        Prompts for confirmation before running heavy GPU motion blur passes.
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {/* Desktop Tools & Updates Tab (Simple One-Click Store + Advanced Command Mode) */}
            {activeTab === 'tools' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">
                      Desktop Tool Store & Isolated Execution
                    </h3>
                    <p className="text-[12px] text-[var(--cc-muted)] mt-1">
                      Each tool installs as non-admin into its own isolated folder with checksums logged and runs offline inside AppContainerZeroCap.
                    </p>
                  </div>
                  {desktopSettings && (
                    <label className="flex items-center gap-2 text-[12px] px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={desktopSettings.advancedToolsEnabled}
                        onChange={async (e) => {
                          const updated = await desktopApi.updateSettings({
                            ...desktopSettings,
                            advancedToolsEnabled: e.target.checked,
                          });
                          setDesktopSettings(updated);
                        }}
                      />
                      <span>Advanced Mode</span>
                    </label>
                  )}
                </div>

                {!inDesktop && (
                  <div className="p-3 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[12px] text-[var(--cc-muted)]">
                    Local tool management is active inside the Windows Desktop Tauri shell. Web sessions run cleanly on cloud endpoints.
                  </div>
                )}

                {toolsMessage && (
                  <div className="p-2.5 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[12px] text-[var(--cc-text)] break-words">
                    {toolsMessage}
                  </div>
                )}

                {inDesktop && updateStatus && (
                  <div className="p-3 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-2">
                    <div className="text-[12.5px] font-medium text-[var(--cc-text)]">
                      Updates & Configurable Domain ({updateStatus.enabled ? 'Active' : 'Disabled'})
                    </div>
                    <div className="text-[11.5px] text-[var(--cc-muted)]">{updateStatus.message}</div>
                    {desktopSettings && (
                      <div className="flex items-center gap-2">
                        <input
                          type="url"
                          placeholder="Optional HTTPS update feed origin (empty = disabled)"
                          value={desktopSettings.updateFeedOrigin ?? ''}
                          onChange={(e) =>
                            setDesktopSettings({
                              ...desktopSettings,
                              updateFeedOrigin: e.target.value.trim() ? e.target.value : null,
                            })
                          }
                          className="flex-1 px-2.5 py-1 rounded-control bg-[var(--cc-card)] border border-[var(--cc-border)] text-[12px] text-[var(--cc-text)]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const saved = await desktopApi.updateSettings(desktopSettings);
                              setDesktopSettings(saved);
                              setUpdateStatus(await desktopApi.updateStatus());
                              setToolsMessage('Update configuration saved cleanly.');
                            } catch (err) {
                              setToolsMessage(err instanceof Error ? err.message : String(err));
                            }
                          }}
                          className="px-3 py-1 rounded-control border border-[var(--cc-border)] text-[12px] hover:bg-[var(--cc-card)]"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {inDesktop && pendingPreview && (
                  <div className="p-3.5 rounded-lg border border-[var(--cc-accent)] bg-[var(--cc-sidebar)] space-y-2">
                    <div className="text-[13px] font-semibold text-[var(--cc-text)]">
                      Confirm Exact Install Command — {pendingPreview.toolName} ({pendingPreview.version})
                    </div>
                    <div className="text-[11.5px] text-[var(--cc-muted)]">
                      License: {pendingPreview.license} | Admin Rights: Blocked | Network: Install-Only (OFF at runtime)
                    </div>
                    {pendingPreview.copyleftWarning && (
                      <div className="text-[11.5px] text-amber-300">{pendingPreview.copyleftWarning}</div>
                    )}
                    <pre className="p-2 rounded bg-[var(--cc-code-bg)] text-[11px] font-mono text-[var(--cc-text)] overflow-x-auto whitespace-pre-wrap break-all">
                      {pendingPreview.exactCommand}
                    </pre>
                    <div className="text-[11px] font-mono text-[var(--cc-muted)] break-all">
                      Target: {pendingPreview.installDir}
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={toolsBusy}
                        onClick={async () => {
                          setToolsBusy(true);
                          setToolsMessage(null);
                          try {
                            const trig = pendingPreview.isCommandMode
                              ? 'advanced_user_command_bar'
                              : 'interactive_user_click';
                            const receipt = await desktopApi.toolsApprovePreview(
                              pendingPreview.previewId,
                              trig,
                            );
                            const installed = await desktopApi.toolsExecuteInstall(receipt);
                            setPendingPreview(null);
                            setToolsMessage(
                              `Installed ${installed.toolId}@${installed.version} (health=${installed.healthStatus}).`,
                            );
                            await refreshDesktopTools();
                          } catch (err) {
                            setToolsMessage(err instanceof Error ? err.message : String(err));
                          } finally {
                            setToolsBusy(false);
                          }
                        }}
                        className="cc-btn-accent px-3 py-1 rounded-control text-[12px]"
                      >
                        {toolsBusy ? 'Installing...' : 'Approve & Install'}
                      </button>
                      <button
                        type="button"
                        disabled={toolsBusy}
                        onClick={() => setPendingPreview(null)}
                        className="px-3 py-1 rounded-control border border-[var(--cc-border)] text-[12px] text-[var(--cc-muted)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {inDesktop && desktopSettings?.advancedToolsEnabled && (
                  <div className="p-3 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-2">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--cc-text)]">
                      <Terminal size={13} strokeWidth={1.75} />
                      <span>Advanced Command Install (Non-Admin, Rewritten to Isolated Tool Folder)</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="e.g. pip install opencv-python-headless==5.1.0.95"
                        value={commandInput}
                        onChange={(e) => setCommandInput(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded-control bg-[var(--cc-card)] border border-[var(--cc-border)] font-mono text-[12px] text-[var(--cc-text)]"
                      />
                      <button
                        type="button"
                        disabled={toolsBusy || !commandInput.trim()}
                        onClick={async () => {
                          setToolsMessage(null);
                          try {
                            const prev = await desktopApi.toolsPreviewCommandInstall(commandInput);
                            setPendingPreview(prev);
                          } catch (err) {
                            setToolsMessage(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="px-3 py-1.5 rounded-control border border-[var(--cc-border)] text-[12px] hover:bg-[var(--cc-card)]"
                      >
                        Preview Exact Command
                      </button>
                    </div>
                  </div>
                )}

                {inDesktop && (
                  <div className="space-y-2">
                    {toolCatalog.map((tool) => {
                      const existing = installedTools.find((i) => i.toolId === tool.id);
                      const isSupported = tool.supportStatus === 'supported';
                      return (
                        <div
                          key={tool.id}
                          className="p-3 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-start justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="font-medium text-[13px] text-[var(--cc-text)]">
                              {tool.name}{' '}
                              <span className="font-mono text-[11px] text-[var(--cc-muted)]">
                                {tool.version} · {tool.license}
                              </span>
                            </div>
                            {tool.copyleftWarning && (
                              <div className="text-[11px] text-amber-300">{tool.copyleftWarning}</div>
                            )}
                            {tool.unsupportedReason && (
                              <div className="text-[11px] text-[var(--cc-muted)]">
                                {tool.unsupportedReason}
                              </div>
                            )}
                            {existing && (
                              <div className="text-[11px] font-mono text-emerald-400">
                                Installed ({existing.version}) · {existing.healthStatus}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isSupported && !existing && (
                              <button
                                type="button"
                                disabled={toolsBusy}
                                onClick={async () => {
                                  setToolsMessage(null);
                                  try {
                                    const prev = await desktopApi.toolsPreviewStoreInstall({
                                      toolId: tool.id,
                                    });
                                    setPendingPreview(prev);
                                  } catch (err) {
                                    setToolsMessage(
                                      err instanceof Error ? err.message : String(err),
                                    );
                                  }
                                }}
                                className="px-2.5 py-1 rounded-control border border-[var(--cc-border)] text-[11.5px] hover:bg-[var(--cc-card)]"
                              >
                                Install
                              </button>
                            )}
                            {isSupported && existing && (
                              <>
                                <button
                                  type="button"
                                  disabled={toolsBusy}
                                  onClick={async () => {
                                    const prev = await desktopApi.toolsPreviewStoreInstall({
                                      toolId: tool.id,
                                      isUpdate: true,
                                    });
                                    setPendingPreview(prev);
                                  }}
                                  className="px-2 py-1 rounded-control border border-[var(--cc-border)] text-[11px]"
                                >
                                  Update
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const log = await desktopApi.toolsReadInstallLog(
                                      existing.toolId,
                                      existing.version,
                                    );
                                    setInstallLogText(log);
                                  }}
                                  className="px-2 py-1 rounded-control border border-[var(--cc-border)] text-[11px]"
                                >
                                  Log
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Uninstall ${tool.id}`}
                                  onClick={async () => {
                                    await desktopApi.toolsUninstall(existing.toolId, existing.version);
                                    setToolsMessage(`Uninstalled ${existing.toolId}@${existing.version}`);
                                    await refreshDesktopTools();
                                  }}
                                  className="p-1.5 rounded-control border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-red-400"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </>
                            )}
                            {!isSupported && (
                              <span className="px-2 py-0.5 rounded-full text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-muted)] uppercase">
                                {tool.supportStatus}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {installLogText !== null && (
                  <pre className="p-2.5 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-code-bg)] text-[11px] font-mono text-[var(--cc-muted)] max-h-40 overflow-y-auto whitespace-pre-wrap">
                    {installLogText}
                  </pre>
                )}
              </div>
            )}

            {/* Usage & Quota / Subscription Tab */}
            {['usage', 'billing'].includes(activeTab) && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--cc-text)]">
                    {activeTab === 'usage' ? 'Monthly Render & Storage Quota' : `${user.plan} Plan & Billing`}
                  </h3>
                  <p className="text-[12.5px] text-[var(--cc-muted)] mt-1">
                    Live usage limits metered against your authenticated workspace account.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-4 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-2">
                    <div className="flex items-center justify-between text-[12px] text-[var(--cc-muted)]">
                      <span>Completed Cloud Renders</span>
                      <span className="font-mono text-[var(--cc-text)]">
                        {typeof user.rendersUsed === 'number' && typeof user.rendersLimit === 'number'
                          ? `${user.rendersUsed} / ${user.rendersLimit}`
                          : 'Metered'}
                      </span>
                    </div>
                    {typeof user.rendersUsed === 'number' && typeof user.rendersLimit === 'number' && user.rendersLimit > 0 && (
                      <div className="h-1.5 w-full rounded-full bg-[var(--cc-card)] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, Math.round((user.rendersUsed / user.rendersLimit) * 100))}%`,
                            backgroundColor: 'var(--cc-accent)',
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="p-4 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-2">
                    <div className="flex items-center justify-between text-[12px] text-[var(--cc-muted)]">
                      <span>Private Media Storage</span>
                      <span className="font-mono text-[var(--cc-text)]">
                        {typeof user.storageUsedBytes === 'number' && typeof user.storageLimitBytes === 'number'
                          ? `${(user.storageUsedBytes / (1024 * 1024)).toFixed(1)} MB / ${(user.storageLimitBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
                          : 'Private tenant bucket'}
                      </span>
                    </div>
                    {typeof user.storageUsedBytes === 'number' &&
                      typeof user.storageLimitBytes === 'number' &&
                      user.storageLimitBytes > 0 && (
                        <div className="h-1.5 w-full rounded-full bg-[var(--cc-card)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.round((user.storageUsedBytes / user.storageLimitBytes) * 100))}%`,
                              backgroundColor: 'var(--cc-accent)',
                            }}
                          />
                        </div>
                      )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="h-12 px-5 flex items-center justify-between claude-hairline-t bg-[var(--cc-sidebar)] shrink-0">
          <span className="text-[11px] text-[var(--cc-muted)]">
            Changes to workspace theme apply live; render policy approvals remain enforced server-side.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="cc-btn-accent px-4 py-1.5 rounded-control text-[13px] shadow-xs transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
