import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Clapperboard,
  Clock,
  Plus,
} from 'lucide-react';
import type {
  AspectRatio,
  Session,
} from '../types';
import { AnimatedIcon } from '../../components/Icons';
import { FramoraLogo } from './Logo';

interface TopBarProps {
  session: Session;
  sessions?: Session[];
  onSelectSession?: (id: string) => void;
  onNewProject?: () => void;
  onReturnWorkspace?: () => void;
  onChangeProjectConfig?: (updates: {
    aspectRatio?: AspectRatio;
    durationSec?: number;
    videoFormat?: 'short' | 'long';
  }) => Promise<void> | void;
  isSidebarOpen: boolean;
  showProjectControls?: boolean;
  onToggleSidebar: () => void;
  onRenameSession: (id: string, newTitle: string) => void;
}

const ASPECT_OPTIONS: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5'];
const DURATION_OPTIONS = [15, 30, 60, 90, 180, 300];

export const TopBar: React.FC<TopBarProps> = ({
  session,
  sessions = [],
  onSelectSession,
  onNewProject,
  onReturnWorkspace,
  onChangeProjectConfig,
  isSidebarOpen,
  showProjectControls = true,
  onToggleSidebar,
  onRenameSession,
}) => {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [title, setTitle] = useState(session.title);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  const projectMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTitle(session.title);
  }, [session.title]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (projectMenuRef.current && !projectMenuRef.current.contains(event.target as Node)) {
        setProjectMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const uniqueProjectSessions = useMemo(() => {
    const byProject = new Map<string, Session>();
    for (const s of sessions) {
      if (s.isArchived) continue;
      const key = s.projectId || s.id;
      if (!byProject.has(key)) {
        byProject.set(key, s);
      }
    }
    if (byProject.size === 0 && session) {
      byProject.set(session.projectId || session.id, session);
    }
    return Array.from(byProject.values());
  }, [session, sessions]);

  const activeRatio: AspectRatio = session.aspectRatio || '9:16';
  const activeDurationSec = session.durationSec ?? 30;
  const activeFormat: 'short' | 'long' =
    session.videoFormat || (activeDurationSec > 60 ? 'long' : 'short');
  const durationChoices = useMemo(
    () =>
      DURATION_OPTIONS.includes(activeDurationSec)
        ? DURATION_OPTIONS
        : [...DURATION_OPTIONS, activeDurationSec].sort((a, b) => a - b),
    [activeDurationSec],
  );

  const handleTitleSubmit = () => {
    if (title.trim() && title !== session.title) {
      onRenameSession(session.id, title.trim());
    }
    setIsEditingTitle(false);
  };

  return (
    <header
      data-testid="unified-main-topbar"
      className="h-12 w-full px-3 flex items-center justify-between gap-2.5 shrink-0 rounded-none select-none z-[30] desktop-drag-region"
      style={{ backgroundColor: 'var(--cc-sidebar)' }}
    >
      {/* LEFT: Visible Reopen [Logo + Toggle] ONLY when sidebar is collapsed/closed + Project Header aligned cleanly above panel */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        {!isSidebarOpen && (
          <div className="flex items-center gap-1.5 shrink-0 pr-1">
            <button
              type="button"
              data-testid="topbar-brand-home"
              onClick={onReturnWorkspace}
              aria-label="FRAMORA workspace"
              title="FRAMORA workspace"
              className="framora-top-icon-btn h-7 w-7 cursor-pointer shrink-0"
            >
              <FramoraLogo size={20} showText={false} animate={false} />
            </button>
            <button
              type="button"
              data-testid="topbar-sidebar-toggle"
              aria-expanded={isSidebarOpen}
              aria-controls="workspace-sidebar"
              aria-label="Open sidebar"
              title="Open sidebar (Ctrl+B)"
              onClick={onToggleSidebar}
              className="framora-top-icon-btn h-7 w-7 cursor-pointer shrink-0"
            >
              <AnimatedIcon name="sidebar" size={16} strokeWidth={1.75} animation="sidebar" />
            </button>
          </div>
        )}

        {/* Project Name & Switcher Dropdown (hidden on New chat home & Library views unless active project is required) */}
        {showProjectControls && (
          <div className="relative min-w-0" ref={projectMenuRef}>
          {isEditingTitle ? (
            <input
              type="text"
              aria-label="Rename project title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={handleTitleSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleTitleSubmit();
                if (e.key === 'Escape') {
                  setTitle(session.title);
                  setIsEditingTitle(false);
                }
              }}
              autoFocus
              className="px-2 py-0.5 text-[13px] font-medium rounded-control bg-[var(--cc-card)] border border-[var(--cc-accent)] text-[var(--cc-text)] focus:outline-none max-w-[140px] sm:max-w-[220px]"
            />
          ) : (
            <button
              type="button"
              data-testid="topbar-project-dropdown-btn"
              aria-expanded={projectMenuOpen}
              aria-haspopup="menu"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="h-8 inline-flex items-center gap-1.5 px-2 rounded-tooltip text-[12.5px] sm:text-[13px] font-medium text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] border border-transparent hover:border-[var(--cc-border)] transition-colors min-w-0 max-w-[200px] sm:max-w-[300px] text-left cursor-pointer"
              title={`${session.projectTitle || session.title} — Switch project or edit specs`}
            >
              <Clapperboard
                size={13.5}
                strokeWidth={1.75}
                style={{ color: 'var(--cc-accent)' }}
                className="shrink-0 hidden sm:inline"
              />
              <span className="truncate">{session.projectTitle || session.title}</span>
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-[var(--cc-card)] border border-[var(--cc-border)] font-mono text-[10px] text-[var(--cc-muted)] shrink-0">
                {activeRatio} · {activeDurationSec}s
              </span>
              <ChevronDown size={12.5} strokeWidth={1.75} className="shrink-0 text-[var(--cc-muted)]" />
            </button>
          )}

          {projectMenuOpen && (
            <div
              role="menu"
              data-testid="topbar-project-menu"
              className="absolute left-0 top-10 w-72 py-2 rounded-md shadow-xl z-50 text-[12.5px] animate-fadeIn"
              style={{
                backgroundColor: 'var(--cc-card)',
                border: '1px solid var(--cc-border-strong)',
              }}
            >
              {/* Active Project Spec Strip */}
              <div className="px-3 pb-2 space-y-1.5">
                <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                  Project Output Specs
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="topbar-format-toggle"
                    onClick={() =>
                      void onChangeProjectConfig?.({
                        videoFormat: activeFormat === 'short' ? 'long' : 'short',
                      })
                    }
                    className="px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] cursor-pointer shrink-0"
                  >
                    {activeFormat === 'long' ? 'Long-form' : 'Short'}
                  </button>

                  <select
                    aria-label="Project aspect ratio"
                    data-testid="topbar-aspect-ratio-select"
                    value={activeRatio}
                    onChange={(e) =>
                      void onChangeProjectConfig?.({
                        aspectRatio: e.target.value as AspectRatio,
                      })
                    }
                    className="flex-1 px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] font-mono text-[11px] font-semibold text-[var(--cc-accent)] focus:outline-none cursor-pointer"
                  >
                    {ASPECT_OPTIONS.map((ratio) => (
                      <option key={ratio} value={ratio} className="bg-[var(--cc-card)] text-[var(--cc-text)]">
                        {ratio}
                      </option>
                    ))}
                  </select>

                  <label className="flex-1 inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)]">
                    <Clock size={10.5} className="text-[var(--cc-muted)] shrink-0" />
                    <select
                      aria-label="Project target duration"
                      data-testid="topbar-duration-select"
                      value={activeDurationSec}
                      onChange={(e) =>
                        void onChangeProjectConfig?.({
                          durationSec: Number(e.target.value),
                        })
                      }
                      className="w-full bg-transparent font-mono text-[11px] text-[var(--cc-text)] focus:outline-none cursor-pointer"
                    >
                      {durationChoices.map((sec) => (
                        <option key={sec} value={sec} className="bg-[var(--cc-card)] text-[var(--cc-text)]">
                          {sec}s
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className="claude-hairline-t my-1" />

              <div className="px-3 py-1 text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                Switch Project
              </div>
              <div className="max-h-52 overflow-y-auto claude-scroll">
                {uniqueProjectSessions.map((proj) => {
                  const isCurrent =
                    (session.projectId && proj.projectId === session.projectId) || proj.id === session.id;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={Boolean(isCurrent)}
                      onClick={() => {
                        onSelectSession?.(proj.id);
                        setProjectMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-left text-[var(--cc-text)] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{proj.projectTitle || proj.title}</div>
                        <div className="text-[10px] font-mono text-[var(--cc-muted)]">
                          {proj.aspectRatio || '9:16'} · {proj.durationSec ?? 30}s
                        </div>
                      </div>
                      {isCurrent && <Check size={12.5} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />}
                    </button>
                  );
                })}
              </div>

              <div className="claude-hairline-t my-1" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProjectMenuOpen(false);
                  setIsEditingTitle(true);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] cursor-pointer"
              >
                Rename active project
              </button>
              {onNewProject && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="topbar-new-project-btn"
                  onClick={() => {
                    setProjectMenuOpen(false);
                    onNewProject();
                  }}
                  className="w-full flex items-center gap-1.5 px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-[var(--cc-accent)] font-medium cursor-pointer"
                >
                  <Plus size={12.5} />
                  <span>New video project</span>
                </button>
              )}
            </div>
          )}
          </div>
        )}
      </div>

      {/* Empty, zero-size portal mount point for Edit Workspace controls (hidden when empty) */}
      <div
        id="framora-edit-workspace-topbar-slot"
        data-testid="edit-workspace-topbar-slot"
        className="flex empty:hidden items-center justify-end shrink-0 min-w-0"
      />
    </header>
  );
};
