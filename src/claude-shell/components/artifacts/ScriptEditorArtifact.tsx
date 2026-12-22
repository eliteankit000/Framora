import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, FileText, History, Loader2, Sparkles } from 'lucide-react';
import { parseJsonSafe } from '../../../lib/api';
import type { ScriptEditorArtifact, ScriptSegmentItem } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export interface ScriptEditorArtifactProps {
  artifact: ScriptEditorArtifact;
  createController?: CreateWorkspaceController;
  onRequestPrompt?: (prompt: string) => void;
  defaultExpanded?: boolean;
}

export const ScriptEditorArtifactView: React.FC<ScriptEditorArtifactProps> = ({
  artifact,
  createController,
  onRequestPrompt,
  defaultExpanded = false,
}) => {
  const activeScript = createController?.activeScript;
  const activeRev = createController?.activeScriptRev;

  const liveSegments = activeRev
    ? parseJsonSafe<any[]>(activeRev.segments_json, []).map((s, idx) => ({
        id: String(s.id || `seg-${idx + 1}`),
        type: String(s.type || 'body'),
        text: String(s.text || ''),
        speaker: s.speaker ? String(s.speaker) : undefined,
        durationSec: typeof s.durationSec === 'number' ? s.durationSec : undefined,
      }))
    : artifact.data.segments;

  const [draftSegments, setDraftSegments] = useState<ScriptSegmentItem[]>(liveSegments);
  const [rewriteInput, setRewriteInput] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);

  const scriptTitle = activeScript?.title || artifact.data.title;
  const revNumber = Number(activeRev?.revision_number ?? artifact.data.revisionNumber ?? 1);
  const qaStatus = String(activeRev?.qa_status ?? artifact.data.qaStatus ?? 'NEEDS_REVISION');
  const isApproved = Boolean(activeRev?.is_approved ?? artifact.data.isApproved);
  const targetCount = Number(activeRev?.target_word_count ?? artifact.data.targetCount ?? 150);

  useEffect(() => {
    setDraftSegments(liveSegments);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRev?.id, activeRev?.revision_number, artifact.id]);

  const liveWordCount = draftSegments
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;

  const dirty = JSON.stringify(draftSegments) !== JSON.stringify(liveSegments);
  const busy = createController?.busyAction;
  const revisions = createController?.scriptsData?.revisions || [];
  const diffPreview = createController?.scriptDiffPreview;

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      defaultExpanded={defaultExpanded}
      icon={<FileText size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`v${revNumber} · ${liveWordCount}/${targetCount}w · ${isApproved ? 'Script Approved' : qaStatus}`}
      badgeTone={isApproved ? 'success' : qaStatus === 'PASS' ? 'accent' : 'warn'}
      onRefresh={createController ? () => createController.refresh() : undefined}
      refreshing={Boolean(createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {scriptTitle} · {draftSegments.length} sections ({liveWordCount} words)
          {isApproved ? ' · Approved independently of production plan' : ''}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
            <div className="text-[11px] text-[var(--cc-muted)]">
              Approving this script locks script revision <span className="font-mono">v{revNumber}</span> only; production plan approval remains separate.
            </div>
            <div className="flex items-center gap-1.5">
              {revisions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setHistoryOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  <History size={11} />
                  <span>Revisions ({revisions.length})</span>
                </button>
              )}
              {createController && (
                <button
                  type="button"
                  data-testid="artifact-save-script-btn"
                  disabled={!dirty || !activeScript || busy === 'save-script-segs'}
                  onClick={() => void createController.saveScriptSegments(draftSegments)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/15 text-[11px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                >
                  {busy === 'save-script-segs' && <Loader2 size={11} className="animate-spin" />}
                  <span>Save Draft Revision</span>
                </button>
              )}
              {createController && (
                <button
                  type="button"
                  data-testid="artifact-approve-script-btn"
                  disabled={!activeScript || !activeRev || isApproved || busy === 'approve-script'}
                  onClick={() => void createController.approveActiveScript()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] font-medium text-white disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: isApproved ? '#10B981' : 'var(--cc-accent)' }}
                >
                  {isApproved ? <CheckCircle2 size={11} /> : <Check size={11} />}
                  <span>{isApproved ? 'Script Approved' : 'Approve Script'}</span>
                </button>
              )}
            </div>
          </div>

          {historyOpen && revisions.length > 0 && (
            <div className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-1">
              <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                Script Revision History
              </div>
              {revisions.slice(0, 6).map((rev: any) => (
                <div
                  key={rev.id}
                  className="flex items-center justify-between text-[11px] py-0.5 text-[var(--cc-text)]"
                >
                  <span className="font-mono">
                    v{rev.revision_number} · {rev.actual_word_count}w · {rev.qa_status}
                  </span>
                  <span className="text-[10.5px] text-[var(--cc-muted)] truncate max-w-[240px]">
                    {rev.edit_summary || rev.edit_source}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Section-level Rich Editor */}
          <div className="space-y-2.5">
            {draftSegments.map((seg, idx) => (
              <div
                key={seg.id}
                className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-full font-mono text-[10px] uppercase border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
                    {idx + 1}. {seg.type.replace(/_/g, ' ')}
                  </span>
                  {onRequestPrompt && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestPrompt(
                          `Rewrite section ${idx + 1} (${seg.type}) of my script to make it punchier.`,
                        )
                      }
                      className="inline-flex items-center gap-1 text-[10.5px] text-[var(--cc-muted)] hover:text-[var(--cc-accent)] cursor-pointer"
                    >
                      <Sparkles size={10.5} />
                      <span>Rewrite in chat</span>
                    </button>
                  )}
                </div>
                <textarea
                  aria-label={`Script section ${idx + 1} (${seg.type})`}
                  data-testid={`artifact-script-segment-${idx}`}
                  value={seg.text}
                  rows={Math.max(2, Math.min(6, Math.ceil(seg.text.length / 80)))}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraftSegments((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, text: val } : item)),
                    );
                  }}
                  className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[12.5px] leading-relaxed text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                />
              </div>
            ))}
          </div>

          {/* Inline Targeted Diff Workflow */}
          {createController && activeScript && (
            <div className="pt-2 border-t border-[var(--cc-border)] space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {['Improve hook', 'Shorten script by 15%', 'Expand key takeaways'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRewriteInput(preset)}
                    className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={rewriteInput}
                  onChange={(e) => setRewriteInput(e.target.value)}
                  placeholder="Targeted script change instruction..."
                  className="flex-1 px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                />
                <button
                  type="button"
                  disabled={!rewriteInput.trim() || busy === 'preview-script-diff'}
                  onClick={() => void createController.previewScriptDiff(rewriteInput.trim())}
                  className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                >
                  Preview Diff
                </button>
              </div>
              {Array.isArray(diffPreview) && diffPreview.length > 0 && (
                <div className="p-2.5 rounded-md border border-[var(--cc-accent)]/40 bg-[var(--cc-accent-subtle)] space-y-2">
                  <pre className="text-[10.5px] font-mono overflow-x-auto max-h-36 text-[var(--cc-text)]">
                    {JSON.stringify(diffPreview, null, 2)}
                  </pre>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void createController.applyScriptDiff(rewriteInput.trim())}
                      className="cc-btn-accent px-3 py-1 rounded-control text-[11px] cursor-pointer"
                    >
                      Apply Diff Revision
                    </button>
                    <button
                      type="button"
                      onClick={() => createController.setScriptDiffPreview(null)}
                      className="px-2.5 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-muted)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
