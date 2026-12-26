import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, WifiOff } from 'lucide-react';
import { Message, FileDiffSummary, type AspectRatio, type ComposerMode, type WorkspaceSelectionContext } from '../types';
import { UserMessage } from './UserMessage';
import { AssistantMessage } from './AssistantMessage';
import { ModeAnnouncementCard } from './ModeAnnouncementCard';
import type { CompactionBannerData, StreamConnectionStatus } from '../chat/types';
import type { ArtifactSelection } from '../chat/selectionClient';
import type { GenerativeActionHandlers } from '../generative-ui/actions';
import type { StyleFoundryController } from './foundry/useStyleFoundryController';
import type { CreateWorkspaceController } from './workspace/useCreateWorkspace';
import type { EditWorkspaceController } from './workspace/useEditWorkspace';

interface MessageListProps {
  messages: Message[];
  onOpenDiff: (diff: FileDiffSummary) => void;
  onPermissionRespond: (id: string, status: 'allowed' | 'always_allowed' | 'denied') => void;
  onRetry?: (messageId?: string) => void;
  onEditResend?: (messageId: string, nextText: string) => void;
  onApprovalDecide?: (approvalId: string, optionId: string, revisionId: string, contentHash: string) => void;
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
  activeSelections?: ArtifactSelection[];
  onChangeArtifactSelection?: (artifactId: string, next: ArtifactSelection | null) => void;
  compaction?: CompactionBannerData | null;
  connectionStatus?: StreamConnectionStatus;
  hasEarlierMessages?: boolean;
  loadingEarlier?: boolean;
  onLoadEarlier?: () => void;
}

