import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  RotateCcw,
} from 'lucide-react';
import {
  Message,
  FileDiffSummary,
  type AspectRatio,
  type ComposerMode,
  type WorkspaceSelectionContext,
} from '../types';
import { DiffBlock } from './DiffBlock';
import { PermissionCard } from './PermissionCard';
import { ComposerStructuredCard } from './ComposerStructuredCard';
import { SafeMarkdown } from '../chat/markdown';
import { ActivityGroup } from '../chat/ActivityGroup';
import { PlanChecklist } from '../chat/PlanChecklist';
import { InlineApprovalCard } from '../chat/InlineApprovalCard';
import type { ActivityStep, InlineApprovalData, PlanChecklistData } from '../chat/types';
import type { ArtifactSelection } from '../chat/selectionClient';
import type { GenerativeActionHandlers } from '../generative-ui/actions';
import type { StyleFoundryController } from './foundry/useStyleFoundryController';
import type { CreateWorkspaceController } from './workspace/useCreateWorkspace';
import type { EditWorkspaceController } from './workspace/useEditWorkspace';

interface AssistantMessageProps {
  message: Message;
  onOpenDiff: (diff: FileDiffSummary) => void;
  onPermissionRespond: (id: string, status: 'allowed' | 'always_allowed' | 'denied') => void;
  onRetry?: (messageId?: string) => void;
  onTodoToggle?: (todoId: string) => void;
  onFeedback?: (messageId: string, feedback: 'up' | 'down' | null) => void;
  onActionCompleted?: (title: string, detail: string, responseData?: any) => void;
  onRequestPrompt?: (prompt: string) => void;
  onApprovalDecide?: (approvalId: string, optionId: string, revisionId: string, contentHash: string) => void;
  branchInfo?: { index: number; total: number; onPrev: () => void; onNext: () => void } | null;
  aspectRatio?: AspectRatio;
  durationSec?: number;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  onSwitchMode?: (mode: ComposerMode) => void;
  isLatestReMessage?: boolean;
  isLatestMessage?: boolean;
  generativeActionHandlers?: GenerativeActionHandlers;
  activeSelections?: ArtifactSelection[];
  onChangeArtifactSelection?: (artifactId: string, next: ArtifactSelection | null) => void;
}

