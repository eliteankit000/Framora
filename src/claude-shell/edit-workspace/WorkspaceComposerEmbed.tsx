import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import type { Message, FileDiffSummary, AspectRatio, ComposerMode, WorkspaceSelectionContext } from '../types';
import type { GenerativeActionHandlers } from '../generative-ui/actions';
import type { CreateWorkspaceController } from '../components/workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import type { StyleFoundryController } from '../components/foundry/useStyleFoundryController';
import type { EditLeftNavItem } from './types';

export interface WorkspaceComposerEmbedProps {
  messages: Message[];
  composerProps: React.ComponentProps<typeof Composer>;
  aspectRatio: AspectRatio;
  durationSec: number;
  selectionContext: WorkspaceSelectionContext | null;
  onChangeSelectionContext: (ctx: WorkspaceSelectionContext | null) => void;
  onOpenDiff: (diff: FileDiffSummary) => void;
  onPermissionRespond: (id: string, status: 'allowed' | 'always_allowed' | 'denied') => void;
  onRetry?: () => void;
  onFeedback?: (messageId: string, feedback: 'up' | 'down' | null) => void;
  onTodoToggle?: (todoId: string) => void;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  onSwitchMode?: (mode: ComposerMode) => void;
  onRequestPrompt?: (prompt: string) => void;
  onActionCompleted?: (title: string, detail: string, responseData?: any) => void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  generativeActionHandlers?: GenerativeActionHandlers;
  onShowInWorkspace: (target: EditLeftNavItem) => void;
}

/**
 * Reuses the exact same Composer and MessageList components inside the Edit Workspace right area.
 * Heavy artifacts can jump directly into their matching panel via "Show in workspace".
 */
export const WorkspaceComposerEmbed: React.FC<WorkspaceComposerEmbedProps> = ({
  messages,
  composerProps,
  aspectRatio,
  durationSec,
  selectionContext,
  onChangeSelectionContext,
  onOpenDiff,
  onPermissionRespond,
  onRetry,
  onFeedback,
  onTodoToggle,
  onChangeAspectRatio,
  onSwitchMode,
  onRequestPrompt,
  onActionCompleted,
  createController,
  editController,
  reController,
  generativeActionHandlers,
  onShowInWorkspace,
}) => {
  // Detect latest Edit artifact type in conversation for quick "Show in workspace" jump
  const lastArtifactTarget = React.useMemo<EditLeftNavItem | null>(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const parts = (messages[i].structuredParts as any)?.generativeArtifacts;
      if (!Array.isArray(parts)) continue;
      for (const art of parts) {
        const t = String(art?.type || '');
        if (t === 'edit_storyboard') return 'storyboard';
        if (t === 'edit_plan') return 'editing-plan';
        if (t === 'edit_style_recipe') return 'styles';
        if (t === 'footage_analysis') return 'scenes';
        if (t === 'media_intake' || t === 'media_search') return 'media';
        if (t === 'edit_exports') return 'exports';
      }
    }
    return null;
  }, [messages]);

  return (
    <section
      aria-label="Composer Chat"
      data-testid="ew-composer-embed"
      className="flex-1 min-h-0 flex flex-col bg-[var(--cc-page)] border-t border-[var(--cc-border)]"
    >
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
        <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
          Composer Chat
        </span>
        {lastArtifactTarget && (
          <button
            type="button"
            data-testid="ew-show-in-workspace-btn"
            onClick={() => onShowInWorkspace(lastArtifactTarget)}
            className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--cc-accent)] hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-accent)]"
          >
            <span>Show in workspace</span>
            <ArrowUpRight size={11} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {messages.length === 0 ? (
          <div className="flex-1 flex items-center justify-center p-3 text-center text-[11.5px] text-[var(--cc-muted)]">
            Describe any edit — with or without a timeline selection — and Composer Chat will propose safe, reversible operations.
          </div>
        ) : (
          <MessageList
            messages={messages}
            onOpenDiff={onOpenDiff}
            onPermissionRespond={onPermissionRespond}
            onRetry={onRetry}
            onFeedback={onFeedback}
            onTodoToggle={onTodoToggle}
            aspectRatio={aspectRatio}
            durationSec={durationSec}
            onChangeAspectRatio={onChangeAspectRatio}
            selectionContext={selectionContext}
            onChangeSelectionContext={onChangeSelectionContext}
            createController={createController}
            editController={editController}
            reController={reController}
            generativeActionHandlers={generativeActionHandlers}
            onSwitchMode={onSwitchMode}
            onRequestPrompt={onRequestPrompt}
            onActionCompleted={onActionCompleted}
          />
        )}
      </div>

      <div className="shrink-0 w-full">
        <Composer variant="sticky" workspaceMinimal={true} {...composerProps} />
      </div>
    </section>
  );
};
