import React, { useState, useRef, useEffect } from 'react';
import {
  Plus,
  Search,
  Check,
  MoreHorizontal,
  Settings,
  Plug,
  BarChart2,
  BookOpen,
  Sun,
  Moon,
  LogOut,
  Trash2,
  Archive,
  Edit2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Film,
  Clapperboard,
  Layers,
  FolderOpen,
  SlidersHorizontal,
} from 'lucide-react';
import { AnimatedIcon } from '../../components/Icons';
import { Session, SessionFilter, UserProfile, ThemeMode } from '../types';
import { api } from '../../lib/api';
import { FramoraLogo } from './Logo';

interface SidebarProps {
  isOpen: boolean;
  isDocked?: boolean;
  onToggle: () => void;
  sessions: Session[];
  activeSessionId: string;
  centerView?: 'home' | 'workspace' | 'library' | 'animation-library';
  onReturnWorkspace?: () => void;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onOpenNewChat?: () => void;
  onOpenLibrary?: () => void;
  onArchiveSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, newTitle: string) => void;
  onNewProject?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onOpenPalette?: () => void;
  user: UserProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenSettings: (tab?: string) => void;
  onOpenAnimationLibrary?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  isDocked = false,
  onToggle,
  sessions,
  activeSessionId,
  centerView = 'workspace',
  onReturnWorkspace,
  onSelectSession,
  onNewSession,
  onOpenNewChat,
  onOpenLibrary,
  onArchiveSession,
  onDeleteSession,
  onRenameSession,
  onNewProject,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  onOpenPalette,
  user,
  theme,
  onToggleTheme,
  onOpenSettings,
  onOpenAnimationLibrary,
}) => {
  const [filter, setFilter] = useState<SessionFilter>('all');
  const [projectsMenuOpen, setProjectsMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [rowMenuSessionId, setRowMenuSessionId] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [collapsedProjectFolders, setCollapsedProjectFolders] = useState<Record<string, boolean>>({});

  const userMenuRef = useRef<HTMLDivElement>(null);
  const projectsMenuRef = useRef<HTMLDivElement>(null);

  const sidebarWidth = isOpen ? 256 : 0;

  // Close popovers & menus on outside click or Escape
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
      if (projectsMenuRef.current && !projectsMenuRef.current.contains(event.target as Node)) {
        setProjectsMenuOpen(false);
      }
      setRowMenuSessionId(null);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!projectsMenuOpen && !userMenuOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProjectsMenuOpen(false);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [projectsMenuOpen, userMenuOpen]);

  useEffect(() => {
    if (!isDocked && isOpen) {
      const handleEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          onToggle();
          setTimeout(() => {
            document.querySelector<HTMLButtonElement>('[data-testid="topbar-sidebar-toggle"]')?.focus();
          }, 0);
        }
      };
      window.addEventListener('keydown', handleEsc);
      return () => window.removeEventListener('keydown', handleEsc);
    }
  }, [isDocked, isOpen, onToggle]);

  // Filter sessions/projects by selected filter state (All, Running, Archived)
  const filteredSessions = sessions.filter((s) => {
    if (filter === 'running' && s.status !== 'running') return false;
    if (filter === 'archived' && !s.isArchived) return false;
    if (filter !== 'archived' && s.isArchived) return false;
    return true;
  });

  // Organize filtered conversations under their real parent project (preserving recency order)
  const projectGroups = React.useMemo(() => {
    const map = new Map<
      string,
      {
        projectKey: string;
        projectId?: string;
        projectTitle: string;
        items: Session[];
      }
    >();
    for (const s of filteredSessions) {
      const key = s.projectId || s.id;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(s);
      } else {
        map.set(key, {
          projectKey: key,
          projectId: s.projectId,
          projectTitle: s.projectTitle || s.title,
          items: [s],
        });
      }
    }
    return Array.from(map.values());
  }, [filteredSessions]);

  const handleStartRename = (session: Session) => {
    setEditingSessionId(session.id);
    setEditTitle(session.title);
    setRowMenuSessionId(null);
  };

  const handleSaveRename = (id: string) => {
    if (editTitle.trim()) {
      onRenameSession(id, editTitle.trim());
    }
    setEditingSessionId(null);
  };

  const handlePrimaryNewChat = () => {
    if (onOpenNewChat) {
      onOpenNewChat();
    } else if (onNewProject) {
      onNewProject();
    } else {
      onNewSession();
    }
    if (!isDocked && isOpen) onToggle();
  };

  const userDisplayName = user.name?.trim() || (user.isLoading ? 'Loading account…' : 'Creator');
  const userEmail = user.email?.trim() || '';
  const userInitials = (user.name?.trim() || userEmail || 'F').slice(0, 2).toUpperCase();

  return (
    <>
      {isOpen && !isDocked && (
        <div
          aria-hidden="true"
          data-testid="sidebar-drawer-backdrop"
          onClick={onToggle}
          className="fixed inset-0 bg-black/50"
          style={{ zIndex: 'var(--z-drawer, 40)' as any }}
        />
      )}
      <aside
        id="workspace-sidebar"
        data-testid="workspace-sidebar"
        data-sidebar-state={isDocked ? (isOpen ? 'expanded' : 'collapsed') : isOpen ? 'drawer-open' : 'closed'}
        role={!isDocked && isOpen ? 'dialog' : undefined}
        aria-modal={!isDocked && isOpen ? true : undefined}
        aria-label="Workspace sidebar"
        aria-hidden={!isOpen ? true : undefined}
        className={`${isDocked ? 'relative inset-auto h-full' : 'fixed top-0 bottom-0 left-0 max-w-[85vw] shadow-2xl'} rounded-none flex flex-col shrink-0 select-none transition-[width,opacity] duration-200 ease-out`}
        style={{
          width: sidebarWidth,
          backgroundColor: 'var(--cc-sidebar)',
          borderRight: !isDocked && isOpen ? '1px solid var(--cc-border)' : 'none',
          overflow: 'hidden',
          opacity: isOpen ? 1 : 0,
          pointerEvents: isOpen ? 'auto' : 'none',
          zIndex: isDocked ? 'var(--z-panel, 20)' : ('var(--z-drawer, 40)' as any),
        }}
      >
        {isOpen && (
          <div className="flex flex-col h-full w-[256px]">
            {/* Top Row (48px): Logo (20px) + Toggle + Search */}
            <div
              data-testid="sidebar-top-row"
              className="h-12 px-3 flex items-center gap-1.5 shrink-0 desktop-drag-region"
            >
              <button
                type="button"
                data-testid="sidebar-brand-home"
                onClick={() => {
                  onReturnWorkspace?.();
                  if (!isDocked && isOpen) onToggle();
                }}
                aria-label="FRAMORA workspace"
                title="FRAMORA workspace"
                className="framora-top-icon-btn h-7 w-7 cursor-pointer shrink-0"
              >
                <FramoraLogo size={20} showText={false} animate={false} />
              </button>

              <button
                type="button"
                data-testid="topbar-sidebar-toggle"
                aria-expanded={isOpen}
                aria-controls="workspace-sidebar"
                aria-label="Collapse sidebar"
                title="Collapse sidebar (Ctrl+B)"
                onClick={onToggle}
                className="framora-top-icon-btn h-7 w-7 cursor-pointer shrink-0"
              >
                <AnimatedIcon name="sidebar" size={16} strokeWidth={1.75} animation="sidebar" />
              </button>

              <button
                type="button"
                data-testid="topbar-quick-search-btn"
                aria-label="Search videos"
                title="Search videos (⌘K)"
                onClick={() => {
                  onOpenPalette?.();
                  if (!isDocked && isOpen) onToggle();
                }}
                className="framora-top-icon-btn h-7 w-7 cursor-pointer shrink-0"
              >
                <Search size={16} strokeWidth={1.75} />
              </button>
            </div>

            {/* Primary Navigation: flat 32px rows, 4px apart, 8px side margin, 14px text */}
            <nav aria-label="Primary navigation" className="px-2 pt-1.5 space-y-1 shrink-0">
              <button
                type="button"
                data-testid="sidebar-new-chat-btn"
                aria-current={centerView === 'home' ? 'page' : undefined}
                onClick={handlePrimaryNewChat}
                title="New chat (⌘K)"
                className={`group w-full h-8 px-2.5 flex items-center justify-between gap-2 rounded-tooltip border text-[14px] font-medium text-[var(--cc-text)] transition-colors cursor-pointer ${
                  centerView === 'home'
                    ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-card-hover)]'
                    : 'border-[var(--cc-border)] bg-[var(--cc-card)] hover:bg-[var(--cc-card-hover)] hover:border-[var(--cc-border-strong)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Plus
                    size={16}
                    strokeWidth={1.85}
                    style={{ color: 'var(--cc-accent)' }}
                    className="shrink-0"
                  />
                  <span className="truncate leading-none">New chat</span>
                </span>
                <kbd className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity px-1.5 py-0.5 rounded-xs text-[10px] font-mono text-[var(--cc-muted)] bg-[var(--cc-page)] border border-[var(--cc-border)] leading-none shrink-0">
                  ⌘K
                </kbd>
              </button>

              <button
                type="button"
                data-testid="sidebar-nav-library"
                onClick={() => {
                  onOpenLibrary?.();
                  if (!isDocked && isOpen) onToggle();
                }}
                aria-current={centerView === 'library' ? 'page' : undefined}
                className={`w-full h-8 px-2.5 flex items-center gap-2 rounded-tooltip text-[14px] transition-colors cursor-pointer ${
                  centerView === 'library'
                    ? 'bg-[var(--cc-card)] text-[var(--cc-text)] font-medium border border-[var(--cc-border)]'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] border border-transparent'
                }`}
              >
                <Film size={16} strokeWidth={1.75} className="shrink-0" />
                <span className="truncate leading-none">Library</span>
              </button>

              {user.role === 'admin' && onOpenAnimationLibrary && (
                <button
                  type="button"
                  data-testid="sidebar-nav-animation-library"
                  onClick={() => {
                    onOpenAnimationLibrary();
                    if (!isDocked && isOpen) onToggle();
                  }}
                  aria-current={centerView === 'animation-library' ? 'page' : undefined}
                  className={`w-full h-8 px-2.5 flex items-center gap-2 rounded-tooltip text-[14px] transition-colors cursor-pointer ${
                    centerView === 'animation-library'
                      ? 'bg-[var(--cc-card)] text-[var(--cc-text)] font-medium border border-[var(--cc-border)]'
                      : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] border border-transparent'
                  }`}
                >
                  <Layers size={16} strokeWidth={1.75} className="shrink-0" />
                  <span className="truncate leading-none">Animation library</span>
                </button>
              )}
            </nav>

            {/* Projects Section (~40px gap above) */}
            <div className="mt-10 px-2 shrink-0" ref={projectsMenuRef}>
              <div className="h-7 px-2.5 flex items-center justify-between">
                <span className="text-[13px] font-medium text-[var(--cc-muted)] select-none">
                  Projects
                </span>

                <div className="relative">
                  <button
                    type="button"
                    data-testid="sidebar-projects-options-btn"
                    aria-label="Project list options"
                    aria-expanded={projectsMenuOpen}
                    aria-haspopup="menu"
                    title={filter === 'all' ? 'Project options' : `Project options (Filter: ${filter})`}
                    onClick={() => setProjectsMenuOpen((prev) => !prev)}
                    className="framora-top-icon-btn relative h-7 w-7 cursor-pointer"
                  >
                    <SlidersHorizontal size={15} strokeWidth={1.75} />
                    {filter !== 'all' && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--cc-accent)' }}
                      />
                    )}
                  </button>

                  {projectsMenuOpen && (
                    <div
                      role="menu"
                      data-testid="sidebar-projects-options-menu"
                      className="absolute right-0 top-8 w-44 py-1.5 rounded-md shadow-xl z-50 text-[12.5px] animate-fadeIn"
                      style={{
                        backgroundColor: 'var(--cc-card)',
                        border: '1px solid var(--cc-border-strong)',
                      }}
                    >
                      <div className="px-3 py-1 text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                        Filter projects
                      </div>
                      {(['all', 'running', 'archived'] as SessionFilter[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          role="menuitemradio"
                          data-testid={`sidebar-filter-${f}`}
                          aria-checked={filter === f}
                          onClick={() => {
                            setFilter(f);
                            setProjectsMenuOpen(false);
                          }}
                          className="w-full text-left px-3 py-1.5 hover:bg-[var(--cc-card-hover)] capitalize flex items-center justify-between text-[var(--cc-text)] cursor-pointer"
                        >
                          <span>{f}</span>
                          {filter === f && <Check size={12} strokeWidth={1.75} style={{ color: 'var(--cc-accent)' }} />}
                        </button>
                      ))}

                      <div className="claude-hairline-t my-1" />

                      {onNewProject && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="sidebar-new-project-btn"
                          onClick={() => {
                            setProjectsMenuOpen(false);
                            onNewProject();
                            if (!isDocked && isOpen) onToggle();
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--cc-card-hover)] text-[var(--cc-text)] cursor-pointer"
                        >
                          <Plus size={13} strokeWidth={2} style={{ color: 'var(--cc-accent)' }} />
                          <span>New project</span>
                        </button>
                      )}

                      <button
                        type="button"
                        role="menuitem"
                        data-testid="sidebar-projects-toggle-btn"
                        aria-expanded={projectsExpanded}
                        aria-controls="sidebar-projects-list"
                        onClick={() => {
                          setProjectsExpanded((prev) => !prev);
                          setProjectsMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-[var(--cc-card-hover)] text-[var(--cc-text)] cursor-pointer"
                      >
                        <span>{projectsExpanded ? 'Collapse projects' : 'Expand projects'}</span>
                        <ChevronDown
                          size={12.5}
                          strokeWidth={1.75}
                          className={`text-[var(--cc-muted)] transition-transform duration-150 ${projectsExpanded ? '' : '-rotate-90'}`}
                        />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Video Projects Scrollable List */}
            <div className="flex-1 min-h-0 overflow-y-auto px-2 pt-1 claude-scroll">
              {projectsExpanded && (
                <div id="sidebar-projects-list" className="space-y-1 pb-2">
                  {projectGroups.map((group) => {
                    const isFolder = group.items.length > 1;
                    const isFolderCollapsed = Boolean(collapsedProjectFolders[group.projectKey]);

                    if (isFolder) {
                      const hasActiveChild =
                        centerView === 'workspace' &&
                        group.items.some((s) => s.id === activeSessionId);
                      return (
                        <div key={group.projectKey} className="space-y-1">
                          <div
                            className={`group h-8 flex items-center justify-between px-2.5 rounded-tooltip text-[14px] transition-colors ${
                              hasActiveChild
                                ? 'text-[var(--cc-text)] font-medium bg-[var(--cc-card)]/60'
                                : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedProjectFolders((prev) => ({
                                  ...prev,
                                  [group.projectKey]: !prev[group.projectKey],
                                }))
                              }
                              className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              {isFolderCollapsed ? (
                                <ChevronRight size={13} className="shrink-0 opacity-70" />
                              ) : (
                                <ChevronDown size={13} className="shrink-0 opacity-70" />
                              )}
                              <FolderOpen size={15} strokeWidth={1.75} className="shrink-0 text-[var(--cc-accent)]" />
                              <span className="truncate">{group.projectTitle}</span>
                            </button>
                          </div>

                          {!isFolderCollapsed && (
                            <div className="pl-3.5 space-y-1 border-l border-[var(--cc-border)]/70 ml-2.5">
                              {group.items.map((session) => {
                                const isActive =
                                  centerView === 'workspace' && session.id === activeSessionId;
                                const isEditing = editingSessionId === session.id;
                                return (
                                  <div
                                    key={session.id}
                                    onClick={() => {
                                      onSelectSession(session.id);
                                      if (!isDocked && isOpen) onToggle();
                                    }}
                                    className={`group relative h-8 flex items-center justify-between px-2 cursor-pointer project-row-item rounded-tooltip ${
                                      isActive
                                        ? 'active-row bg-[var(--cc-card)] text-[var(--cc-text)] font-medium border border-[var(--cc-border)]'
                                        : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0 pr-5">
                                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--cc-muted)]/50 shrink-0" />
                                      <div className="min-w-0 flex-1">
                                        {isEditing ? (
                                          <input
                                            type="text"
                                            value={editTitle}
                                            onChange={(e) => setEditTitle(e.target.value)}
                                            onBlur={() => handleSaveRename(session.id)}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') handleSaveRename(session.id);
                                              if (e.key === 'Escape') setEditingSessionId(null);
                                            }}
                                            autoFocus
                                            className="w-full text-[13px] bg-transparent border-b border-[var(--cc-accent)] focus:outline-none text-[var(--cc-text)]"
                                          />
                                        ) : (
                                          <div
                                            className="truncate text-[13px]"
                                            style={{ color: isActive ? 'var(--cc-text)' : 'inherit' }}
                                          >
                                            {session.title}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      aria-label={`Actions for ${session.title}`}
                                      title="Chat actions"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRowMenuSessionId(rowMenuSessionId === session.id ? null : session.id);
                                      }}
                                      className={`opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-0.5 rounded-xs hover:bg-[var(--cc-sidebar)] transition-opacity ${
                                        rowMenuSessionId === session.id ? '!opacity-100' : ''
                                      }`}
                                    >
                                      <MoreHorizontal size={13} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                                    </button>
                                    {rowMenuSessionId === session.id && (
                                      <div
                                        onClick={(e) => e.stopPropagation()}
                                        className="absolute right-2 top-7 w-32 py-1 rounded-md shadow-xl z-50 text-[12px] animate-fadeIn"
                                        style={{
                                          backgroundColor: 'var(--cc-card)',
                                          border: '1px solid var(--cc-border-strong)',
                                        }}
                                      >
                                        <button
                                          onClick={() => handleStartRename(session)}
                                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                                        >
                                          <Edit2 size={12} strokeWidth={1.75} />
                                          Rename
                                        </button>
                                        <button
                                          onClick={() => {
                                            onArchiveSession(session.id);
                                            setRowMenuSessionId(null);
                                          }}
                                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                                        >
                                          <Archive size={12} strokeWidth={1.75} />
                                          {session.isArchived ? 'Unarchive' : 'Archive'}
                                        </button>
                                        <button
                                          onClick={() => {
                                            onDeleteSession(session.id);
                                            setRowMenuSessionId(null);
                                          }}
                                          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-500/10 text-rose-500"
                                        >
                                          <Trash2 size={12} strokeWidth={1.75} />
                                          Delete
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    }

                    const session = group.items[0];
                    const isActive = centerView === 'workspace' && session.id === activeSessionId;
                    const isEditing = editingSessionId === session.id;

                    return (
                      <div
                        key={session.id}
                        data-testid="sidebar-project-row"
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => {
                          onSelectSession(session.id);
                          if (!isDocked && isOpen) onToggle();
                        }}
                        className={`group relative h-8 flex items-center justify-between px-2.5 cursor-pointer project-row-item rounded-tooltip ${
                          isActive
                            ? 'active-row bg-[var(--cc-card)] text-[var(--cc-text)] font-medium border border-[var(--cc-border)]'
                            : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1 pr-2">
                          {session.status === 'running' && (
                            <div className="relative flex items-center justify-center shrink-0">
                              <div className="flex items-end gap-[1.5px] h-3">
                                <span className="waveform-bar" />
                                <span className="waveform-bar" />
                                <span className="waveform-bar" />
                              </div>
                            </div>
                          )}
                          {session.status === 'done' && (
                            <Film size={15} strokeWidth={1.75} className="shrink-0 text-emerald-500" />
                          )}
                          {session.status === 'idle' && (
                            <Clapperboard size={15} strokeWidth={1.75} className="shrink-0 opacity-70" />
                          )}

                          <div className="min-w-0 flex-1">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                onBlur={() => handleSaveRename(session.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveRename(session.id);
                                  if (e.key === 'Escape') setEditingSessionId(null);
                                }}
                                autoFocus
                                className="w-full text-[14px] bg-transparent border-b border-[var(--cc-accent)] focus:outline-none text-[var(--cc-text)]"
                              />
                            ) : (
                              <div
                                className="truncate text-[14px] leading-tight"
                                title={`${session.projectTitle || session.title} — ${session.branch}`}
                                style={{ color: isActive ? 'var(--cc-text)' : 'inherit' }}
                              >
                                {session.projectTitle || session.title}
                              </div>
                            )}
                          </div>
                        </div>

                        {!isEditing && (
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="font-mono text-[10px] text-[var(--cc-muted)]/75 group-hover:hidden">
                              {session.aspectRatio || '9:16'}
                            </span>
                            <button
                              type="button"
                              aria-label={`Actions for ${session.projectTitle || session.title}`}
                              title="Project actions"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRowMenuSessionId(rowMenuSessionId === session.id ? null : session.id);
                              }}
                              className={`hidden group-hover:inline-flex focus-visible:inline-flex h-6 w-6 items-center justify-center rounded-xs hover:bg-[var(--cc-sidebar)] transition-colors ${
                                rowMenuSessionId === session.id ? '!inline-flex' : ''
                              }`}
                            >
                              <MoreHorizontal size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                            </button>
                          </div>
                        )}

                        {rowMenuSessionId === session.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-2 top-8 w-32 py-1 rounded-md shadow-xl z-50 text-[12px] animate-fadeIn"
                            style={{
                              backgroundColor: 'var(--cc-card)',
                              border: '1px solid var(--cc-border-strong)',
                            }}
                          >
                            <button
                              onClick={() => handleStartRename(session)}
                              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                            >
                              <Edit2 size={12} strokeWidth={1.75} />
                              Rename
                            </button>
                            <button
                              onClick={() => {
                                onArchiveSession(session.id);
                                setRowMenuSessionId(null);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                            >
                              <Archive size={12} strokeWidth={1.75} />
                              {session.isArchived ? 'Unarchive' : 'Archive'}
                            </button>
                            <button
                              onClick={() => {
                                onDeleteSession(session.id);
                                setRowMenuSessionId(null);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-rose-500/10 text-rose-500"
                            >
                              <Trash2 size={12} strokeWidth={1.75} />
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {filteredSessions.length === 0 && (
                    <div
                      data-testid="sidebar-projects-empty"
                      className="px-2.5 py-4 text-[13px] text-[var(--cc-muted)]"
                    >
                      {filter === 'all' ? 'No projects yet' : `No ${filter} projects`}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Pinned Bottom User Profile & Account Bar */}
            <div className="px-2 pb-[var(--panel-gutter)] pt-2 claude-hairline-t shrink-0 relative" ref={userMenuRef}>
              <button
                type="button"
                data-testid="sidebar-account-btn"
                onClick={() => setUserMenuOpen(!userMenuOpen)}
                className="w-full h-10 flex items-center justify-between px-2 rounded-tooltip hover:bg-[var(--cc-card-hover)] transition-colors group cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className="w-[26px] h-[26px] rounded-full flex items-center justify-center text-[11px] font-semibold text-white shrink-0"
                    style={{ backgroundColor: 'var(--cc-accent)' }}
                  >
                    {userInitials}
                  </div>
                  <div className="min-w-0 text-left">
                    <div className="text-[12.5px] font-medium leading-tight truncate text-[var(--cc-text)]">
                      {userDisplayName}
                    </div>
                    {userEmail && <div className="text-[10.5px] leading-tight text-[var(--cc-muted)] truncate">{userEmail}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    data-testid="sidebar-account-plan"
                    className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--cc-accent-subtle)',
                      color: 'var(--cc-accent)',
                    }}
                  >
                    {user.plan}
                  </span>
                </div>
              </button>

              {/* User Popover Menu */}
              {userMenuOpen && (
                <div
                  className="absolute bottom-14 left-2 right-2 py-1.5 rounded-md shadow-xl z-50 text-[13px] animate-fadeIn"
                  style={{
                    backgroundColor: 'var(--cc-card)',
                    border: '1px solid var(--cc-border-strong)',
                  }}
                >
                  {typeof user.rendersUsed === 'number' && typeof user.rendersLimit === 'number' && (
                    <div className="px-3 py-2 claude-hairline-b text-[12px] text-[var(--cc-muted)]">
                      <div>Monthly cloud renders</div>
                      <div className="mt-1 h-1.5 w-full bg-[var(--cc-sidebar)] rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, Math.round((user.rendersUsed / Math.max(1, user.rendersLimit)) * 100))}%`,
                            backgroundColor: 'var(--cc-accent)',
                          }}
                        />
                      </div>
                      <div className="mt-1 text-[10px] font-mono">
                        {user.rendersUsed} / {user.rendersLimit} renders
                      </div>
                    </div>
                  )}

                  {user.role === 'admin' && (
                    <button
                      onClick={() => {
                        onOpenAnimationLibrary?.();
                        setUserMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-accent)] font-medium"
                    >
                      <Layers size={14} strokeWidth={1.75} className="text-[var(--cc-accent)]" />
                      Animation library
                    </button>
                  )}

                  <button
                    onClick={() => {
                      onOpenSettings('general');
                      setUserMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                  >
                    <Settings size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                    Settings
                  </button>

                  <button
                    onClick={() => {
                      onOpenSettings('billing');
                      setUserMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                  >
                    <CreditCard size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                    Billing &amp; Plan
                  </button>

                  <button
                    onClick={() => {
                      onOpenSettings('integrations');
                      setUserMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                  >
                    <Plug size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                    Integrations
                  </button>

                  <button
                    onClick={() => {
                      onOpenSettings('usage');
                      setUserMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                  >
                    <BarChart2 size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                    Usage &amp; Renders
                  </button>

                  <a
                    href="#docs"
                    onClick={(e) => {
                      e.preventDefault();
                      window.open('https://framora.video', '_blank');
                      setUserMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                  >
                    <BookOpen size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                    Creator Guides
                  </a>

                  <button
                    onClick={onToggleTheme}
                    className="w-full flex items-center justify-between px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)]"
                  >
                    <div className="flex items-center gap-2.5">
                      {theme === 'dark' ? (
                        <Sun size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                      ) : (
                        <Moon size={14} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
                      )}
                      <span>Theme</span>
                    </div>
                    <span className="text-[11px] text-[var(--cc-muted)] capitalize">{theme}</span>
                  </button>

                  <div className="claude-hairline-t my-1" />

                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.post('/api/auth/signout', {});
                      } catch {
                        // continue redirect even if session already expired
                      }
                      window.location.href = '/signin';
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/10 text-rose-500"
                  >
                    <LogOut size={14} strokeWidth={1.75} />
                    Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </>
  );
};