const AssistantMessageInner: React.FC<AssistantMessageProps> = ({
  message,
  onOpenDiff,
  onPermissionRespond,
  onRetry,
  onActionCompleted,
  onRequestPrompt,
  onApprovalDecide,
  branchInfo,
  aspectRatio,
  durationSec,
  onChangeAspectRatio,
  selectionContext,
  onChangeSelectionContext,
  createController,
  editController,
  reController,
  onSwitchMode,
  isLatestReMessage = false,
  isLatestMessage = false,
  generativeActionHandlers,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const [copiedFull, setCopiedFull] = useState(false);

  const handleCopyFullMessage = () => {
    try {
      void navigator.clipboard?.writeText(message.content);
      setCopiedFull(true);
      window.setTimeout(() => setCopiedFull(false), 1800);
    } catch {}
  };

  // Derive compact activity steps ONLY from real tool/activity events (never chain-of-thought)
  const activitySteps = useMemo<ActivityStep[]>(() => {
    const out: ActivityStep[] = [];
    if (Array.isArray(message.parts)) {
      for (const p of message.parts) {
        if (p?.type === 'activity' && p.data) {
          out.push({
            activityId: String(p.data.activityId || p.id),
            label: String(p.data.label || 'Working'),
            groupId: p.data.groupId ? String(p.data.groupId) : undefined,
            detail: p.data.detail ? String(p.data.detail) : undefined,
            progressCurrent:
              typeof p.data.progressCurrent === 'number' ? p.data.progressCurrent : undefined,
            progressTotal:
              typeof p.data.progressTotal === 'number' ? p.data.progressTotal : undefined,
            status:
              p.data.status === 'running' ||
              p.data.status === 'failed' ||
              p.data.status === 'cancelled'
                ? p.data.status
                : 'done',
            elapsedMs: typeof p.data.elapsedMs === 'number' ? p.data.elapsedMs : undefined,
            summary: p.data.summary ? String(p.data.summary) : undefined,
            warnings: Array.isArray(p.data.warnings) ? p.data.warnings.map(String) : undefined,
          });
        }
      }
    }
    if (out.length === 0 && Array.isArray(message.toolCalls) && message.toolCalls.length > 0) {
      for (const tc of message.toolCalls) {
        out.push({
          activityId: tc.id,
          label: tc.summary,
          detail: tc.commandOrPath,
          summary: tc.output,
          status: tc.status === 'error' ? 'failed' : tc.status === 'running' ? 'running' : 'done',
        });
      }
    }
    return out;
  }, [message.parts, message.toolCalls]);

  // Derive live plan checklist from parts or legacy todoCard
  const planData = useMemo<PlanChecklistData | null>(() => {
    if (Array.isArray(message.parts)) {
      const part = [...message.parts].reverse().find((p) => p?.type === 'plan');
      if (part?.data && Array.isArray(part.data.steps) && part.data.steps.length > 0) {
        return {
          planId: String(part.data.planId || part.id),
          title: String(part.data.title || 'Execution plan'),
          steps: part.data.steps as PlanChecklistData['steps'],
          collapsed: Boolean(part.data.collapsed),
        };
      }
    }
    if (message.todoCard && message.todoCard.items.length > 0) {
      return {
        planId: 'legacy_plan',
        title: message.todoCard.title || 'Execution plan',
        steps: message.todoCard.items.map((i) => ({
          id: i.id,
          label: i.text,
          status: i.status === 'completed' ? 'done' : i.status === 'in_progress' ? 'running' : 'pending',
        })),
      };
    }
    return null;
  }, [message.parts, message.todoCard]);

  // Derive inline approval requests from versioned parts
  const approvals = useMemo<InlineApprovalData[]>(() => {
    if (!Array.isArray(message.parts)) return [];
    return message.parts
      .filter((p) => p?.type === 'approval_request' && p.data)
      .map((p) => p.data as unknown as InlineApprovalData);
  }, [message.parts]);

  // Derive inline error part
  const errorPart = useMemo<{ message: string; retryable: boolean } | null>(() => {
    if (message.error) {
      return { message: message.error, retryable: message.retryable ?? true };
    }
    if (Array.isArray(message.parts)) {
      const ep = [...message.parts].reverse().find((p) => p?.type === 'error');
      if (ep?.data?.message) {
        return {
          message: String(ep.data.message),
          retryable: Boolean(ep.data.retryable ?? true),
        };
      }
    }
    return null;
  }, [message.error, message.retryable, message.parts]);

  const isPartialCancelled = message.status === 'cancelled' || Boolean(message.partial);

  return (
    <article
      data-testid="chat-assistant-message"
      data-message-id={message.id}
      className="my-5 group relative select-text transition-colors"
    >
      {/* 1. Compact Activity Steps (real events only — private chain-of-thought never rendered) */}
      {activitySteps.length > 0 && <ActivityGroup steps={activitySteps} />}

      {/* 2. Live Plan Checklist */}
      {planData && <PlanChecklist plan={planData} />}

      {/* 3. Inline Approvals (versioned parts + legacy PermissionCard) */}
      {approvals.map((ap) => (
        <InlineApprovalCard
          key={ap.approvalId}
          approval={ap}
          onDecide={onApprovalDecide}
        />
      ))}
      {message.permissionRequest && (
        <PermissionCard
          permission={message.permissionRequest}
          onRespond={(status) => onPermissionRespond(message.permissionRequest!.id, status)}
        />
      )}

      {/* 4. Mini Diff Blocks */}
      {message.fileDiffs && message.fileDiffs.length > 0 && (
        <div className="space-y-2 my-3">
          {message.fileDiffs.map((diff) => (
            <DiffBlock key={diff.id} diff={diff} onOpenDiff={onOpenDiff} />
          ))}
        </div>
      )}

      {/* 5. Safe Markdown text content */}
      {(message.content || message.isStreaming) && (
        <div className="text-[14px] leading-[1.6] text-[var(--cc-text)]">
          <SafeMarkdown content={message.content} />
          {message.isStreaming && (
            <span className="claude-cursor" aria-hidden="true" />
          )}
        </div>
      )}

      {/* 6. Cancelled / partial output indicator */}
      {isPartialCancelled && !message.isStreaming && (
        <div
          data-testid="chat-partial-label"
          className="mt-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-[11px] font-mono text-amber-300"
        >
          <span>Stopped — partial response</span>
        </div>
      )}

      {/* 7. Inline Error Part with Retry */}
      {errorPart && !message.isStreaming && (
        <div
          role="alert"
          data-testid="chat-inline-error"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm,9px)] border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
            <span className="break-words">{errorPart.message}</span>
          </span>
          {errorPart.retryable && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(message.id)}
              className="min-h-[36px] sm:min-h-[28px] px-2.5 rounded-[var(--radius-xs,6px)] border border-rose-400/50 bg-rose-500/15 hover:bg-rose-500/25 text-[11.5px] font-medium text-rose-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {/* 8. Structured Artifacts */}
      <ComposerStructuredCard
        structuredParts={message.structuredParts}
        onActionCompleted={onActionCompleted}
        onRequestPrompt={onRequestPrompt}
        aspectRatio={aspectRatio}
        durationSec={durationSec}
        onChangeAspectRatio={onChangeAspectRatio}
        selectionContext={selectionContext}
        onChangeSelectionContext={onChangeSelectionContext}
        createController={createController}
        editController={editController}
        reController={reController}
        onSwitchMode={onSwitchMode}
        isLatestReMessage={isLatestReMessage}
        isLatestMessage={isLatestMessage}
        generativeActionHandlers={generativeActionHandlers}
        activeSelections={activeSelections}
        onChangeArtifactSelection={onChangeArtifactSelection}
        onApprovalDecide={onApprovalDecide}
      />

      {/* Minimal Message Actions (Copy, Retry, optional Branch switcher — no reactions or extra chrome) */}
      {!message.isStreaming && (
        <div className="flex items-center gap-1 mt-2 text-[var(--cc-muted)]">
          <div className="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={handleCopyFullMessage}
            aria-label="Copy response"
            title="Copy response"
            className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] hover:bg-[var(--cc-card)] hover:text-[var(--cc-text)] transition-colors cursor-pointer"
          >
            {copiedFull ? (
              <Check size={13} className="text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
          </button>

          {onRetry && (
            <button
              type="button"
              onClick={() => onRetry(message.id)}
              aria-label="Retry response"
              title="Regenerate response (keeps previous version)"
              className="min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px] inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] hover:bg-[var(--cc-card)] hover:text-[var(--cc-text)] transition-colors cursor-pointer"
            >
              <RotateCcw size={13} aria-hidden="true" />
            </button>
          )}
          </div>

          {branchInfo && branchInfo.total > 1 && (
            <div
              data-testid="chat-branch-switcher"
              className="inline-flex items-center gap-0.5 ml-1 px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10.5px]"
            >
              <button
                type="button"
                aria-label="Previous response branch"
                disabled={branchInfo.index <= 0}
                onClick={branchInfo.onPrev}
                className="p-0.5 hover:text-[var(--cc-text)] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft size={11} aria-hidden="true" />
              </button>
              <span>
                {branchInfo.index + 1}/{branchInfo.total}
              </span>
              <button
                type="button"
                aria-label="Next response branch"
                disabled={branchInfo.index >= branchInfo.total - 1}
                onClick={branchInfo.onNext}
                className="p-0.5 hover:text-[var(--cc-text)] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight size={11} aria-hidden="true" />
              </button>
            </div>
          )}

          <span className="text-[11px] text-[var(--cc-muted)]/70 ml-2 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">{message.timestamp}</span>
        </div>
      )}
    </article>
  );
};

export const AssistantMessage = React.memo(AssistantMessageInner);
AssistantMessage.displayName = 'AssistantMessage';
