import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, FileText, Image as ImageIcon, Pencil, X } from 'lucide-react';
import { Attachment } from '../types';

interface UserMessageProps {
  id?: string;
  content: string;
  timestamp: string;
  attachments?: Attachment[];
  selectionRef?: Record<string, unknown> | null;
  selectionRefs?: Array<Record<string, unknown>>;
  canEdit?: boolean;
  onEditResend?: (newText: string) => void;
  branchInfo?: { index: number; total: number; onPrev: () => void; onNext: () => void } | null;
}

function formatSelectionRefLabel(ref: Record<string, unknown>): string | null {
  if (typeof ref.label === 'string' && ref.label) return ref.label;
  if (typeof ref.sourceLabel === 'string' && ref.sourceLabel) return ref.sourceLabel;
  if (Array.isArray(ref.clipIds) && ref.clipIds.length > 0) return `${ref.clipIds.length} clip(s)`;
  if (Array.isArray(ref.sceneIds) && ref.sceneIds.length > 0) return `${ref.sceneIds.length} scene(s)`;
  if (Array.isArray(ref.itemIds) && ref.itemIds.length > 0) return `${ref.itemIds.length} selected`;
  return null;
}

const UserMessageInner: React.FC<UserMessageProps> = ({
  id,
  content,
  timestamp,
  attachments = [],
  selectionRef,
  selectionRefs,
  canEdit = false,
  onEditResend,
  branchInfo,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [copied, setCopied] = useState(false);

  const refLabels: string[] = [];
  if (Array.isArray(selectionRefs) && selectionRefs.length > 0) {
    for (const r of selectionRefs) {
      const l = formatSelectionRefLabel(r);
      if (l) refLabels.push(l);
    }
  } else if (selectionRef) {
    const l = formatSelectionRefLabel(selectionRef);
    if (l) refLabels.push(l);
  }

  const submitEdit = () => {
    const trimmed = draft.trim();
    if (!trimmed || !onEditResend) return;
    setEditing(false);
    onEditResend(trimmed);
  };

  return (
    <div
      data-testid="chat-user-message"
      data-message-id={id}
      className="group flex flex-col items-end my-4 select-text"
    >
      {/* Attached file chips + read-only selection references above text */}
      {(attachments.length > 0 || refLabels.length > 0) && (
        <div className="flex flex-wrap justify-end gap-1.5 mb-2 max-w-[80%]">
          {refLabels.map((lbl, idx) => (
            <span
              key={`${lbl}-${idx}`}
              data-testid="user-msg-selection-ref"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-mono border border-[var(--cc-accent)]/45 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]"
            >
              Ref: {lbl}
            </span>
          ))}
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[11.5px] font-mono border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]"
            >
              {att.type === 'image' ? (
                <ImageIcon size={12} className="text-[var(--cc-accent)]" aria-hidden="true" />
              ) : (
                <FileText size={12} className="text-[var(--cc-accent)]" aria-hidden="true" />
              )}
              <span className="text-[var(--cc-text)] truncate max-w-[160px]">{att.name}</span>
              {att.size && <span className="opacity-60 text-[10px]">({att.size})</span>}
            </div>
          ))}
        </div>
      )}

      {/* Bubble or inline branch edit form */}
      {editing ? (
        <div className="w-full max-w-[80%] rounded-lg border border-[var(--cc-accent)]/60 bg-[var(--cc-card)] p-2.5 space-y-2">
          <textarea
            aria-label="Edit message and resend as a new branch"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitEdit();
              } else if (e.key === 'Escape') {
                setDraft(content);
                setEditing(false);
              }
            }}
            rows={3}
            className="w-full bg-[var(--cc-page)] border border-[var(--cc-border)] rounded-[var(--radius-xs,6px)] p-2 text-[14px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)] resize-y"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDraft(content);
                setEditing(false);
              }}
              className="min-h-[36px] sm:min-h-[28px] px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] inline-flex items-center gap-1 cursor-pointer"
            >
              <X size={11} aria-hidden="true" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={submitEdit}
              className="min-h-[36px] sm:min-h-[28px] px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-accent)] bg-[var(--cc-accent)] text-[#111111] font-medium text-[11.5px] disabled:opacity-45 cursor-pointer"
            >
              Send branch
            </button>
          </div>
        </div>
      ) : (
        <div
          className="max-w-[80%] px-4 py-3 rounded-lg shadow-xs text-[14px] leading-[1.6] whitespace-pre-wrap break-words border border-[var(--cc-border)]"
          style={{
            backgroundColor: 'var(--cc-card)',
            color: 'var(--cc-text)',
          }}
        >
          {content}
        </div>
      )}

      {/* Minimal actions & timestamp */}
      <div className="flex items-center gap-1 mt-1 px-1 text-[11px] text-[var(--cc-muted)]">
        {branchInfo && branchInfo.total > 1 && (
          <div className="inline-flex items-center gap-0.5 mr-1 px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px]">
            <button
              type="button"
              aria-label="Previous user prompt branch"
              disabled={branchInfo.index <= 0}
              onClick={branchInfo.onPrev}
              className="p-0.5 hover:text-[var(--cc-text)] disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft size={10} aria-hidden="true" />
            </button>
            <span>
              {branchInfo.index + 1}/{branchInfo.total}
            </span>
            <button
              type="button"
              aria-label="Next user prompt branch"
              disabled={branchInfo.index >= branchInfo.total - 1}
              onClick={branchInfo.onNext}
              className="p-0.5 hover:text-[var(--cc-text)] disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight size={10} aria-hidden="true" />
            </button>
          </div>
        )}
        <button
          type="button"
          aria-label="Copy prompt"
          title="Copy prompt"
          onClick={() => {
            try {
              void navigator.clipboard?.writeText(content);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            } catch {}
          }}
          className="opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 p-1 rounded-[var(--radius-xs,6px)] hover:bg-[var(--cc-card)] hover:text-[var(--cc-text)] cursor-pointer"
        >
          {copied ? <Check size={11.5} className="text-emerald-400" aria-hidden="true" /> : <Copy size={11.5} aria-hidden="true" />}
        </button>
        {canEdit && onEditResend && !editing && (
          <button
            type="button"
            data-testid="chat-edit-resend-btn"
            aria-label="Edit and resend message"
            title="Edit and resend (creates a new branch)"
            onClick={() => {
              setDraft(content);
              setEditing(true);
            }}
            className="opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 p-1 rounded-[var(--radius-xs,6px)] hover:bg-[var(--cc-card)] hover:text-[var(--cc-text)] cursor-pointer"
          >
            <Pencil size={11.5} aria-hidden="true" />
          </button>
        )}
        <span>{timestamp}</span>
      </div>
    </div>
  );
};

export const UserMessage = React.memo(UserMessageInner);
UserMessage.displayName = 'UserMessage';
