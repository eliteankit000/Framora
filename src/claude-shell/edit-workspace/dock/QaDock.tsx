import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { editStudioApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface QaDockProps {
  projectId: string;
  editController: EditWorkspaceController;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

function summarizeQaObject(raw: any): { passed: boolean | null; items: string[] } {
  if (!raw || typeof raw !== 'object') return { passed: null, items: [] };
  const passed = typeof raw.passed === 'boolean' ? raw.passed : null;
  const items: string[] = [];

  for (const key of ['issues', 'failures', 'warnings', 'notes', 'suggestions']) {
    if (Array.isArray(raw[key])) {
      for (const entry of raw[key]) {
        items.push(typeof entry === 'string' ? entry : entry?.message || entry?.reason || entry?.check || JSON.stringify(entry));
      }
    }
  }
  if (Array.isArray(raw.checks)) {
    for (const c of raw.checks) {
      if (typeof c === 'string') {
        items.push(c);
      } else if (c && typeof c === 'object') {
        const label = c.name || c.check || c.id || 'check';
        const status = c.passed === true ? 'PASS' : c.passed === false ? 'FAIL' : c.status || 'INFO';
        items.push(`${status}: ${label}${c.detail || c.message ? ` — ${c.detail || c.message}` : ''}`);
      }
    }
  }
  if (items.length === 0) {
    for (const [k, v] of Object.entries(raw)) {
      if (k === 'passed' || k === 'checks' || v == null || typeof v === 'object') continue;
      items.push(`${k}: ${String(v)}`);
    }
  }
  return { passed, items };
}

export const QaDock: React.FC<QaDockProps> = ({
  projectId,
  editController,
  onRecordEvent,
  onToast,
}) => {
  const [accepting, setAccepting] = useState(false);

  const latestJob = editController.latestJob;
  const tech = summarizeQaObject(latestJob?.technicalQa);
  const editorial = summarizeQaObject(latestJob?.editorialQa);
  const missingWarnings = Array.isArray(editController.missingWarnings) ? editController.missingWarnings : [];
  const isVerifiedDraft =
    Boolean(latestJob) &&
    String(latestJob.status || '').toLowerCase() === 'verified_draft' &&
    Boolean(latestJob.qa_passed);

  const handleAccept = async () => {
    if (!latestJob || !isVerifiedDraft) return;
    setAccepting(true);
    try {
      await editStudioApi.acceptVerifiedDraft(projectId, { jobId: String(latestJob.id) });
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'QA', title: `Accepted VERIFIED_DRAFT (${String(latestJob.id).slice(0, 12)})` });
      onToast?.('Verified draft accepted', 'Ready for platform exports.', 'success');
    } catch (err: any) {
      onToast?.('Accept failed', err?.message || 'Unable to accept draft', 'error');
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div data-testid="ew-qa-dock" className="h-full overflow-y-auto claude-scroll p-3 space-y-2.5 text-[11.5px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="ew-qa-gate-badge"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
              isVerifiedDraft
                ? 'bg-[var(--cc-success-bg)] text-[var(--cc-success)] border-[var(--cc-success)]/40'
                : latestJob?.status === 'failed'
                  ? 'bg-[var(--cc-danger-bg)] text-[var(--cc-danger)] border-[var(--cc-danger)]/40'
                  : 'bg-[var(--cc-card)] text-[var(--cc-muted)] border-[var(--cc-border)]'
            }`}
          >
            {isVerifiedDraft ? <CheckCircle2 size={10.5} aria-hidden="true" /> : <ShieldCheck size={10.5} aria-hidden="true" />}
            {isVerifiedDraft
              ? 'VERIFIED_DRAFT'
              : latestJob
                ? `Job: ${latestJob.status}`
                : 'QA Not Run'}
          </span>
          {latestJob && (
            <span className="text-[10.5px] font-mono text-[var(--cc-muted)]">
              Repair attempts: {Number(latestJob.repair_attempts || 0)}
            </span>
          )}
        </div>

        {isVerifiedDraft && (
          <button
            type="button"
            disabled={accepting}
            data-testid="ew-accept-draft-btn"
            onClick={() => void handleAccept()}
            className="inline-flex items-center gap-1 h-6 px-2.5 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[10.5px] font-medium cursor-pointer disabled:opacity-45"
          >
            {accepting && <Loader2 size={10.5} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            Accept Verified Draft
          </button>
        )}
      </div>

      <p className="text-[10.5px] text-[var(--cc-muted)]">
        Strict dual-gate verification: only outputs passing <strong>both</strong> Technical QA (ffprobe, loudness, black/freeze, checksum) and Editorial QA receive <code>VERIFIED_DRAFT</code> status.
      </p>

      {!latestJob ? (
        <div className="p-2.5 rounded-[var(--radius-xs,6px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] space-y-1">
          <div className="text-[11px] font-medium text-[var(--cc-text)]">No render QA report yet</div>
          {missingWarnings.length > 0 ? (
            <div className="text-[10.5px] text-[var(--cc-warn)] space-y-0.5">
              <div className="inline-flex items-center gap-1 font-medium">
                <AlertTriangle size={11} aria-hidden="true" />
                Pre-render storyboard checks:
              </div>
              {missingWarnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          ) : (
            <p className="text-[10.5px] text-[var(--cc-muted)]">
              Technical and editorial QA execute automatically during cloud worker render jobs.
            </p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase">
              <span className="text-[var(--cc-muted)]">Technical QA</span>
              <span className={tech.passed === true ? 'text-[var(--cc-success)]' : tech.passed === false ? 'text-[var(--cc-danger)]' : 'text-[var(--cc-muted)]'}>
                {tech.passed === true ? 'PASS' : tech.passed === false ? 'FAIL' : 'PENDING'}
              </span>
            </div>
            {tech.items.length === 0 ? (
              <div className="text-[10.5px] text-[var(--cc-muted)]">No technical checks recorded.</div>
            ) : (
              <ul className="space-y-0.5 text-[10.5px] text-[var(--cc-text)] max-h-24 overflow-y-auto claude-scroll">
                {tech.items.slice(0, 12).map((line, i) => (
                  <li key={i}>• {line}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase">
              <span className="text-[var(--cc-muted)]">Editorial QA</span>
              <span className={editorial.passed === true ? 'text-[var(--cc-success)]' : editorial.passed === false ? 'text-[var(--cc-danger)]' : 'text-[var(--cc-muted)]'}>
                {editorial.passed === true ? 'PASS' : editorial.passed === false ? 'FAIL' : 'PENDING'}
              </span>
            </div>
            {editorial.items.length === 0 ? (
              <div className="text-[10.5px] text-[var(--cc-muted)]">No editorial checks recorded.</div>
            ) : (
              <ul className="space-y-0.5 text-[10.5px] text-[var(--cc-text)] max-h-24 overflow-y-auto claude-scroll">
                {editorial.items.slice(0, 12).map((line, i) => (
                  <li key={i}>• {line}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
