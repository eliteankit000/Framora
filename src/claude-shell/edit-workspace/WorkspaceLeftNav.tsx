import React from 'react';
import {
  AudioLines,
  Bookmark,
  Captions,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clapperboard,
  Download,
  Film,
  Layers,
  Palette,
  Sparkles,
  Wand2,
  ArrowLeftRight,
} from 'lucide-react';
import { EDIT_LEFT_NAV_ITEMS, type EditLeftNavItem } from './types';

export interface WorkspaceLeftNavProps {
  activeItem: EditLeftNavItem;
  collapsed: boolean;
  compactMode?: boolean;
  counts?: Partial<Record<EditLeftNavItem, number>>;
  onSelectItem: (item: EditLeftNavItem) => void;
  onToggleCollapse: () => void;
}

function itemIcon(id: EditLeftNavItem): React.ReactNode {
  const cls = 'shrink-0';
  switch (id) {
    case 'media': return <Film size={14} className={cls} aria-hidden="true" />;
    case 'references': return <Bookmark size={14} className={cls} aria-hidden="true" />;
    case 'scenes': return <Clapperboard size={14} className={cls} aria-hidden="true" />;
    case 'storyboard': return <Layers size={14} className={cls} aria-hidden="true" />;
    case 'editing-plan': return <ClipboardList size={14} className={cls} aria-hidden="true" />;
    case 'styles': return <Palette size={14} className={cls} aria-hidden="true" />;
    case 'brand-assets': return <Sparkles size={14} className={cls} aria-hidden="true" />;
    case 'music-sfx': return <AudioLines size={14} className={cls} aria-hidden="true" />;
    case 'captions': return <Captions size={14} className={cls} aria-hidden="true" />;
    case 'graphics': return <Layers size={14} className={cls} aria-hidden="true" />;
    case 'effects': return <Wand2 size={14} className={cls} aria-hidden="true" />;
    case 'transitions': return <ArrowLeftRight size={14} className={cls} aria-hidden="true" />;
    case 'exports': return <Download size={14} className={cls} aria-hidden="true" />;
  }
}

export const WorkspaceLeftNav: React.FC<WorkspaceLeftNavProps> = ({
  activeItem,
  collapsed,
  compactMode = false,
  counts,
  onSelectItem,
  onToggleCollapse,
}) => {
  if (compactMode) {
    return (
      <nav
        aria-label="Edit Mode navigation"
        data-testid="edit-workspace-left-nav-compact"
        className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)] overflow-x-auto claude-scroll"
      >
        <label htmlFor="ew-compact-nav-select" className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)] shrink-0">
          View
        </label>
        <select
          id="ew-compact-nav-select"
          data-testid="ew-left-nav-select"
          value={activeItem}
          onChange={(e) => onSelectItem(e.target.value as EditLeftNavItem)}
          className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
        >
          {EDIT_LEFT_NAV_ITEMS.map((item) => {
            const c = counts?.[item.id];
            return (
              <option key={item.id} value={item.id}>
                {item.label}{typeof c === 'number' ? ` (${c})` : ''}
              </option>
            );
          })}
        </select>
        <div className="flex items-center gap-1 overflow-x-auto">
          {EDIT_LEFT_NAV_ITEMS.map((item) => {
            const active = activeItem === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectItem(item.id)}
                className={`px-2 py-1 rounded-full text-[11px] font-medium whitespace-nowrap border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                  active
                    ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]'
                    : 'border-transparent text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Edit Mode navigation"
      data-testid="edit-workspace-left-nav"
      className={`shrink-0 flex flex-col min-h-0 border-r border-[var(--cc-border)] bg-[var(--cc-sidebar)] transition-[width] duration-200 motion-reduce:transition-none ${
        collapsed ? 'w-[52px]' : 'w-[220px]'
      }`}
    >
      <div className="flex items-center justify-between px-2.5 py-2 border-b border-[var(--cc-border)] shrink-0">
        {!collapsed && (
          <span className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)] truncate">
            Edit Mode
          </span>
        )}
        <button
          type="button"
          data-testid="ew-left-nav-collapse-btn"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand Edit Mode navigation' : 'Collapse Edit Mode navigation'}
          title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          onClick={onToggleCollapse}
          className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
        >
          {collapsed ? <ChevronRight size={13.5} aria-hidden="true" /> : <ChevronLeft size={13.5} aria-hidden="true" />}
        </button>
      </div>

      <ul className="flex-1 min-h-0 overflow-y-auto claude-scroll p-1.5 space-y-0.5">
        {EDIT_LEFT_NAV_ITEMS.map((item) => {
          const active = activeItem === item.id;
          const count = counts?.[item.id];
          return (
            <li key={item.id}>
              <button
                type="button"
                data-testid={`ew-nav-${item.id}`}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                onClick={() => onSelectItem(item.id)}
                className={`w-full flex items-center gap-2 h-8 px-2.5 rounded-full text-[12.5px] font-medium transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                  active
                    ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] border border-transparent'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                <span className={active ? 'text-[var(--cc-accent)]' : ''}>{itemIcon(item.id)}</span>
                {!collapsed && (
                  <>
                    <span className="truncate flex-1 text-left">{item.label}</span>
                    {typeof count === 'number' && count > 0 && (
                      <span className="text-[10px] font-mono px-1.5 rounded-full bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-muted)]">
                        {count}
                      </span>
                    )}
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
