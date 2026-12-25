import React, { useId } from 'react';
import { AlertTriangle, Check, ShieldAlert, X } from 'lucide-react';
import type { InlineApprovalData } from './types';

export interface InlineApprovalCardProps {
  approval: InlineApprovalData;
  onDecide?: (approvalId: string, optionId: string, boundRevisionId: string, boundHash: string) => void;
}

/**
 * Concise inline approval / permission prompt bound to an exact revision and SHA-256 content hash.
 * Supports keyboard shortcuts 1/2/3, Enter (option 1), and Esc (reject/cancel) when focused inside the card.
 * Never allows AI self-approval; disables cleanly when stale, expired, or resolved.
 */
export const InlineApprovalCard: React.FC<InlineApprovalCardProps> = React.memo(({ approval, onDecide }) => {
  const descId = useId();
  const isPending = approval.status === 'pending';
  const isStaleOrExpired = approval.status === 'stale' || approval.status === 'expired';
  const options =
    approval.options && approval.options.length > 0
      ? approval.options
      : [
          { key: '1' as const, id: 'approve', label: 'Approve', effect: 'Executes this exact bound revision.' },
          { key: '2' as const, id: 'reject', label: 'Reject', effect: 'Cancels without modifying project state.' },
        ];

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isPending || !onDecide) return;
    const match = options.find((opt) => opt.key === e.key);
    if (match) {
      e.preventDefault();
      onDecide(approval.approvalId, match.id, approval.revisionId, approval.contentHash);
      return;
    }
    if (e.key === 'Escape') {
      const rejectOpt = options.find((o) => o.id === 'reject' || o.id === 'cancel') || options[options.length - 1];
      if (rejectOpt) {
        e.preventDefault();
        onDecide(approval.approvalId, rejectOpt.id, approval.revisionId, approval.contentHash);
      }
    }
  };

  return (
    <div
      role="group"
      tabIndex={isPending ? 0 : -1}
      aria-label={`Approval required: ${approval.title}`}
      aria-describedby={descId}
      data-testid="chat-inline-approval"
      onKeyDown={handleKeyDown}
      className={`my-3 rounded-[var(--radius-md,12px)] border p-3.5 text-[12.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
        isStaleOrExpired
          ? 'border-amber-500/45 bg-amber-500/10'
          : approval.status === 'approved'
            ? 'border-emerald-500/35 bg-emerald-500/10'
            : approval.status === 'rejected' || approval.status === 'cancelled'
              ? 'border-[var(--cc-border)] bg-[var(--cc-card)]/60'
              : 'border-[var(--cc-accent)]/55 bg-[var(--cc-card)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isStaleOrExpired ? (
            <AlertTriangle size={14} className="text-amber-400 shrink-0" aria-hidden="true" />
          ) : approval.status === 'approved' ? (
            <Check size={14} className="text-emerald-400 shrink-0" aria-hidden="true" />
          ) : approval.status === 'rejected' || approval.status === 'cancelled' ? (
            <X size={14} className="text-[var(--cc-muted)] shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert size={14} className="text-[var(--cc-accent)] shrink-0" aria-hidden="true" />
          )}
          <span className="font-semibold text-[var(--cc-text)] truncate">{approval.title}</span>
        </div>
        <span className="px-2 py-0.5 rounded-full font-mono text-[10px] uppercase border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] shrink-0">
          {approval.status}
        </span>
      </div>

      <div id={descId} className="mt-2 space-y-1 text-[12px] text-[var(--cc-muted)] leading-relaxed">
        <p className="text-[var(--cc-text)]">{approval.actionSummary}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10.5px]">
          <span>Scope: {approval.scope}</span>
          <span>Rev: {approval.revisionId}</span>
          <span>Hash: {approval.contentHash.slice(0, 12)}</span>
          {approval.costEstimateLabel && <span>Est. cost: {approval.costEstimateLabel}</span>}
        </div>
      </div>

      {isPending && onDecide && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {options.map((opt, idx) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onDecide(approval.approvalId, opt.id, approval.revisionId, approval.contentHash)}
              title={opt.effect}
              className={`min-h-[44px] sm:min-h-[32px] px-3 rounded-[var(--radius-control,10px)] border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                idx === 0
                  ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)] text-[#111111] hover:brightness-110'
                  : 'border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)]'
              }`}
            >
              <kbd className="px-1 py-0.2 rounded bg-black/20 font-mono text-[10px]">{opt.key}</kbd>
              <span>{opt.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

InlineApprovalCard.displayName = 'InlineApprovalCard';
