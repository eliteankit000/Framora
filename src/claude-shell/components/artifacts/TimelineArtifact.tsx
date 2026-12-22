import React, { useMemo, useState } from 'react';
import { Layers, Redo2, Sparkles, Undo2 } from 'lucide-react';
import type { AspectRatio, WorkspaceSelectionContext } from '../../types';
import type { TimelineArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import { MultiTrackTimeline } from '../workspace/MultiTrackTimeline';
import { buildTimelineForMode } from '../workspace/timelineAdapter';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const TimelineArtifactView: React.FC<{
  artifact: TimelineArtifact;
  aspectRatio?: AspectRatio;
  durationSec?: number;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  onRequestPrompt?: (prompt: string) => void;
  defaultExpanded?: boolean;
}> = ({
  artifact,
  aspectRatio,
  durationSec = 30,
  createController,
  editController,
  selectionContext,
  onChangeSelectionContext,
  onRequestPrompt,
  defaultExpanded = true,
}) => {
  const isEdit = artifact.data.domain === 'edit';
  const [playheadSec, setPlayheadSec] = useState(0);
  const [tlPrompt, setTlPrompt] = useState('');

  const timelineData = useMemo(
    () =>
      buildTimelineForMode(isEdit ? 'edit' : 'create', aspectRatio || artifact.data.aspectRatio, durationSec, {
        createController,
        editController,
      }),
    [artifact.data.aspectRatio, aspectRatio, createController, durationSec, editController, isEdit],
  );

  const pendingProposals = isEdit ? (editController?.timelineProposals || []).filter((p: any) => p.status === 'proposed') : [];

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      defaultExpanded={defaultExpanded}
      icon={<Layers size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${timelineData.tracks.length} tracks · ${timelineData.totalDurationSec.toFixed(1)}s`}
      onRefresh={() => (isEdit ? editController?.refresh() : createController?.refresh())}
      refreshing={Boolean(isEdit ? editController?.loading : createController?.loading)}
      compactSummary={
        <span className="truncate block">
          Multi-track timeline ({timelineData.tracks.map((t) => t.name).join(', ')})
          {pendingProposals.length > 0 ? ` · ${pendingProposals.length} pending proposals` : ''}
        </span>
      }
    >
      {({ isFullscreen }) => (
        <div className="space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {isEdit && editController && (
                <>
                  <button
                    type="button"
                    data-testid="artifact-tl-undo-btn"
                    disabled={!editController.activeTimeline?.id || editController.busyAction === 'undo-tl'}
                    onClick={() => void editController.undoTimeline()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] disabled:opacity-40 cursor-pointer"
                  >
                    <Undo2 size={11} />
                    <span>Undo Revision</span>
                  </button>
                  <button
                    type="button"
                    data-testid="artifact-tl-redo-btn"
                    disabled={!editController.activeTimeline?.id || editController.busyAction === 'redo-tl'}
                    onClick={() => void editController.redoTimeline()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] disabled:opacity-40 cursor-pointer"
                  >
                    <Redo2 size={11} />
                    <span>Redo</span>
                  </button>
                </>
              )}
              {!isEdit && createController && !createController.activeTimeline && (
                <button
                  type="button"
                  data-testid="artifact-tl-init-btn"
                  onClick={() => void createController.initializeTimeline()}
                  className="cc-btn-accent px-2.5 py-1 rounded-control text-[11px] cursor-pointer"
                >
                  Initialize Structured Timeline
                </button>
              )}
            </div>

            {pendingProposals.map((prop: any) => (
              <button
                key={prop.id}
                type="button"
                onClick={() => void editController?.applyTimelineProposal(prop.id)}
                className="cc-btn-accent px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
              >
                Apply: {String(prop.instruction || 'Proposal').slice(0, 36)}
              </button>
            ))}
          </div>

          <div
            className={`rounded-md border border-[var(--cc-border)] overflow-hidden flex flex-col ${
              isFullscreen ? 'h-[58vh]' : 'h-[260px]'
            }`}
          >
            <MultiTrackTimeline
              timelineData={timelineData}
              playheadSec={playheadSec}
              onSeek={setPlayheadSec}
              selectionContext={selectionContext}
              onChangeSelectionContext={onChangeSelectionContext}
              createController={createController}
              editController={editController}
            />
          </div>

          {onRequestPrompt && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!tlPrompt.trim()) return;
                onRequestPrompt(tlPrompt.trim());
                setTlPrompt('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={tlPrompt}
                onChange={(e) => setTlPrompt(e.target.value)}
                placeholder="Natural-language timeline command (e.g. 'Shorten opening clip to 3s' or 'Move scene 3 after scene 5')..."
                className="flex-1 px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
              />
              <button
                type="submit"
                disabled={!tlPrompt.trim()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-control border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/15 text-[11px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
              >
                <Sparkles size={11} />
                <span>Send Edit</span>
              </button>
            </form>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
