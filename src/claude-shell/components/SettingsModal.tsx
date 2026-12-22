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
} from 'lucide-react';
import { ThemeMode, UserProfile } from '../types';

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
