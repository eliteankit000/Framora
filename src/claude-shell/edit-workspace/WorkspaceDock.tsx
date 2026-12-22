import React, { useEffect, useRef } from 'react';
import type { AspectRatio } from '../types';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import {
  EDIT_DOCK_TABS,
  type EditDockTab,
  type EditWorkspaceSelection,
  type SessionEventItem,
} from './types';
import { EditWorkspaceTimeline } from './dock/EditWorkspaceTimeline';
import { DockAspectRatioToggle } from './dock/DockAspectRatioToggle';
import { ProcessingDock } from './dock/ProcessingDock';
import { QaDock } from './dock/QaDock';
import { HistoryDock } from './dock/HistoryDock';
import { ExportsDock } from './dock/ExportsDock';

export interface WorkspaceDockProps {
  projectId?: string;
  editModeAuthorized?: boolean;
  activeTab: EditDockTab;
  onSelectTab: (tab: EditDockTab) => void;
  aspectRatio: AspectRatio;
  durationSec: number;
  editController: EditWorkspaceController;
  selection: EditWorkspaceSelection;
  playheadSec: number;
  onSeek: (sec: number) => void;
  onChangeSelection: (next: EditWorkspaceSelection) => void;
  onRatioCommitted?: (nextRatio: AspectRatio) => void;
  onOpenCenterItem?: (item: 'storyboard' | 'exports' | 'captions' | 'effects' | 'music-sfx' | 'graphics') => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const WorkspaceDock: React.FC<WorkspaceDockProps> = ({
  projectId = '',
  editModeAuthorized = true,
  activeTab,
  onSelectTab,
  aspectRatio,
  durationSec,
  editController,
  selection,
  playheadSec,
  onSeek,
  onChangeSelection,
  onRatioCommitted,
  onOpenCenterItem,
  onRecordEvent,
  onToast,
}) => {
  const graphicAssets = (Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : []).filter((m: any) =>
    ['logo_watermark', 'image_graphic'].includes(String(m.media_role || '')),
  );
  const scenes = editController.storyboardHierarchy?.sequences?.flatMap((sq: any) => sq.scenes || []) || [];
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollByTabRef = useRef<Record<string, { top: number; left: number }>>({});

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const saved = scrollByTabRef.current[activeTab] || { top: 0, left: 0 };
    el.scrollTop = saved.top;
    el.scrollLeft = saved.left;
  }, [activeTab]);

  return (
    <section
      aria-label="Timeline and Editor Dock"
      data-testid="edit-workspace-dock"
      style={{ height: 'clamp(160px, 24vh, 240px)' }}
      className="shrink-0 max-h-[35%] flex flex-col min-h-0 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-card)] overflow-hidden"
    >
      {/* Authoritative 10 pill tabs (scrollable left) + fixed aspect-ratio radiogroup (right) */}
      <div
        data-testid="ew-dock-bar"
        className="shrink-0 flex items-center gap-1 px-2 py-1 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex-nowrap"
      >
        <div
          role="tablist"
          aria-label="Dock tabs"
          className="flex-1 min-w-0 flex items-center gap-0.5 overflow-x-auto scrollbar-none"
        >
          {EDIT_DOCK_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`ew-dock-tab-${tab.id}`}
                onClick={() => onSelectTab(tab.id)}
                className={`h-6 px-2 rounded-full text-[10.5px] font-medium whitespace-nowrap transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                  active
                    ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <DockAspectRatioToggle
          projectId={projectId}
          aspectRatio={aspectRatio}
          editModeAuthorized={editModeAuthorized}
          editController={editController}
          onRatioCommitted={onRatioCommitted}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      </div>

      {/* Tabpanel content */}
      <div
        ref={panelRef}
        role="tabpanel"
        aria-label={`${activeTab} dock view`}
        onScroll={(e) => {
          scrollByTabRef.current[activeTab] = {
            top: e.currentTarget.scrollTop,
            left: e.currentTarget.scrollLeft,
          };
        }}
        className="flex-1 min-h-0 overflow-hidden"
      >
        {activeTab === 'timeline' && (
          <EditWorkspaceTimeline
            key="timeline"
            aspectRatio={aspectRatio}
            durationSec={durationSec}
            editController={editController}
            selection={selection}
            playheadSec={playheadSec}
            onSeek={onSeek}
            onChangeSelection={onChangeSelection}
            savedScroll={scrollByTabRef.current.timeline}
            onSaveScroll={(pos) => {
              scrollByTabRef.current.timeline = pos;
            }}
          />
        )}

        {activeTab === 'audio' && (
          <EditWorkspaceTimeline
            key="audio"
            aspectRatio={aspectRatio}
            durationSec={durationSec}
            editController={editController}
            selection={selection}
            playheadSec={playheadSec}
            onSeek={onSeek}
            onChangeSelection={onChangeSelection}
            filterCategories={['audio', 'voiceover', 'music']}
            emptyTitle="No audio tracks yet"
            emptyHint="Attach voiceover or music with + in the Composer to populate audio tracks."
            savedScroll={scrollByTabRef.current.audio}
            onSaveScroll={(pos) => {
              scrollByTabRef.current.audio = pos;
            }}
          />
        )}

        {activeTab === 'captions' && (
          <EditWorkspaceTimeline
            key="captions"
            aspectRatio={aspectRatio}
            durationSec={durationSec}
            editController={editController}
            selection={selection}
            playheadSec={playheadSec}
            onSeek={onSeek}
            onChangeSelection={onChangeSelection}
            filterCategories={['text']}
            emptyTitle="No caption tracks yet"
            emptyHint="Attach a transcript or ask FRAMORA in the Composer to build timed captions."
            savedScroll={scrollByTabRef.current.captions}
            onSaveScroll={(pos) => {
              scrollByTabRef.current.captions = pos;
            }}
          />
        )}

        {activeTab === 'effects' && (
          <EditWorkspaceTimeline
            key="effects"
            aspectRatio={aspectRatio}
            durationSec={durationSec}
            editController={editController}
            selection={selection}
            playheadSec={playheadSec}
            onSeek={onSeek}
            onChangeSelection={onChangeSelection}
            filterCategories={['effects', 'transitions']}
            emptyTitle="No effect or transition lanes yet"
            emptyHint="Ask FRAMORA to apply a registered preset or transition to your storyboard."
            savedScroll={scrollByTabRef.current.effects}
            onSaveScroll={(pos) => {
              scrollByTabRef.current.effects = pos;
            }}
          />
        )}

        {activeTab === 'graphics' && (
          <div className="h-full overflow-y-auto overscroll-contain claude-scroll p-3 text-[11.5px]">
            {graphicAssets.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center gap-0.5 text-[var(--cc-muted)]">
                <p className="text-[12px] font-medium text-[var(--cc-text)]">No graphic overlays yet</p>
                <p className="text-[11px]">Upload a logo or overlay image with + in the Composer.</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--cc-muted)]">
                  <span>Overlay Assets ({graphicAssets.length})</span>
                  {onOpenCenterItem && (
                    <button
                      type="button"
                      onClick={() => onOpenCenterItem('graphics')}
                      className="text-[var(--cc-accent)] hover:underline cursor-pointer"
                    >
                      Open Graphics
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {graphicAssets.map((g: any) => (
                    <div key={g.id} className="px-2 py-1 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] text-[11px]">
                      {g.original_name || g.asset_id} <span className="font-mono text-[var(--cc-muted)]">({g.media_role})</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'storyboard' && (
          <div className="h-full overflow-x-auto overflow-y-hidden overscroll-contain claude-scroll p-2.5 flex items-stretch gap-2">
            {scenes.length === 0 ? (
              <div className="w-full flex flex-col items-center justify-center text-center gap-0.5 text-[var(--cc-muted)]">
                <p className="text-[12px] font-medium text-[var(--cc-text)]">No storyboard scenes yet</p>
                <p className="text-[11px]">Ask FRAMORA in the Composer to draft a source-grounded storyboard.</p>
              </div>
            ) : (
              scenes.map((sc: any, idx: number) => {
                const locked = editController.lockedNodeIds.includes(sc.id) || (sc.shots || []).some((sh: any) => editController.lockedNodeIds.includes(sh.id));
                return (
                  <button
                    key={sc.id || idx}
                    type="button"
                    onClick={() =>
                      onChangeSelection({
                        type: 'scene',
                        elementIds: [sc.id],
                        clipIds: [],
                        sceneIds: [sc.id],
                        trackIds: [],
                        timeRanges: [],
                        locked: editController.lockedNodeIds.includes(sc.id),
                        lockedIds: editController.lockedNodeIds.includes(sc.id) ? [sc.id] : [],
                        sourceLabel: sc.title || `Scene ${idx + 1}`,
                        boundRevisionId: editController.activeStoryboardRev?.id || null,
                      })
                    }
                    className={`w-[176px] shrink-0 p-2.5 rounded-[var(--radius-sm,9px)] border text-left flex flex-col justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                      selection.sceneIds.includes(sc.id)
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)]'
                        : 'border-[var(--cc-border)] bg-[var(--cc-page)] hover:border-[var(--cc-border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px] font-mono text-[var(--cc-accent)]">
                      <span>Scene {idx + 1}</span>
                      {locked && <span className="text-[var(--cc-warn)]">Locked</span>}
                    </div>
                    <div className="text-[12px] font-medium text-[var(--cc-text)] line-clamp-2">{sc.title || 'Untitled Scene'}</div>
                    <div className="text-[10px] font-mono text-[var(--cc-muted)]">
                      {(sc.shots || []).length} shot(s) · {Number(sc.durationSec || 0).toFixed(1)}s
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'processing' && (
          <ProcessingDock
            projectId={projectId}
            editController={editController}
            onRecordEvent={onRecordEvent}
            onToast={onToast}
          />
        )}

        {activeTab === 'qa' && (
          <QaDock
            projectId={projectId}
            editController={editController}
            onRecordEvent={onRecordEvent}
            onToast={onToast}
          />
        )}

        {activeTab === 'history' && (
          <HistoryDock
            projectId={projectId}
            editController={editController}
            onRecordEvent={onRecordEvent}
            onToast={onToast}
          />
        )}

        {activeTab === 'exports' && (
          <ExportsDock
            editController={editController}
            onOpenExports={onOpenCenterItem ? () => onOpenCenterItem('exports') : undefined}
          />
        )}
      </div>
    </section>
  );
};
