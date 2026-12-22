import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { QACheckItem, QAReportArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const QAReportArtifactView: React.FC<{
  artifact: QAReportArtifact;
  createController?: CreateWorkspaceController;
}> = ({ artifact, createController }) => {
  const preflight = createController?.preflightResult;
  const checks: QACheckItem[] = Array.isArray(preflight?.checks) && preflight.checks.length > 0
    ? preflight.checks.map((c: any, idx: number) => ({
        id: String(c.id || idx),
        label: String(c.label || c.name || 'Check'),
        passed: Boolean(c.passed ?? c.ok),
        detail: String(c.detail || c.message || ''),
      }))
    : artifact.data.checks;

  const status = preflight ? (preflight.ready ? 'pass' : 'warn') : artifact.data.overallStatus;

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<ShieldCheck size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={status.toUpperCase()}
      badgeTone={status === 'pass' ? 'success' : status === 'fail' ? 'danger' : 'warn'}
      compactSummary={
        <span className="truncate block">
          {checks.filter((c) => c.passed).length}/{checks.length} QA checks passed
        </span>
      }
    >
      {() => (
        <div className="space-y-2.5 text-[12px]">
          <div className="space-y-1.5">
            {checks.map((c) => (
              <div
                key={c.id}
                className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  {c.passed ? (
                    <CheckCircle2 size={13} className="text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle size={13} className="text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--cc-text)]">{c.label}</div>
                    <div className="text-[11px] text-[var(--cc-muted)]">{c.detail}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {artifact.data.limitations.length > 0 && (
            <div className="p-2.5 rounded-md border border-amber-500/35 bg-amber-500/10 text-[11px] text-amber-300 space-y-0.5">
              <div className="font-semibold">Honest Environment Limitations</div>
              {artifact.data.limitations.map((lim, i) => (
                <div key={i}>• {lim}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
