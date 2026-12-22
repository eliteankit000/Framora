import React, { useRef, useEffect, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { Message, FileDiffSummary, type AspectRatio, type ComposerMode, type WorkspaceSelectionContext } from '../types';
import { UserMessage } from './UserMessage';
import { AssistantMessage } from './AssistantMessage';
import { ModeAnnouncementCard } from './ModeAnnouncementCard';
import type { GenerativeActionHandlers } from '../generative-ui/actions';
import type { StyleFoundryController } from './foundry/useStyleFoundryController';
import type { CreateWorkspaceController } from './workspace/useCreateWorkspace';
import type { EditWorkspaceController } from './workspace/useEditWorkspace';

interface MessageListProps {
  messages: Message[];
  onOpenDiff: (diff: FileDiffSummary) => void;
  onPermissionRespond: (id: string, status: 'allowed' | 'always_allowed' | 'denied') => void;
  onRetry?: () => void;
  onTodoToggle?: (todoId: string) => void;
  onFeedback?: (messageId: string, feedback: 'up' | 'down' | null) => void;
  onActionCompleted?: (title: string, detail: string, responseData?: any) => void;
  onRequestPrompt?: (prompt: string) => void;
  aspectRatio?: AspectRatio;
  durationSec?: number;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  onSwitchMode?: (mode: ComposerMode) => void;
  generativeActionHandlers?: GenerativeActionHandlers;
}

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  onOpenDiff,
  onPermissionRespond,
  onRetry,
  onTodoToggle,
  onFeedback,
  onActionCompleted,
  onRequestPrompt,
  aspectRatio,
  durationSec,
  onChangeAspectRatio,
  selectionContext,
  onChangeSelectionContext,
  createController,
  editController,
  reController,
  onSwitchMode,
  generativeActionHandlers,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Check scroll position to display "Jump to latest" floating pill
  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const isScrolledUp = scrollHeight - scrollTop - clientHeight > 180;
    setShowScrollBottom(isScrolledUp);
  };

  const scrollToBottom = (smooth = true) => {
    bottomRef.current?.scrollIntoView({
      behavior: smooth ? 'smooth' : 'auto',
      block: 'end',
    });
  };

  useEffect(() => {
    // Auto-scroll on new messages or streaming changes
    if (!showScrollBottom) {
      scrollToBottom(true);
    }
  }, [messages, showScrollBottom]);

  let latestReMessageId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (
      m.role === 'assistant' &&
      (m.structuredParts?.reverseEngineeringMode || m.structuredParts?.mode === 'reverse_engineering') &&
      ((Array.isArray(m.structuredParts?.generativeArtifacts) && m.structuredParts.generativeArtifacts.length > 0) ||
        m.structuredParts?.styleArtifact ||
        reController?.styleDetail)
    ) {
      latestReMessageId = m.id;
      break;
    }
  }

  return (
    <div className="relative flex-1 h-full min-h-0 flex flex-col">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 md:px-8 py-6 claude-scroll"
      >
        <div className="max-w-[768px] mx-auto w-full">
          {messages.map((message, idx) => {
            if (message.role === 'user') {
              return (
                <UserMessage
                  key={message.id}
                  content={message.content}
                  timestamp={message.timestamp}
                  attachments={message.attachments}
                />
              );
            }
            if (message.role === 'system' || message.structuredParts?.modeAnnouncement?.type === 'mode_announcement') {
              const ann = message.structuredParts?.modeAnnouncement;
              const annMode = (ann?.mode || message.structuredParts?.mode || 'create') as ComposerMode;
              return (
                <ModeAnnouncementCard
                  key={message.id}
                  mode={annMode}
                  timestamp={message.timestamp}
                  announcement={ann}
                />
              );
            }
            return (
              <AssistantMessage
                key={message.id}
                message={message}
                onOpenDiff={onOpenDiff}
                onPermissionRespond={onPermissionRespond}
                onRetry={onRetry}
                onTodoToggle={onTodoToggle}
                onFeedback={onFeedback}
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
                isLatestReMessage={message.id === latestReMessageId}
                isLatestMessage={idx === messages.length - 1}
                generativeActionHandlers={generativeActionHandlers}
              />
            );
          })}

          <div ref={bottomRef} className="h-6" />
        </div>
      </div>

      {/* "Jump to latest" floating pill */}
      {showScrollBottom && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 animate-fadeIn">
          <button
            onClick={() => scrollToBottom(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium shadow-md transition-all hover:scale-105"
            style={{
              backgroundColor: 'var(--cc-card)',
              border: '1px solid var(--cc-border-strong)',
              color: 'var(--cc-text)',
            }}
          >
            <ArrowDown size={13} style={{ color: 'var(--cc-accent)' }} />
            <span>Jump to latest</span>
          </button>
        </div>
      )}
    </div>
  );
};