const VIRTUALIZE_THRESHOLD = 60;
const ESTIMATED_ROW_HEIGHT = 132;
const OVERSCAN_PX = 800;

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  onOpenDiff,
  onPermissionRespond,
  onRetry,
  onEditResend,
  onApprovalDecide,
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
  activeSelections,
  onChangeArtifactSelection,
  compaction,
  connectionStatus,
  hasEarlierMessages,
  loadingEarlier,
  onLoadEarlier,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const heightsRef = useRef<Map<string, number>>(new Map());
  const rafScrollRef = useRef<number | null>(null);
  const stickyBottomRef = useRef(true);
  const prependAnchorRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
    firstId: string | undefined;
  } | null>(null);

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(720);
  const [layoutTick, setLayoutTick] = useState(0);
  const [activeAssistantBranchIdx, setActiveAssistantBranchIdx] = useState<Record<string, number>>({});
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const announcedEndIdsRef = useRef<Set<string>>(new Set());

  // Group assistant retries/branches sharing the same parent_message_id so old replies remain viewable
  const visibleMessages = useMemo(() => {
    const assistantByParent = new Map<string, Message[]>();
    for (const m of messages) {
      if (m.role === 'assistant' && m.parentMessageId) {
        const list = assistantByParent.get(m.parentMessageId) || [];
        list.push(m);
        assistantByParent.set(m.parentMessageId, list);
      }
    }
    const out: Array<{
      message: Message;
      branchInfo?: { index: number; total: number; onPrev: () => void; onNext: () => void } | null;
    }> = [];
    const seenParents = new Set<string>();
    for (const m of messages) {
      if (m.role === 'assistant' && m.parentMessageId) {
        const siblings = assistantByParent.get(m.parentMessageId) || [m];
        if (siblings.length > 1) {
          if (seenParents.has(m.parentMessageId)) continue;
          seenParents.add(m.parentMessageId);
          const storedIdx = activeAssistantBranchIdx[m.parentMessageId];
          const idx =
            typeof storedIdx === 'number' && storedIdx >= 0 && storedIdx < siblings.length
              ? storedIdx
              : siblings.length - 1;
          const parentId = m.parentMessageId;
          out.push({
            message: siblings[idx],
            branchInfo: {
              index: idx,
              total: siblings.length,
              onPrev: () =>
                setActiveAssistantBranchIdx((prev) => ({ ...prev, [parentId]: Math.max(0, idx - 1) })),
              onNext: () =>
                setActiveAssistantBranchIdx((prev) => ({
                  ...prev,
                  [parentId]: Math.min(siblings.length - 1, idx + 1),
                })),
            },
          });
          continue;
        }
      }
      out.push({ message: m, branchInfo: null });
    }
    return out;
  }, [messages, activeAssistantBranchIdx]);

  const lastUserMessageId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      if (visibleMessages[i].message.role === 'user') return visibleMessages[i].message.id;
    }
    return null;
  }, [visibleMessages]);

  const latestReMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (
        m.role === 'assistant' &&
        (m.structuredParts?.reverseEngineeringMode || m.structuredParts?.mode === 'reverse_engineering') &&
        ((Array.isArray(m.structuredParts?.generativeArtifacts) && m.structuredParts.generativeArtifacts.length > 0) ||
          m.structuredParts?.styleArtifact ||
          reController?.styleDetail)
      ) {
        return m.id;
      }
    }
    return null;
  }, [messages, reController?.styleDetail]);

  // Announce ONLY completed assistant chunks politely (never every token)
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || last.isStreaming) return;
    if (announcedEndIdsRef.current.has(last.id)) return;
    announcedEndIdsRef.current.add(last.id);
    if (last.status === 'cancelled') {
      setLiveAnnouncement('Response stopped. Partial output kept.');
    } else if (last.status === 'error') {
      setLiveAnnouncement('Response failed. Retry option available.');
    } else {
      const snippet = (last.content || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      setLiveAnnouncement(snippet ? `Assistant replied: ${snippet}` : 'Assistant reply complete.');
    }
  }, [messages]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = containerRef.current;
    if (!el) return;
    stickyBottomRef.current = true;
    setShowScrollBottom(false);
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (rafScrollRef.current !== null) return;
    rafScrollRef.current = window.requestAnimationFrame(() => {
      rafScrollRef.current = null;
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const scrolledUp = distFromBottom > 120;
      stickyBottomRef.current = !scrolledUp;
      setShowScrollBottom(scrolledUp);
      setScrollTop(el.scrollTop);
      setViewportHeight(el.clientHeight || 720);
    });
  }, []);

  // Restore scroll anchor after prepending older messages so viewport does not jump
  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    const el = containerRef.current;
    if (!anchor || !el) return;
    if (messages[0]?.id !== anchor.firstId) {
      const delta = el.scrollHeight - anchor.prevScrollHeight;
      el.scrollTop = Math.max(0, anchor.prevScrollTop + delta);
      setScrollTop(el.scrollTop);
      prependAnchorRef.current = null;
    }
  }, [messages]);

  const handleLoadEarlierClick = useCallback(() => {
    if (!onLoadEarlier || loadingEarlier) return;
    const el = containerRef.current;
    if (el) {
      stickyBottomRef.current = false;
      prependAnchorRef.current = {
        prevScrollHeight: el.scrollHeight,
        prevScrollTop: el.scrollTop,
        firstId: messages[0]?.id,
      };
    }
    onLoadEarlier();
  }, [onLoadEarlier, loadingEarlier, messages]);

  // Stick to bottom smoothly while user is anchored at the bottom (rAF throttled)
  useEffect(() => {
    if (!stickyBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      const el = containerRef.current;
      if (el && stickyBottomRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [visibleMessages, layoutTick]);

  // Measure viewport height
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setViewportHeight(el.clientHeight || 720);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const measureRef = useCallback((id: string) => {
    return (node: HTMLDivElement | null) => {
      if (!node) return;
      const h = node.getBoundingClientRect().height;
      const prev = heightsRef.current.get(id);
      if (h > 0 && (!prev || Math.abs(prev - h) > 2)) {
        heightsRef.current.set(id, h);
        setLayoutTick((t) => t + 1);
      }
    };
  }, []);

  // Windowed virtualization for long conversations (>=60 messages; handles 1,000+ smoothly)
  const useVirtual = visibleMessages.length >= VIRTUALIZE_THRESHOLD;
  const virtualSlice = useMemo(() => {
    if (!useVirtual) {
      return {
        start: 0,
        end: visibleMessages.length,
        topPad: 0,
        bottomPad: 0,
      };
    }
    const offsets: number[] = [];
    let total = 0;
    for (let i = 0; i < visibleMessages.length; i++) {
      offsets.push(total);
      total += heightsRef.current.get(visibleMessages[i].message.id) ?? ESTIMATED_ROW_HEIGHT;
    }
    const minVisible = Math.max(0, scrollTop - OVERSCAN_PX);
    const maxVisible = scrollTop + viewportHeight + OVERSCAN_PX;

    let start = 0;
    while (start < visibleMessages.length - 1) {
      const h = heightsRef.current.get(visibleMessages[start].message.id) ?? ESTIMATED_ROW_HEIGHT;
      if (offsets[start] + h >= minVisible) break;
      start++;
    }
    let end = start;
    while (end < visibleMessages.length) {
      if (offsets[end] > maxVisible) break;
      end++;
    }
    const topPad = offsets[start] ?? 0;
    const endBottom =
      end < visibleMessages.length
        ? offsets[end]
        : total;
    const bottomPad = Math.max(0, total - endBottom);
    return { start, end, topPad, bottomPad };
  }, [useVirtual, visibleMessages, scrollTop, viewportHeight, layoutTick]);

  const renderedEntries = useVirtual
    ? visibleMessages.slice(virtualSlice.start, virtualSlice.end)
    : visibleMessages;

  const compactionIndex = useMemo(() => {
    if (!compaction?.upToMessageId) return -1;
    return renderedEntries.findIndex((e) => e.message.id === compaction.upToMessageId);
  }, [compaction, renderedEntries]);

  return (
    <div className="relative flex-1 h-full min-h-0 flex flex-col">
      {/* Polite screen-reader announcer for completed chunks (never every token) */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Calm network reconnect status banner */}
      {(connectionStatus === 'reconnecting' || connectionStatus === 'offline') && (
        <div
          role="status"
          data-testid="chat-reconnect-banner"
          className="shrink-0 mx-4 md:mx-8 mt-2 px-3 py-1.5 rounded-[var(--radius-sm,9px)] border border-amber-500/40 bg-amber-500/10 text-[11.5px] font-mono text-amber-300 flex items-center gap-2"
        >
          <WifiOff size={12} className="shrink-0" aria-hidden="true" />
          <span>
            {connectionStatus === 'offline'
              ? 'Offline — waiting to reconnect and resume stream…'
              : 'Reconnecting stream from last received event…'}
          </span>
        </div>
      )}

      <div
        ref={containerRef}
        role="log"
        aria-live="off"
        aria-relevant="additions"
        aria-label="Conversation messages"
        data-testid="chat-message-log"
        data-virtualized={useVirtual ? 'true' : 'false'}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 md:px-8 py-6 claude-scroll"
      >
        <div className="max-w-[768px] mx-auto w-full">
          {hasEarlierMessages && onLoadEarlier && (
            <div className="mb-3 flex justify-center">
              <button
                type="button"
                data-testid="chat-load-earlier"
                disabled={Boolean(loadingEarlier)}
                onClick={handleLoadEarlierClick}
                className="min-h-[44px] sm:min-h-[32px] px-3.5 py-1 rounded-full text-[11.5px] font-mono border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loadingEarlier ? 'Loading earlier messages…' : 'Load earlier messages'}
              </button>
            </div>
          )}

          {compaction && compactionIndex === -1 && virtualSlice.start === 0 && (
            <div
              data-testid="chat-compaction-divider"
              title={compaction.summaryText}
              className="my-3 flex items-center gap-3 text-[11px] font-mono text-[var(--cc-subtle)]"
            >
              <span className="h-px flex-1 bg-[var(--cc-border)]" />
              <span>Earlier {compaction.messageCount} messages summarized</span>
              <span className="h-px flex-1 bg-[var(--cc-border)]" />
            </div>
          )}

          {useVirtual && virtualSlice.topPad > 0 && (
            <div aria-hidden="true" style={{ height: virtualSlice.topPad }} />
          )}

          {renderedEntries.map((entry, idx) => {
            const { message, branchInfo } = entry;
            const globalIdx = virtualSlice.start + idx;
            const showCompactionAfter = idx === compactionIndex && compaction;

            const inner =
              message.role === 'user' ? (
                <UserMessage
                  id={message.id}
                  content={message.content}
                  timestamp={message.timestamp}
                  attachments={message.attachments}
                  selectionRef={message.selectionRef}
                  selectionRefs={
                    Array.isArray(message.parts)
                      ? message.parts
                          .filter((p) => p?.type === 'selection_ref' && p.data)
                          .map((p) => p.data as Record<string, unknown>)
                      : undefined
                  }
                  canEdit={message.id === lastUserMessageId && Boolean(onEditResend)}
                  onEditResend={
                    onEditResend ? (nextText) => onEditResend(message.id, nextText) : undefined
                  }
                />
              ) : message.role === 'system' ||
                message.structuredParts?.modeAnnouncement?.type === 'mode_announcement' ? (
                <ModeAnnouncementCard
                  mode={
                    (message.structuredParts?.modeAnnouncement?.mode ||
                      message.structuredParts?.mode ||
                      'create') as ComposerMode
                  }
                  timestamp={message.timestamp}
                  announcement={message.structuredParts?.modeAnnouncement}
                />
              ) : (
                <AssistantMessage
                  message={message}
                  onOpenDiff={onOpenDiff}
                  onPermissionRespond={onPermissionRespond}
                  onRetry={onRetry}
                  onTodoToggle={onTodoToggle}
                  onFeedback={onFeedback}
                  onActionCompleted={onActionCompleted}
                  onRequestPrompt={onRequestPrompt}
                  onApprovalDecide={onApprovalDecide}
                  branchInfo={branchInfo}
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
                  isLatestMessage={globalIdx === visibleMessages.length - 1}
                  generativeActionHandlers={generativeActionHandlers}
                  activeSelections={activeSelections}
                  onChangeArtifactSelection={onChangeArtifactSelection}
                />
              );

            return (
              <React.Fragment key={message.id}>
                <div ref={useVirtual ? measureRef(message.id) : undefined}>{inner}</div>
                {showCompactionAfter && (
                  <div
                    data-testid="chat-compaction-divider"
                    title={compaction.summaryText}
                    className="my-3 flex items-center gap-3 text-[11px] font-mono text-[var(--cc-subtle)]"
                  >
                    <span className="h-px flex-1 bg-[var(--cc-border)]" />
                    <span>Earlier {compaction.messageCount} messages summarized</span>
                    <span className="h-px flex-1 bg-[var(--cc-border)]" />
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {useVirtual && virtualSlice.bottomPad > 0 && (
            <div aria-hidden="true" style={{ height: virtualSlice.bottomPad }} />
          )}

          <div ref={bottomRef} className="h-6" />
        </div>
      </div>

      {/* "Jump to latest" floating pill */}
      {showScrollBottom && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 animate-fadeIn">
          <button
            type="button"
            data-testid="chat-jump-to-latest"
            onClick={() => scrollToBottom(true)}
            className="min-h-[44px] sm:min-h-[32px] flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium shadow-md transition-transform hover:scale-105 cursor-pointer"
            style={{
              backgroundColor: 'var(--cc-card)',
              border: '1px solid var(--cc-border-strong)',
              color: 'var(--cc-text)',
            }}
          >
            <ArrowDown size={13} style={{ color: 'var(--cc-accent)' }} aria-hidden="true" />
            <span>Jump to latest</span>
          </button>
        </div>
      )}
    </div>
  );
};
