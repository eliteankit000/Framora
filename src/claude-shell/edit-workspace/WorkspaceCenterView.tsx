import React from 'react';
import { AlertTriangle, Info, Loader2, Lock } from 'lucide-react';
import type { AspectRatio } from '../types';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import {
  EDIT_LEFT_NAV_ITEMS,
  type EditLeftNavItem,
  type EditWorkspaceSelection,
  type SessionEventItem,
} from './types';
import { MediaPanel } from './panels/MediaPanel';
import { ScenesPanel } from './panels/ScenesPanel';
import { ReferencesPanel } from './panels/ReferencesPanel';
import { StylesPanel } from './panels/StylesPanel';
import { BrandAssetsPanel } from './panels/BrandAssetsPanel';
import { EditingPlanPanel } from './panels/EditingPlanPanel';
import { StoryboardPanel } from './panels/StoryboardPanel';
import { MusicSfxPanel } from './panels/MusicSfxPanel';
import { CaptionsPanel } from './panels/CaptionsPanel';
import { GraphicsPanel } from './panels/GraphicsPanel';
import { EffectsPanel } from './panels/EffectsPanel';
import { TransitionsPanel } from './panels/TransitionsPanel';
import { ExportsPanel } from './panels/ExportsPanel';

export interface WorkspaceCenterViewProps {
  projectId: string;
  aspectRatio?: AspectRatio;
  activeItem: EditLeftNavItem;
  editController: EditWorkspaceController;
  editModeAuthorized: boolean;
  selection: EditWorkspaceSelection;
  isStaleSelection: boolean;
  playheadSec: number;
  onSeek: (sec: number) => void;
  onSelectItem: (item: EditLeftNavItem) => void;
  onSendPromptToComposer: (prompt: string) => void;
  onChangeSelection: (next: EditWorkspaceSelection) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const WorkspaceCenterView: React.FC<WorkspaceCenterViewProps> = ({
  projectId,
  aspectRatio = '9:16',
  activeItem,
  editController,
  editModeAuthorized,
  selection,
  isStaleSelection,
  playheadSec,
  onSeek,
  onSelectItem,
  onSendPromptToComposer,
  onChangeSelection,
  onRecordEvent,
  onToast,
}) => {
  const itemSpec = EDIT_LEFT_NAV_ITEMS.find((i) => i.id === activeItem) || EDIT_LEFT_NAV_ITEMS[0];
  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const hasFlattenedOnly =
    mediaRows.some((m: any) => m.source_origin === 'external_flattened') &&
    mediaRows.every((m: any) => m.source_origin !== 'framora_native');

  // Explicit Permission-Denied State
  if (!editModeAuthorized) {
    return (
      <section
        aria-label={`${itemSpec.label} workspace view`}
        data-testid={`ew-center-${activeItem}`}
        className="flex-1 min-h-0 overflow-y-auto claude-scroll p-4 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-card)] flex items-center justify-center"
      >
        <div className="max-w-md text-center space-y-2">
          <Lock size={22} className="mx-auto text-[var(--cc-warn)]" aria-hidden="true" />
          <h2 className="text-[14px] font-semibold text-[var(--cc-text)]">Edit Mode access required</h2>
          <p className="text-[12px] text-[var(--cc-muted)]">
            Your account does not currently have Edit Mode authorization. Unlock or request access before editing project assets.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={`${itemSpec.label} workspace view`}
      data-testid={`ew-center-${activeItem}`}
      className={`flex-1 min-h-0 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-card)] ${
        activeItem === 'media'
          ? 'p-3 flex flex-col overflow-hidden gap-2'
          : 'p-4 overflow-y-auto claude-scroll space-y-4'
      }`}
    >
      {/* Header (omitted visually for Media view only to maximize clean preview space) */}
      {activeItem === 'media' ? (
        <h2 className="sr-only">{itemSpec.label}</h2>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--cc-border)]">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--cc-text)]">{itemSpec.label}</h2>
            <p className="text-[11.5px] text-[var(--cc-muted)]">
              Conversational workspace view · synced with real project data
            </p>
          </div>
          {editController.loading && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--cc-info)]">
              <Loader2 size={12} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Syncing real project data…
            </span>
          )}
        </div>
      )}

      {/* Stale Selection Warning */}
      {isStaleSelection && (
        <div
          role="alert"
          data-testid="ew-stale-selection-banner"
          className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[11.5px] text-[var(--cc-warn)] flex items-center gap-2"
        >
          <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
          <span>Your current selection is bound to an older revision. Re-select on the timeline before sending targeted edit instructions.</span>
        </div>
      )}

      {/* Native vs Flattened Source Honesty Notice */}
      {hasFlattenedOnly && (activeItem === 'media' || activeItem === 'scenes' || activeItem === 'storyboard') && (
        <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[11.5px] text-[var(--cc-info)] flex items-center gap-2">
          <Info size={14} className="shrink-0" aria-hidden="true" />
          <span>Flattened imported video detected. Original unflattened layers, separate narration tracks, and source text layers are unavailable.</span>
        </div>
      )}

      {/* Real Data Content per Left Navigation Item */}
      {activeItem === 'media' && (
        <MediaPanel
          projectId={projectId}
          aspectRatio={aspectRatio}
          editController={editController}
          selection={selection}
          playheadSec={playheadSec}
          onSeek={onSeek}
          onChangeSelection={onChangeSelection}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'references' && (
        <ReferencesPanel
          projectId={projectId}
          editController={editController}
          onOpenStyles={() => onSelectItem('styles')}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'scenes' && (
        <ScenesPanel
          projectId={projectId}
          editController={editController}
          selection={selection}
          onSeek={onSeek}
          onChangeSelection={onChangeSelection}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'storyboard' && (
        <StoryboardPanel
          projectId={projectId}
          editController={editController}
          selection={selection}
          onChangeSelection={onChangeSelection}
          onOpenEditingPlan={() => onSelectItem('editing-plan')}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'editing-plan' && (
        <EditingPlanPanel
          projectId={projectId}
          editController={editController}
          onOpenStoryboard={() => onSelectItem('storyboard')}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'styles' && (
        <StylesPanel
          projectId={projectId}
          editController={editController}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'brand-assets' && (
        <BrandAssetsPanel
          projectId={projectId}
          editController={editController}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'music-sfx' && (
        <MusicSfxPanel
          projectId={projectId}
          editController={editController}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'captions' && (
        <CaptionsPanel
          projectId={projectId}
          editController={editController}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'graphics' && (
        <GraphicsPanel
          editController={editController}
          onOpenBrandAssets={() => onSelectItem('brand-assets')}
          onSendPromptToComposer={onSendPromptToComposer}
        />
      )}

      {activeItem === 'effects' && (
        <EffectsPanel
          projectId={projectId}
          editController={editController}
          selection={selection}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}

      {activeItem === 'transitions' && (
        <TransitionsPanel
          editController={editController}
          onSendPromptToComposer={onSendPromptToComposer}
        />
      )}

      {activeItem === 'exports' && (
        <ExportsPanel
          projectId={projectId}
          editController={editController}
          onSendPromptToComposer={onSendPromptToComposer}
          onRecordEvent={onRecordEvent}
          onToast={onToast}
        />
      )}
    </section>
  );
};
