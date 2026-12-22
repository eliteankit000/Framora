import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  GitCompare,
  History,
  Link2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Undo2,
  Redo2,
  Unlock,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateScriptStudioPayload } from '../schema';

interface EditableSeg {
  id: string;
  order: number;
  type: string;
  text: string;
  deliverySuggestion: string;
  writingDirection: string;
  sourceRefs: string[];
  qaStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED';
  locked: boolean;
}

const QA_BADGE_TONE: Record<string, string> = {
  PASS: 'border-emerald-500/40 text-emerald-400',
  WARNING: 'border-amber-500/40 text-amber-400',
  NEEDS_REVISION: 'border-amber-500/50 text-amber-300',
  BLOCKED: 'border-rose-500/60 text-rose-400',
};

export const CreateScriptStudioArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateScriptStudioPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const rev = payload.activeRevision ?? null;
  const initialSegs: EditableSeg[] = useMemo(
    () =>
      (rev?.segments || []).map((s, idx) => ({
        id: s.id,
        order: s.order || idx + 1,
        type: s.type,
        text: s.text,
        deliverySuggestion: s.deliverySuggestion,
        writingDirection: s.writingDirection,
        sourceRefs: s.sourceRefs || [],
        qaStatus: s.qaStatus,
        locked: Boolean(s.locked),
      })),
    [rev],
  );

  const [draftSegs, setDraftSegs] = useState<EditableSeg[]>(initialSegs);
  const [undoStack, setUndoStack] = useState<EditableSeg[][]>([]);
  const [redoStack, setRedoStack] = useState<EditableSeg[][]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [composerInstr, setComposerInstr] = useState('');
  const [showQaPanel, setShowQaPanel] = useState(
    rev?.qaStatus === 'BLOCKED' || rev?.qaStatus === 'NEEDS_REVISION',
  );
  const [showDiffPanel, setShowDiffPanel] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    setDraftSegs(initialSegs);
    setUndoStack([]);
    setRedoStack([]);
  }, [rev?.id, rev?.revisionNumber, initialSegs]);

  const mutateDraft = (updater: (prev: EditableSeg[]) => EditableSeg[]) => {
    setDraftSegs((prev) => {
      const next = updater(prev);
      setUndoStack((u) => [...u.slice(-19), prev]);
      setRedoStack([]);
      return next;
    });
  };

  const handleUndo = () => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      setRedoStack((r) => [...r, draftSegs]);
      setDraftSegs(last);
      return u.slice(0, -1);
    });
  };

  const handleRedo = () => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setUndoStack((u) => [...u, draftSegs]);
      setDraftSegs(next);
      return r.slice(0, -1);
    });
  };

  const toggleSelectSeg = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const liveStats = useMemo(() => {
    const joined = draftSegs.map((s) => s.text.trim()).filter(Boolean).join(' ');
    const words = joined ? joined.split(/\s+/).filter(Boolean).length : 0;
    const chars = joined.length;
    const wpm = rev?.expectedWpm || 140;
    const estSec = Math.max(1, Math.round((words / Math.max(60, wpm)) * 60));
    return { words, chars, estSec };
  }, [draftSegs, rev?.expectedWpm]);

  const dirty = JSON.stringify(draftSegs) !== JSON.stringify(initialSegs);
  const runAct = async (key: string, actionId: any, params: any) => {
    setBusyKey(key);
    try {
      await onAction(actionId, params);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<FileText size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      headerBadges={
        <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
          SCRIPT STUDIO & QA
        </span>
      }
      summaryLine={
        payload.script && rev
          ? `v${rev.revisionNumber} · ${liveStats.words}/${rev.targetWordCount}w (~${liveStats.estSec}s est) · ${rev.isApproved ? 'Hash Approved' : rev.qaStatus}`
          : 'Generate structured segments calibrated to target duration and brand rules'
      }
      testId={`generative-artifact-${artifact.id}`}
    >
      {() =>
        !payload.script || !rev ? (
          <div className="space-y-2.5 text-[12px]">
            <div className="text-[var(--cc-muted)]">
              No script draft created for this project yet. Generate structured segments from your selected idea, campaign brief, and writing style.
            </div>
            <button
              type="button"
              disabled={busyKey === 'gen-first'}
              onClick={() =>
                runAct('gen-first', 'create_generate_script', {
                  projectId: payload.projectId ?? null,
                  topic: 'Draft opening visual explainer script',
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] cursor-pointer"
            >
              <Sparkles size={12} />
              <span>{busyKey === 'gen-first' ? 'Generating Script...' : 'Generate Structured Script'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3 text-[12px]">
            {/* Top Status, Undo/Redo, QA & Diff Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
                <span className={`px-2 py-0.5 rounded-full border ${QA_BADGE_TONE[rev.qaStatus] || QA_BADGE_TONE.WARNING}`}>
                  QA: {rev.qaStatus}
                </span>
                <span className="text-[var(--cc-muted)]">
                  {liveStats.words}w · {liveStats.chars} chars · ~{liveStats.estSec}s est ({rev.expectedWpm} WPM)
                </span>
                {payload.measuredAudioSec != null && payload.measuredAudioSec > 0 && (
                  <span className="text-emerald-400">
                    Measured VO: {payload.measuredAudioSec.toFixed(1)}s
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  title="Undo local edit"
                  className="p-1.5 min-h-[36px] sm:min-h-0 rounded-control border border-[var(--cc-border)] text-[var(--cc-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Undo2 size={12} />
                </button>
                <button
                  type="button"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  title="Redo local edit"
                  className="p-1.5 min-h-[36px] sm:min-h-0 rounded-control border border-[var(--cc-border)] text-[var(--cc-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Redo2 size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowQaPanel((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  <ShieldCheck size={11} />
                  <span>6-Dim QA ({rev.qaChecks.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDiffPanel((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  <GitCompare size={11} />
                  <span>History ({payload.revisions.length})</span>
                </button>
              </div>
            </div>

            {payload.storyboardInvalidated && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 flex items-center gap-2 text-[11px] text-amber-300">
                <AlertTriangle size={12} />
                <span>Script changed after prior storyboard/voiceover; regenerate or re-sync dependent voiceover & storyboard when approved.</span>
              </div>
            )}

            {/* 6-Dimension QA Breakdown (Critical issues never hidden) */}
            {showQaPanel && rev.qaChecks.length > 0 && (
              <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-2">
                <div className="text-[11px] font-medium text-[var(--cc-text)]">
                  6-Dimension Script Validation · {rev.calibrationNote}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {rev.qaChecks.map((chk) => (
                    <div key={chk.dimension} className="rounded border border-[var(--cc-border)] bg-[var(--cc-card)] p-2 space-y-1 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono uppercase text-[10px] text-[var(--cc-text)]">{chk.dimension}</span>
                        <span className={`px-1.5 py-0.5 rounded-full font-mono text-[9.5px] border ${QA_BADGE_TONE[chk.status] || ''}`}>
                          {chk.status} ({chk.score})
                        </span>
                      </div>
                      {chk.findings.slice(0, 2).map((f, i) => (
                        <div key={i} className="text-[10.5px] text-[var(--cc-muted)]">{f}</div>
                      ))}
                      {chk.suggestions.slice(0, 1).map((sg, i) => (
                        <div key={i} className="text-[10px] text-[var(--cc-accent)]">Tip: {sg}</div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Revision History + Diff Viewer + Restore */}
            {showDiffPanel && (
              <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-2">
                <div className="text-[11px] font-medium text-[var(--cc-text)] flex items-center gap-1.5">
                  <History size={11} />
                  <span>Script Revisions & Restore</span>
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto claude-scroll">
                  {payload.revisions.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 text-[11px] py-0.5 border-b border-[var(--cc-border)]/40 last:border-b-0">
                      <span className="font-mono text-[var(--cc-text)]">
                        v{r.revisionNumber} · {r.actualWordCount}w · {r.qaStatus}{r.isApproved ? ' ✓' : ''}
                      </span>
                      <span className="text-[var(--cc-muted)] truncate flex-1">{r.editSummary || r.editSource}</span>
                      {r.id !== rev.id && (
                        <button
                          type="button"
                          onClick={() =>
                            runAct(`rst-${r.id}`, 'create_save_script_revision', {
                              scriptId: payload.script!.id,
                              restoreFromRevisionId: r.id,
                              editSource: 'restore',
                              editSummary: `Restored v${r.revisionNumber}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                        >
                          <RotateCcw size={9} />
                          <span>Restore</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {payload.diffEntries.filter((d) => d.kind !== 'unchanged').length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[var(--cc-border)]">
                    <div className="font-mono text-[10px] uppercase text-[var(--cc-muted)]">Latest Paragraph Diff</div>
                    {payload.diffEntries
                      .filter((d) => d.kind !== 'unchanged')
                      .slice(0, 4)
                      .map((d) => (
                        <div key={d.segmentId} className="text-[10.5px] rounded border border-[var(--cc-border)] bg-[var(--cc-card)] p-1.5 space-y-0.5">
                          <div className="font-mono text-[10px] text-[var(--cc-accent)]">
                            {d.type} · {d.kind} ({d.wordDelta >= 0 ? `+${d.wordDelta}` : d.wordDelta}w)
                          </div>
                          {d.before && <div className="text-rose-400/90 line-through truncate">- {d.before}</div>}
                          {d.after && <div className="text-emerald-400/90">+ {d.after}</div>}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* Segment Navigation & Interactive Multi-Select Paragraph Editor */}
            <div className="flex flex-wrap gap-1">
              {draftSegs.map((seg, idx) => (
                <a
                  key={seg.id}
                  href={`#cm-seg-${seg.id}`}
                  className="px-2 py-0.5 rounded-full font-mono text-[10px] border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                >
                  {idx + 1}. {seg.type.replace(/_/g, ' ')} {seg.locked ? '🔒' : ''}
                </a>
              ))}
            </div>

            <div className="space-y-2 max-h-96 overflow-y-auto claude-scroll pr-1">
              {draftSegs.map((seg, idx) => {
                const isSel = selectedIds.includes(seg.id);
                return (
                  <div
                    id={`cm-seg-${seg.id}`}
                    key={seg.id}
                    className={`rounded-md border p-2.5 space-y-1.5 ${
                      isSel
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/5'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isSel}
                          onChange={() => toggleSelectSeg(seg.id)}
                          aria-label={`Select section ${idx + 1}`}
                          className="cursor-pointer accent-[var(--cc-accent)]"
                        />
                        <span className="px-2 py-0.5 rounded-full font-mono text-[10px] uppercase border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
                          {idx + 1}. {seg.type.replace(/_/g, ' ')}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                          {seg.text.trim() ? seg.text.trim().split(/\s+/).length : 0}w · delivery: {seg.deliverySuggestion}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {seg.sourceRefs.length > 0 && (
                          <span
                            title={seg.sourceRefs.join(', ')}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[9.5px] border border-sky-500/30 text-sky-400"
                          >
                            <Link2 size={9} />
                            <span>{seg.sourceRefs.length} source</span>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            mutateDraft((prev) =>
                              prev.map((item) =>
                                item.id === seg.id ? { ...item, locked: !item.locked } : item,
                              ),
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border cursor-pointer ${
                            seg.locked
                              ? 'border-amber-500/50 text-amber-400'
                              : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                          }`}
                        >
                          {seg.locked ? <Lock size={10} /> : <Unlock size={10} />}
                          <span>{seg.locked ? 'Locked' : 'Lock'}</span>
                        </button>
                      </div>
                    </div>

                    <textarea
                      aria-label={`Script segment ${idx + 1}`}
                      value={seg.text}
                      readOnly={seg.locked}
                      rows={Math.max(2, Math.min(5, Math.ceil(seg.text.length / 82)))}
                      onChange={(e) => {
                        const val = e.target.value;
                        mutateDraft((prev) =>
                          prev.map((item) => (item.id === seg.id ? { ...item, text: val } : item)),
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] leading-relaxed text-[var(--cc-text)] outline-none focus:border-[var(--cc-accent)] disabled:opacity-75"
                    />
                  </div>
                );
              })}
            </div>

            {/* Composer Targeted AI Script Rewrite & Actions */}
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Make hook sharper as a question',
                  'Shorten selected section cleanly',
                  'Preserve facts & improve pacing',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setComposerInstr(preset)}
                    className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={composerInstr}
                  onChange={(e) => setComposerInstr(e.target.value)}
                  placeholder={
                    selectedIds.length > 0
                      ? `Rewrite ${selectedIds.length} selected section(s) while preserving locked segments...`
                      : 'Ask AI Composer to rewrite hook, paragraph 2, tone, or length...'
                  }
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11.5px] text-[var(--cc-text)] outline-none"
                />
                <button
                  type="button"
                  disabled={!composerInstr.trim() || busyKey === 'ai-edit'}
                  onClick={() =>
                    runAct('ai-edit', 'create_composer_script_edit', {
                      scriptId: payload.script!.id,
                      instruction: composerInstr.trim(),
                      selectedSegmentIds: selectedIds.length > 0 ? selectedIds : undefined,
                      apply: true,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[11px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                >
                  <Sparkles size={11} />
                  <span>{busyKey === 'ai-edit' ? 'Rewriting...' : 'AI Rewrite'}</span>
                </button>
              </div>
            </div>

            {/* Bottom Commit / Hash-Locked Approval Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!dirty || busyKey === 'save-rev'}
                  onClick={() =>
                    runAct('save-rev', 'create_save_script_revision', {
                      scriptId: payload.script!.id,
                      segments: draftSegs,
                      lockedSegmentIds: draftSegs.filter((s) => s.locked).map((s) => s.id),
                      editSource: 'manual_edit',
                      editSummary: 'Updated script segments and locks inline',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                >
                  <FileText size={11} />
                  <span>{busyKey === 'save-rev' ? 'Saving...' : 'Save Revision'}</span>
                </button>

                <button
                  type="button"
                  disabled={rev.isApproved || rev.qaStatus === 'BLOCKED' || busyKey === 'app-scr'}
                  onClick={() =>
                    runAct('app-scr', 'create_approve_script', {
                      projectId: payload.projectId ?? null,
                      scriptId: payload.script!.id,
                      revisionId: rev.id,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium text-white disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: rev.isApproved ? '#10B981' : 'var(--cc-accent)' }}
                >
                  {rev.isApproved ? <CheckCircle2 size={12} /> : <Check size={12} />}
                  <span>
                    {rev.isApproved
                      ? `Approved (${rev.contentHash.slice(0, 8)})`
                      : rev.qaStatus === 'BLOCKED'
                        ? 'Resolve QA Blockers First'
                        : 'Approve Script Hash'}
                  </span>
                </button>
              </div>

              {rev.isApproved && (
                <button
                  type="button"
                  onClick={() =>
                    runAct('to-vo', 'create_generate_voiceover', {
                      projectId: payload.projectId ?? null,
                      scriptId: payload.script!.id,
                      scriptRevisionId: rev.id,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                >
                  <Sparkles size={11} />
                  <span>Synthesize Voiceover</span>
                </button>
              )}
            </div>
          </div>
        )
      }
    </GenerativeArtifactFrame>
  );
};
