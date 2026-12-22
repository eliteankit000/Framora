import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  FileText,
  Film,
  Layers,
  Lock,
  Mic,
  Play,
  Sparkles,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateProgressTrackerPayload } from '../schema';

export const CreateProgressTrackerArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateProgressTrackerPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [busyId, setBusyId] = useState<string | null>(null);

  const runAction = async (key: string, actionId: any, params?: any) => {
    setBusyId(key);
    try {
      await onAction(actionId, params);
    } finally {
      setBusyId(null);
    }
  };

  const pct = Math.max(0, Math.min(100, Math.round(payload.overallPct)));

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Layers size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={`${payload.currentStage} · ${payload.aspectRatio} · ${pct}% complete`}
      headerBadges={
        <div className="flex items-center gap-1.5">
          <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
            CREATE PIPELINE
          </span>
          {payload.productionPlan?.approved && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm font-mono text-[10px] border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <CheckCircle2 size={10} />
              <span>Plan Approved</span>
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full font-mono text-[10.5px] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-text)]">
            {pct}%
          </span>
        </div>
      }
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="w-full h-1.5 rounded-full bg-[var(--cc-sidebar)] border border-[var(--cc-border)] overflow-hidden">
            <div
              className="h-full transition-all duration-300"
              style={{ width: `${pct}%`, backgroundColor: 'var(--cc-accent)' }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2">
              <div className="flex items-center gap-1 text-[10.5px] font-mono text-[var(--cc-muted)]">
                <Sparkles size={11} style={{ color: 'var(--cc-accent)' }} />
                <span>BRAND & RESEARCH</span>
              </div>
              <div className="mt-1 font-medium text-[var(--cc-text)] truncate">
                {payload.activeBrand?.name || 'No brand profile'}
              </div>
              <div className="text-[11px] text-[var(--cc-muted)]">
                {payload.ideasCount} ideas · {payload.campaignsCount} briefs
              </div>
            </div>

            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2">
              <div className="flex items-center gap-1 text-[10.5px] font-mono text-[var(--cc-muted)]">
                <FileText size={11} style={{ color: 'var(--cc-accent)' }} />
                <span>SCRIPT</span>
              </div>
              <div className="mt-1 font-medium text-[var(--cc-text)] truncate">
                {payload.activeScript ? payload.activeScript.title : 'Not drafted'}
              </div>
              <div className="text-[11px] text-[var(--cc-muted)]">
                {payload.activeScript
                  ? `${payload.activeScript.actualWords}w · ${payload.activeScript.approved ? 'Approved' : 'Draft'}`
                  : 'Awaiting prompt or draft'}
              </div>
            </div>

            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2">
              <div className="flex items-center gap-1 text-[10.5px] font-mono text-[var(--cc-muted)]">
                <Mic size={11} style={{ color: 'var(--cc-accent)' }} />
                <span>VOICE & STORYBOARD</span>
              </div>
              <div className="mt-1 font-medium text-[var(--cc-text)] truncate">
                {payload.activeStoryboard
                  ? `${payload.activeStoryboard.scenesCount} scenes (${payload.activeStoryboard.status})`
                  : 'No storyboard'}
              </div>
              <div className="text-[11px] text-[var(--cc-muted)]">
                Voice: {payload.activeVoiceover?.status || 'none'}
              </div>
            </div>

            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2">
              <div className="flex items-center gap-1 text-[10.5px] font-mono text-[var(--cc-muted)]">
                <Film size={11} style={{ color: 'var(--cc-accent)' }} />
                <span>RENDER & EXPORTS</span>
              </div>
              <div className="mt-1 font-medium text-[var(--cc-text)] truncate">
                {payload.latestRender
                  ? `${payload.latestRender.status} (${payload.latestRender.progress}%)`
                  : 'No render queued'}
              </div>
              <div className="text-[11px] text-[var(--cc-muted)]">
                {payload.exportsCount} platform export(s)
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            {payload.steps.map((step) => {
              const Icon =
                step.status === 'completed'
                  ? CheckCircle2
                  : step.status === 'active'
                    ? Clock
                    : step.status === 'blocked'
                      ? Lock
                      : Circle;
              const iconClass =
                step.status === 'completed'
                  ? 'text-emerald-400'
                  : step.status === 'active'
                    ? 'text-[var(--cc-accent)]'
                    : step.status === 'blocked'
                      ? 'text-amber-400'
                      : 'text-[var(--cc-muted)]';

              return (
                <div
                  key={step.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 px-2.5 py-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon size={14} className={`shrink-0 ${iconClass}`} />
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--cc-text)] truncate">{step.label}</div>
                      {step.detail && (
                        <div className="text-[11px] text-[var(--cc-muted)] truncate">{step.detail}</div>
                      )}
                    </div>
                  </div>
                  {step.action && (
                    <button
                      type="button"
                      disabled={step.action.disabled || busyId === step.id}
                      onClick={() => runAction(step.id, step.action!.actionId, step.action!.params)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-medium border transition-colors shrink-0 disabled:opacity-45 cursor-pointer ${
                        step.action.variant === 'primary'
                          ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25'
                          : 'border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60'
                      }`}
                    >
                      <Play size={10} />
                      <span>{busyId === step.id ? 'Running...' : step.action.label}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {payload.quotaAndEstimate && (
            <div
              className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
              aria-label="Workspace quotas and usage estimates"
            >
              <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-[var(--cc-muted)]">
                <span>
                  Credits: <strong className="text-[var(--cc-text)]">{payload.quotaAndEstimate.availableCredits}</strong>
                  {payload.quotaAndEstimate.reservedCredits > 0 ? ` (${payload.quotaAndEstimate.reservedCredits} reserved)` : ''}
                </span>
                <span>
                  AI: {payload.quotaAndEstimate.aiTokensUsedToday.toLocaleString()}/{payload.quotaAndEstimate.aiDailyTokenLimit.toLocaleString()} tok
                </span>
                <span>
                  Voice: {payload.quotaAndEstimate.ttsCharsUsedToday.toLocaleString()}/{payload.quotaAndEstimate.ttsDailyCharLimit.toLocaleString()} ch
                </span>
                <span>
                  Storage: {(payload.quotaAndEstimate.storageBytesUsed / (1024 * 1024)).toFixed(1)}/{Math.round(payload.quotaAndEstimate.storageQuotaBytes / (1024 * 1024))} MB
                </span>
              </div>
              <span className="text-[10px] text-[var(--cc-muted)]">{payload.quotaAndEstimate.note}</span>
            </div>
          )}

          {payload.actions && payload.actions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--cc-border)]">
              {payload.actions.map((act, idx) => (
                <button
                  key={`${act.actionId}-${idx}`}
                  type="button"
                  disabled={act.disabled || busyId === `act-${idx}`}
                  onClick={() => runAction(`act-${idx}`, act.actionId, act.params)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-medium border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] transition-colors disabled:opacity-45 cursor-pointer"
                >
                  <Layers size={11} style={{ color: 'var(--cc-accent)' }} />
                  <span>{busyId === `act-${idx}` ? 'Working...' : act.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
