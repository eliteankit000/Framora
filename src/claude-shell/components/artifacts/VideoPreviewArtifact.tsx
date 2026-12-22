import React from 'react';
import { Film, ShieldCheck } from 'lucide-react';
import type { AspectRatio, WorkspaceSelectionContext } from '../../types';
import type { VideoPreviewArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import type { StyleFoundryController } from '../foundry/useStyleFoundryController';
import { UnifiedPreviewer } from '../workspace/UnifiedPreviewer';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const VideoPreviewArtifactView: React.FC<{
  artifact: VideoPreviewArtifact;
  aspectRatio?: AspectRatio;
  durationSec?: number;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  defaultExpanded?: boolean;
}> = ({
  artifact,
  aspectRatio,
  durationSec = 30,
  onChangeAspectRatio,
  createController,
  editController,
  reController,
  selectionContext,
  onChangeSelectionContext,
  defaultExpanded = true,
}) => {
  const kindLabel =
    artifact.data.previewKind === 'final'
      ? 'Final Validated Render'
      : artifact.data.previewKind === 'validated'
        ? 'Validated Draft'
        : 'Draft Preview (Unvalidated)';

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      defaultExpanded={defaultExpanded}
      icon={<Film size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${kindLabel} · ${aspectRatio || artifact.data.aspectRatio}`}
      badgeTone={artifact.data.qaPassed && artifact.data.previewKind === 'final' ? 'success' : 'accent'}
      headerActions={
        artifact.data.expiresAt ? (
          <span className="hidden sm:inline font-mono text-[10px] text-[var(--cc-muted)] px-2 py-0.5 rounded-full border border-[var(--cc-border)]">
            Private URL expires soon
          </span>
        ) : null
      }
      compactSummary={
        <span className="truncate block">
          {kindLabel} · {aspectRatio || artifact.data.aspectRatio} · {artifact.data.durationSec}s
        </span>
      }
    >
      {({ isFullscreen }) => (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-[var(--cc-muted)]">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck size={12} className={artifact.data.qaPassed ? 'text-emerald-400' : 'text-amber-300'} />
              <span>
                {artifact.data.qaPassed
                  ? 'Authenticated private stream · Output validation passed'
                  : 'Draft / composition stage — only QA-passed cloud renders are marked Final Output'}
              </span>
            </span>
          </div>
          <div
            className={`rounded-media border border-[var(--cc-border)] overflow-hidden flex flex-col ${
              isFullscreen ? 'h-[68vh]' : 'h-[420px]'
            }`}
          >
            <UnifiedPreviewer
              mode={artifact.data.domain}
              projectId={artifact.projectId}
              aspectRatio={aspectRatio || artifact.data.aspectRatio}
              onChangeAspectRatio={onChangeAspectRatio}
              durationSec={durationSec || artifact.data.durationSec}
              createController={createController}
              editController={editController}
              reController={reController}
              selectionContext={selectionContext}
              onChangeSelectionContext={onChangeSelectionContext}
            />
          </div>
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
