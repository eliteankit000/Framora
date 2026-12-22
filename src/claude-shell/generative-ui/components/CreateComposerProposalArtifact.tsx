import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateComposerProposalPayload } from '../schema';

export const CreateComposerProposalArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateComposerProposalPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [doneIds, setDoneIds] = useState<Record<string, boolean>>({});
  const [confirmedRightsMap, setConfirmedRightsMap] = useState<Record<string, boolean>>({});

  const runProposal = async (proposalId: string, actionId: any, params?: any) => {
    if (!actionId) return;
    setBusyId(proposalId);
    try {
      await onAction(actionId, params);
      setDoneIds((prev) => ({ ...prev, [proposalId]: true }));
    } finally {
      setBusyId(null);
    }
  };

  const confirmRights = async (assetId: string, nextVal: boolean) => {
    setConfirmedRightsMap((prev) => ({ ...prev, [assetId]: nextVal }));
    if (nextVal) {
      setBusyId(`rights-${assetId}`);
      try {
        await onAction('create_confirm_asset_rights', {
          projectId: payload.projectId ?? null,
          assetId,
          rightsConfirmed: true,
        });
      } finally {
        setBusyId(null);
      }
    }
  };

  const unconfirmedList = payload.unconfirmedRightsAssets ?? [];

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Sparkles size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      headerBadges={
        <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
          CREATE ACTION PLAN
        </span>
      }
      summaryLine={payload.summary}
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {unconfirmedList.length > 0 && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
              <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                <AlertTriangle size={13} className="text-amber-400 shrink-0" />
                <span>Explicit rights confirmation required before using uploaded assets</span>
              </div>
              <div className="space-y-1.5">
                {unconfirmedList.map((asset) => {
                  const checked = Boolean(confirmedRightsMap[asset.assetId]);
                  const isBusy = busyId === `rights-${asset.assetId}`;
                  return (
                    <label
                      key={asset.assetId}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1.5 cursor-pointer select-none"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isBusy}
                          onChange={(e) => confirmRights(asset.assetId, e.target.checked)}
                          className="accent-[var(--cc-accent)]"
                        />
                        <ShieldCheck size={12} className="text-emerald-400 shrink-0" />
                        <span className="truncate text-[var(--cc-text)]">{asset.name}</span>
                        <span className="font-mono text-[10px] text-[var(--cc-muted)]">{asset.kind}</span>
                      </span>
                      <span className="text-[10.5px] font-mono text-[var(--cc-muted)] shrink-0">
                        {isBusy ? 'Saving...' : checked ? 'Confirmed' : 'Unconfirmed'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {payload.clarifyingQuestions && payload.clarifyingQuestions.length > 0 && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                <HelpCircle size={13} style={{ color: 'var(--cc-accent)' }} />
                <span>Quick Clarification</span>
              </div>
              {payload.clarifyingQuestions.map((q, idx) => (
                <div key={idx} className="text-[11.5px] text-[var(--cc-muted)] leading-snug">
                  {q}
                </div>
              ))}
            </div>
          )}

          {payload.proposals.length > 0 && (
            <div className="space-y-2">
              {payload.proposals.map((prop) => {
                const isDone = prop.status === 'executed' || Boolean(doneIds[prop.id]);
                const isBusy = busyId === prop.id;
                return (
                  <div
                    key={prop.id}
                    data-testid={`create-proposal-${prop.intent}`}
                    className="rounded-md border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                          <Play size={12} style={{ color: 'var(--cc-accent)' }} />
                          <span className="truncate">{prop.title}</span>
                          {prop.estimatedCreditCost > 0 && (
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)]">
                              {prop.estimatedCreditCost} credits
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--cc-muted)] leading-snug mt-0.5">
                          {prop.description}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy || !prop.actionId}
                        onClick={() => runProposal(prop.id, prop.actionId, prop.actionParams)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border transition-colors shrink-0 disabled:opacity-45 cursor-pointer ${
                          isDone
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                            : 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25'
                        }`}
                      >
                        {isBusy ? (
                          <>
                            <Loader2 size={12} className="animate-spin" />
                            <span>Running...</span>
                          </>
                        ) : isDone ? (
                          <>
                            <CheckCircle2 size={12} />
                            <span>Done</span>
                          </>
                        ) : (
                          <>
                            <Check size={12} />
                            <span>{prop.requiresConfirmation ? 'Approve & Run' : 'Run in Chat'}</span>
                          </>
                        )}
                      </button>
                    </div>

                    {(prop.willChange.length > 0 || prop.willRemainUnchanged.length > 0) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5 border-t border-[var(--cc-border)]/70 text-[10.5px]">
                        <div>
                          <span className="font-mono uppercase text-[var(--cc-muted)]">Will change: </span>
                          <span className="text-[var(--cc-text)]">{prop.willChange.join(' · ')}</span>
                        </div>
                        <div>
                          <span className="font-mono uppercase text-[var(--cc-muted)]">Unchanged: </span>
                          <span className="text-[var(--cc-muted)]">{prop.willRemainUnchanged.join(' · ')}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {payload.suggestedFollowups && payload.suggestedFollowups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--cc-border)]">
              <Sparkles size={11} style={{ color: 'var(--cc-accent)' }} />
              {payload.suggestedFollowups.map((label, idx) => (
                <button
                  key={`${label}-${idx}`}
                  type="button"
                  onClick={() => onAction('create_followup_prompt', { prompt: label })}
                  className="px-2 py-1 min-h-[44px] sm:min-h-0 rounded-full text-[11px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/70 transition-colors cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
