import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Layers,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { editStudioApi, parseJsonSafe } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { EditWorkspaceSelection, SessionEventItem } from '../types';

export interface StoryboardPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  selection: EditWorkspaceSelection;
  onChangeSelection: (next: EditWorkspaceSelection) => void;
  onOpenEditingPlan: () => void;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

function collectShots(hierarchy: any): Map<string, { title: string; assetId: string; durationSec: number; transition: string; brollOverlayAssetId: string | null }> {
  const map = new Map<string, { title: string; assetId: string; durationSec: number; transition: string; brollOverlayAssetId: string | null }>();
  for (const seq of hierarchy?.sequences || []) {
    for (const sc of seq?.scenes || []) {
      for (const sh of sc?.shots || []) {
        if (!sh?.id) continue;
        map.set(String(sh.id), {
          title: String(sh.title || sh.id),
          assetId: String(sh.assetId || ''),
          durationSec: Number(sh.durationSec || 0),
          transition: String(sh.transition || 'cut'),
          brollOverlayAssetId: sh.brollOverlayAssetId ? String(sh.brollOverlayAssetId) : null,
        });
      }
    }
  }
  return map;
}

export const StoryboardPanel: React.FC<StoryboardPanelProps> = ({
  projectId,
  editController,
  selection,
  onChangeSelection,
  onOpenEditingPlan,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [diffRevId, setDiffRevId] = useState<string | null>(null);

  const hierarchy = editController.storyboardHierarchy;
  const activeRev = editController.activeStoryboardRev;
  const revisions = Array.isArray(editController.sbData?.revisions) ? editController.sbData.revisions : [];
  const latestApproval = editController.sbData?.latestApproval || null;
  const lockedIds = Array.isArray(editController.lockedNodeIds) ? editController.lockedNodeIds : [];
  const missingWarnings = Array.isArray(editController.missingWarnings) ? editController.missingWarnings : [];
  const qaNotes = activeRev ? parseJsonSafe<string[]>(activeRev.qa_notes_json, []) : [];
  const cutDecisions = activeRev ? parseJsonSafe<any[]>(activeRev.cut_decisions_json, []) : [];
  const brollMatches = activeRev ? parseJsonSafe<any[]>(activeRev.broll_matches_json, []) : [];
  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const brollOptions = useMemo(
    () =>
      mediaRows.filter((m: any) =>
        ['b_roll', 'image_graphic', 'raw_footage'].includes(String(m.media_role || '')),
      ),
    [mediaRows],
  );

  const isExactRevApproved =
    Boolean(activeRev && latestApproval) &&
    latestApproval.approval_status === 'approved' &&
    latestApproval.storyboard_revision_id === activeRev.id &&
    latestApproval.storyboard_hash === activeRev.content_hash;

  const diffTarget = diffRevId ? revisions.find((r: any) => r.id === diffRevId) : null;
  const diffSummary = useMemo(() => {
    if (!diffTarget || !hierarchy) return null;
    const oldHier = parseJsonSafe<any>(diffTarget.hierarchy_json, null);
    const oldLocks = parseJsonSafe<string[]>(diffTarget.locked_node_ids_json, []);
    const oldShots = collectShots(oldHier);
    const newShots = collectShots(hierarchy);
    const added: string[] = [];
    const removed: string[] = [];
    const changed: string[] = [];

    for (const [id, cur] of newShots.entries()) {
      const prev = oldShots.get(id);
      if (!prev) {
        added.push(cur.title);
      } else if (
        prev.assetId !== cur.assetId ||
        prev.durationSec !== cur.durationSec ||
        prev.transition !== cur.transition ||
        prev.brollOverlayAssetId !== cur.brollOverlayAssetId
      ) {
        changed.push(cur.title);
      }
    }
    for (const [id, prev] of oldShots.entries()) {
      if (!newShots.has(id)) removed.push(prev.title);
    }

    return {
      revNum: diffTarget.revision_number,
      durationDelta: Number(((hierarchy.totalDurationSec || 0) - (oldHier?.totalDurationSec || 0)).toFixed(2)),
      locksDelta: lockedIds.length - oldLocks.length,
      added,
      removed,
      changed,
    };
  }, [diffTarget, hierarchy, lockedIds.length]);

  const handleGenerate = async () => {
    setBusyKey('gen');
    try {
      const brief = editController.briefs?.[0] || null;
      await editStudioApi.generateStoryboard(projectId, {
        editBriefId: brief?.id || null,
        styleRecipeId: brief?.style_recipe_id || null,
        goal: brief?.editing_goal || 'Edited deliverable',
        aspectRatio: brief?.aspect_ratio || '9:16',
        targetDurationSec: Number(brief?.target_duration_sec || 30),
        removeSilences: true,
      });
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'Storyboard', title: 'Drafted new storyboard revision' });
      onToast?.('Storyboard generated', 'Review shots and locks before approving.', 'success');
    } catch (err: any) {
      onToast?.('Generation failed', err?.message || 'Unable to generate storyboard', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleApprove = async () => {
    if (!activeRev) return;
    setBusyKey('approve');
    try {
      await editStudioApi.compileAndApprove(projectId, {
        storyboardRevisionId: String(activeRev.id),
        storyboardHash: String(activeRev.content_hash),
      });
      await editController.refresh();
      onRecordEvent?.({
        kind: 'success',
        source: 'Storyboard',
        title: `Approved manifest hash for v${activeRev.revision_number}`,
      });
      onToast?.('Storyboard approved', 'Immutable manifest hash recorded. Cloud render gate remains enforced.', 'success');
    } catch (err: any) {
      onToast?.('Approval failed', err?.message || 'Unable to approve storyboard hash', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSwapBroll = async (shotId: string, brollAssetId: string | null) => {
    setBusyKey(`broll-${shotId}`);
    try {
      await editStudioApi.swapStoryboardBroll(projectId, {
        shotId,
        brollAssetId,
      });
      await editController.refresh();
      onRecordEvent?.({ kind: 'info', source: 'Storyboard', title: `Updated B-roll cutaway on ${shotId}` });
      onToast?.('B-roll updated', 'New immutable storyboard revision committed.', 'success');
    } catch (err: any) {
      onToast?.('B-roll swap failed', err?.message || 'Unable to swap B-roll', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreRev = async (revId: string, revNum: number) => {
    setBusyKey(`restore-${revId}`);
    try {
      await editStudioApi.restoreStoryboardRevision(projectId, revId);
      await editController.refresh();
      setDiffRevId(null);
      onRecordEvent?.({ kind: 'info', source: 'Storyboard', title: `Restored v${revNum} as new revision` });
      onToast?.('Revision restored', `Created a new immutable revision from v${revNum}.`, 'success');
    } catch (err: any) {
      onToast?.('Restore failed', err?.message || 'Unable to restore revision', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  if (!hierarchy?.sequences?.length || !activeRev) {
    return (
      <div
        data-testid="ew-storyboard-panel"
        className="p-6 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-2.5"
      >
        <Layers size={22} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
        <p className="text-[13px] font-medium text-[var(--cc-text)]">No editing storyboard generated yet</p>
        <p className="text-[12px] text-[var(--cc-muted)] max-w-lg mx-auto">
          Draft a source-grounded Sequence → Scene → Shot storyboard from your uploaded footage and Editing Plan before approving its immutable manifest hash.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            disabled={busyKey !== null || mediaRows.length === 0}
            onClick={() => void handleGenerate()}
            data-testid="ew-sb-generate-btn"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {busyKey === 'gen' ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
            <span>Generate Storyboard</span>
          </button>
          <button
            type="button"
            onClick={onOpenEditingPlan}
            className="h-8 px-3 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[12px] text-[var(--cc-text)] cursor-pointer"
          >
            Open Editing Plan
          </button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="ew-storyboard-panel" className="space-y-4">
      {/* Header summary & Exact Hash Approval Gate */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--cc-text)] truncate">{hierarchy.videoTitle}</span>
            <span
              data-testid="ew-sb-approval-badge"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono ${
                isExactRevApproved
                  ? 'bg-[var(--cc-success-bg)] text-[var(--cc-success)] border border-[var(--cc-success)]/40'
                  : 'bg-[var(--cc-warn-bg)] text-[var(--cc-warn)] border border-[var(--cc-warn)]/40'
              }`}
            >
              {isExactRevApproved ? <CheckCircle2 size={10.5} aria-hidden="true" /> : <ShieldCheck size={10.5} aria-hidden="true" />}
              {isExactRevApproved ? 'Hash Approved' : 'Awaiting Approval'}
            </span>
          </div>
          <div
            className="text-[10.5px] font-mono text-[var(--cc-muted)]"
            title={String(activeRev.content_hash || '')}
          >
            Rev v{activeRev.revision_number} · Hash {String(activeRev.content_hash || '').slice(0, 12)} · {hierarchy.aspectRatio} ({hierarchy.resolution}) · {Number(hierarchy.totalDurationSec || 0).toFixed(1)}s · {hierarchy.shotsCount || 0} shot(s) · {activeRev.source_mode}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() => void handleGenerate()}
            className="h-8 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] cursor-pointer disabled:opacity-45"
          >
            Regenerate
          </button>
          <button
            type="button"
            data-testid="ew-sb-approve-btn"
            disabled={busyKey !== null || isExactRevApproved}
            onClick={() => void handleApprove()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {busyKey === 'approve' ? <Loader2 size={12.5} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ShieldCheck size={12.5} aria-hidden="true" />}
            <span>{isExactRevApproved ? 'Revision Approved' : 'Approve Manifest Hash'}</span>
          </button>
        </div>
      </div>

      {/* Missing footage / QA warnings */}
      {(missingWarnings.length > 0 || qaNotes.length > 0) && (
        <div
          role="alert"
          className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[11px] text-[var(--cc-warn)] space-y-0.5"
        >
          <div className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Coverage &amp; QA Notes</span>
          </div>
          {[...missingWarnings, ...qaNotes].map((w, idx) => (
            <div key={idx}>• {typeof w === 'string' ? w : JSON.stringify(w)}</div>
          ))}
        </div>
      )}

      {/* Sequence → Scene → Shot Hierarchy */}
      <div className="space-y-3">
        {hierarchy.sequences.map((seq: any, sIdx: number) => (
          <div
            key={seq.id || sIdx}
            className="rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--cc-border)]">
              <div className="text-[12.5px] font-semibold text-[var(--cc-text)]">
                Sequence {sIdx + 1}: {seq.title || 'Main Sequence'}
              </div>
              <span className="text-[10px] font-mono text-[var(--cc-muted)]">
                {(seq.scenes || []).length} scene(s)
              </span>
            </div>

            <div className="space-y-2">
              {(seq.scenes || []).map((sc: any, scIdx: number) => {
                const sceneLocked = lockedIds.includes(sc.id);
                const sceneSelected = selection.sceneIds.includes(sc.id);
                return (
                  <div
                    key={sc.id || scIdx}
                    data-testid={`ew-sb-scene-${sc.id || scIdx}`}
                    className={`rounded-[var(--radius-sm,9px)] border p-2.5 space-y-2 ${
                      sceneSelected
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)]/20'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-[var(--cc-text)] truncate">
                          Scene {scIdx + 1}: {sc.title || 'Untitled Scene'}
                        </div>
                        <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                          {Number(sc.durationSec || 0).toFixed(1)}s · {(sc.shots || []).length} shot(s)
                          {sc.notes ? ` · ${sc.notes}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onChangeSelection({
                              type: 'scene',
                              elementIds: [sc.id],
                              clipIds: [],
                              sceneIds: [sc.id],
                              trackIds: [],
                              timeRanges: [],
                              locked: sceneLocked,
                              lockedIds: sceneLocked ? [sc.id] : [],
                              sourceLabel: sc.title || `Scene ${scIdx + 1}`,
                              boundRevisionId: activeRev.id || null,
                            })
                          }
                          className="h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] cursor-pointer"
                        >
                          {sceneSelected ? 'Selected' : 'Select'}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {(sc.shots || []).map((sh: any, shIdx: number) => {
                        const isLocked = lockedIds.includes(sh.id) || Boolean(sh.locked);
                        const shotSelected = selection.elementIds.includes(sh.id);
                        return (
                          <div
                            key={sh.id || shIdx}
                            data-testid={`ew-sb-shot-${sh.id || shIdx}`}
                            className={`p-2 rounded-[var(--radius-xs,6px)] border space-y-1.5 text-[11px] ${
                              shotSelected
                                ? 'border-[var(--cc-accent)] bg-[var(--cc-card)]'
                                : 'border-[var(--cc-border)] bg-[var(--cc-page)]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-[var(--cc-text)] truncate">
                                  Shot {shIdx + 1}: {sh.title || sh.originalName || sh.id}
                                </div>
                                <div className="text-[10px] font-mono text-[var(--cc-muted)]">
                                  {sh.originalName || sh.assetId} · {Number(sh.inSec || 0).toFixed(1)}s–{Number(sh.outSec || 0).toFixed(1)}s ({Number(sh.durationSec || 0).toFixed(1)}s) · {sh.speedFactor ?? 1}× · {sh.transition || 'cut'} · {sh.cameraMotion || 'static'}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  data-testid={`ew-sb-lock-${sh.id}`}
                                  disabled={editController.busyAction !== null}
                                  onClick={() => void editController.toggleShotLock(sh.id)}
                                  className={`inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border text-[10px] cursor-pointer ${
                                    isLocked
                                      ? 'border-[var(--cc-warn)]/50 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]'
                                      : 'border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                                  }`}
                                >
                                  {isLocked ? <Lock size={10} aria-hidden="true" /> : <Unlock size={10} aria-hidden="true" />}
                                  <span>{isLocked ? 'Locked' : 'Lock'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSendPromptToComposer(
                                      `Update storyboard shot "${sh.title || sh.id}" (${sh.id}): `,
                                    )
                                  }
                                  className="h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10px] text-[var(--cc-accent)] cursor-pointer"
                                >
                                  Edit via Composer
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--cc-muted)]">
                              <span className="font-mono">Reframe: {sh.reframeMode || 'smart_crop_center'}</span>
                              <span className="font-mono">Effect: {sh.effectPreset || 'none'}</span>
                              <span className="font-mono">Audio: {Number(sh.audioGainDb ?? 0)}dB</span>
                              {brollOptions.length > 0 && (
                                <label className="inline-flex items-center gap-1">
                                  <span>B-roll:</span>
                                  <select
                                    aria-label={`B-roll cutaway for ${sh.title || sh.id}`}
                                    disabled={busyKey !== null || isLocked}
                                    value={sh.brollOverlayAssetId || ''}
                                    onChange={(e) =>
                                      void handleSwapBroll(sh.id, e.target.value || null)
                                    }
                                    className="h-5 px-1 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] text-[var(--cc-text)]"
                                  >
                                    <option value="">None</option>
                                    {brollOptions.map((m: any) => (
                                      <option key={m.asset_id} value={m.asset_id}>
                                        {m.original_name || m.asset_id}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </div>

                            {sh.captionText && (
                              <div className="text-[10.5px] text-[var(--cc-muted)] italic truncate">
                                Caption: “{sh.captionText}”
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Cut & B-roll counts summary */}
      <div className="text-[10.5px] font-mono text-[var(--cc-subtle)]">
        Cut decisions: {cutDecisions.length} · B-roll match records: {brollMatches.length} · Locked nodes: {lockedIds.length}
      </div>

      {/* Revision History with Diff & Forward-Only Restore */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2">
        <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
          <GitBranch size={11.5} aria-hidden="true" />
          <span>Storyboard Revisions ({revisions.length})</span>
        </div>

        <div className="space-y-1">
          {revisions.map((rev: any, idx: number) => {
            const comparing = diffRevId === rev.id;
            return (
              <div
                key={rev.id}
                data-testid={`ew-sb-rev-${rev.revision_number}`}
                className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-mono text-[var(--cc-text)]">v{rev.revision_number}</span>
                  <span className="text-[var(--cc-muted)] ml-2">{rev.edit_source} · {rev.change_summary || String(rev.content_hash || '').slice(0, 10)}</span>
                </div>
                {idx > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDiffRevId(comparing ? null : rev.id)}
                      className="h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer"
                    >
                      {comparing ? 'Hide diff' : 'Compare'}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleRestoreRev(rev.id, rev.revision_number)}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer disabled:opacity-45"
                    >
                      <RotateCcw size={10} aria-hidden="true" />
                      Restore
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {diffSummary && (
          <div
            data-testid="ew-sb-diff-box"
            className="p-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[11px] text-[var(--cc-info)] space-y-0.5"
          >
            <div className="font-medium">Diff: v{diffSummary.revNum} → v{activeRev.revision_number}</div>
            <div>
              Duration delta: {diffSummary.durationDelta >= 0 ? `+${diffSummary.durationDelta}` : diffSummary.durationDelta}s · Lock delta: {diffSummary.locksDelta >= 0 ? `+${diffSummary.locksDelta}` : diffSummary.locksDelta}
            </div>
            <div>
              Added shots: {diffSummary.added.length} · Removed: {diffSummary.removed.length} · Modified: {diffSummary.changed.length}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
