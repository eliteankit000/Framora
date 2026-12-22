import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Film,
  History,
  Layers,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { EditStoryboardPayload } from '../schema';
import type { ArtifactViewProps } from '../types';

type StoryboardShotDraft = EditStoryboardPayload['sequences'][number]['scenes'][number]['shots'][number];
type StoryboardSequenceDraft = EditStoryboardPayload['sequences'][number];

export const EditStoryboardArtifactView: React.FC<ArtifactViewProps<EditStoryboardPayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const [sequencesDraft, setSequencesDraft] = useState<StoryboardSequenceDraft[]>(() => payload.sequences);
  const [changeSummary, setChangeSummary] = useState('');
  const [approvalNote, setApprovalNote] = useState('Approved hierarchical edit storyboard for deterministic execution');
  const [showRevisions, setShowRevisions] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setSequencesDraft(payload.sequences);
    setChangeSummary('');
  }, [payload.currentRevisionId, payload.revisionNumber, payload.contentHash, payload.sequences]);

  const dirty = useMemo(
    () => JSON.stringify(sequencesDraft) !== JSON.stringify(payload.sequences),
    [sequencesDraft, payload.sequences],
  );

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await fn();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to update storyboard.');
    } finally {
      setBusyKey(null);
    }
  };

  const mutateShot = (
    seqIdx: number,
    scnIdx: number,
    shotId: string,
    updater: (shot: StoryboardShotDraft) => StoryboardShotDraft,
  ) => {
    setSequencesDraft((prev) =>
      prev.map((sq, i) =>
        i !== seqIdx
          ? sq
          : {
              ...sq,
              scenes: sq.scenes.map((sc, j) =>
                j !== scnIdx
                  ? sc
                  : {
                      ...sc,
                      shots: sc.shots.map((sh) => (sh.id === shotId ? updater(sh) : sh)),
                    },
              ),
            },
      ),
    );
  };

  const moveShot = (seqIdx: number, scnIdx: number, shotIdx: number, delta: -1 | 1) => {
    setSequencesDraft((prev) =>
      prev.map((sq, i) => {
        if (i !== seqIdx) return sq;
        return {
          ...sq,
          scenes: sq.scenes.map((sc, j) => {
            if (j !== scnIdx || sc.locked) return sc;
            const targetIdx = shotIdx + delta;
            if (targetIdx < 0 || targetIdx >= sc.shots.length) return sc;
            if (sc.shots[shotIdx]?.locked || sc.shots[targetIdx]?.locked) return sc;
            const copy = [...sc.shots];
            const tmp = copy[shotIdx];
            copy[shotIdx] = copy[targetIdx];
            copy[targetIdx] = tmp;
            return { ...sc, shots: copy };
          }),
        };
      }),
    );
  };

  const removeShot = (seqIdx: number, scnIdx: number, shotId: string) => {
    setSequencesDraft((prev) =>
      prev.map((sq, i) => {
        if (i !== seqIdx) return sq;
        return {
          ...sq,
          scenes: sq.scenes.map((sc, j) => {
            if (j !== scnIdx || sc.locked) return sc;
            const totalAll = prev.reduce(
              (acc, x) => acc + x.scenes.reduce((sAcc, y) => sAcc + y.shots.length, 0),
              0,
            );
            if (totalAll <= 1) return sc;
            return { ...sc, shots: sc.shots.filter((sh) => sh.id !== shotId || sh.locked) };
          }),
        };
      }),
    );
  };

  const addShotFromAsset = (seqIdx: number, scnIdx: number) => {
    const firstMedia =
      payload.mediaAssets.find((m) =>
        ['raw_footage', 'b_roll', 'existing_framora_video', 'flattened_video'].includes(m.mediaRole),
      ) || payload.mediaAssets[0];
    if (!firstMedia) return;
    const maxEnd = Math.min(3.0, Math.max(1.0, Number(firstMedia.durationSec ?? 3.0)));
    const newShot: StoryboardShotDraft = {
      id: `esht_local_${Date.now().toString(36)}`,
      order: 99,
      title: `Added Shot · ${firstMedia.originalName}`,
      assetId: firstMedia.assetId,
      originalName: firstMedia.originalName,
      mediaRole: firstMedia.mediaRole,
      inSec: 0,
      outSec: Number(maxEnd.toFixed(2)),
      timelineStartSec: 0,
      durationSec: Number(maxEnd.toFixed(2)),
      speedFactor: 1.0,
      transition: 'cut',
      cameraMotion: 'static',
      brollOverlayAssetId: null,
      brollOverlayName: null,
      captionText: '',
      audioGainDb: 0,
      locked: false,
      thumbnailUrl: firstMedia.thumbnailUrl ?? null,
    };
    setSequencesDraft((prev) =>
      prev.map((sq, i) =>
        i !== seqIdx
          ? sq
          : {
              ...sq,
              scenes: sq.scenes.map((sc, j) =>
                j !== scnIdx || sc.locked ? sc : { ...sc, shots: [...sc.shots, newShot] },
              ),
            },
      ),
    );
  };

  const handleSaveRevision = () =>
    runBusy('save-rev', async () => {
      const hierarchyToPersist = {
        videoTitle: payload.projectTitle,
        aspectRatio: payload.aspectRatio,
        resolution: payload.resolution,
        fps: payload.fps,
        totalDurationSec: payload.totalDurationSec,
        sourceMode: payload.sourceMode,
        shotsCount: sequencesDraft.reduce(
          (acc, sq) => acc + sq.scenes.reduce((sAcc, sc) => sAcc + sc.shots.length, 0),
          0,
        ),
        sequences: sequencesDraft,
      };
      await onAction?.('save_edit_storyboard_revision', {
        projectId: payload.projectId,
        hierarchy: hierarchyToPersist as any,
        lockedNodeIds: payload.lockedNodeIds as any,
        changeSummary: changeSummary.trim() || 'Edited storyboard shots via inline artifact',
      });
    });

  const handleApproveManifest = () =>
    runBusy('approve', async () => {
      if (!payload.currentRevisionId || !payload.contentHash) return;
      await onAction?.('approve_edit_storyboard', {
        projectId: payload.projectId,
        storyboardRevisionId: payload.currentRevisionId,
        storyboardHash: payload.contentHash,
        note: approvalNote.trim() || null,
      });
    });

  return (
    <div data-testid="edit-storyboard-artifact" className="space-y-3 text-[12px]">
      {/* Top Status & Hash Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/55 px-3 py-2">
        <div className="min-w-0 flex flex-wrap items-center gap-1.5">
          <Layers size={14} style={{ color: 'var(--cc-accent)' }} />
          <span className="font-semibold text-[var(--cc-text)] truncate">{payload.projectTitle}</span>
          <span
            data-testid="edit-storyboard-status-badge"
            className={`font-mono text-[10.5px] px-2 py-0.5 rounded-full border ${
              payload.status === 'approved'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : payload.status === 'needs_reapproval'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
            }`}
          >
            {payload.status === 'approved'
              ? `APPROVED v${payload.revisionNumber}`
              : payload.status === 'needs_reapproval'
                ? `RE-APPROVAL NEEDED v${payload.revisionNumber}`
                : `DRAFT v${payload.revisionNumber}`}
          </span>
          <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)]">
            {payload.shotsCount} shots · {payload.totalDurationSec.toFixed(1)}s · {payload.aspectRatio}
          </span>
          {payload.contentHash && (
            <span
              data-testid="edit-storyboard-hash-chip"
              title={`Exact Revision Hash: ${payload.contentHash}`}
              className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-muted)]"
            >
              #{payload.contentHash.slice(0, 12)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {payload.revisions.length > 0 && (
            <button
              type="button"
              data-testid="edit-storyboard-history-btn"
              onClick={() => setShowRevisions((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-control text-[11px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              <History size={11} />
              <span>Revisions ({payload.revisions.length})</span>
            </button>
          )}

          {dirty && (
            <button
              type="button"
              data-testid="edit-storyboard-save-btn"
              disabled={busyKey !== null}
              onClick={handleSaveRevision}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] font-semibold text-white disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--cc-accent)' }}
            >
              {busyKey === 'save-rev' ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
              <span>Save New Revision</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Optional Revision History Drawer */}
      {showRevisions && payload.revisions.length > 0 && (
        <div
          data-testid="edit-storyboard-revisions-list"
          className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-1.5 max-h-48 overflow-y-auto claude-scroll"
        >
          <div className="text-[11px] font-semibold text-[var(--cc-text)]">Revision History</div>
          {payload.revisions.map((r) => {
            const isCur = r.id === payload.currentRevisionId;
            return (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1.5 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-[var(--cc-text)]">v{r.revisionNumber}</span>{' '}
                  <span className="text-[10px] font-mono text-[var(--cc-muted)]">({r.editSource})</span>{' '}
                  <span className="text-[var(--cc-muted)]">&mdash; {r.changeSummary}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono text-[10px] text-[var(--cc-muted)]">#{r.contentHash.slice(0, 8)}</span>
                  {!isCur && (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runBusy(`restore-${r.id}`, async () => {
                          await onAction?.('restore_edit_storyboard_revision', {
                            projectId: payload.projectId,
                            revisionId: r.id,
                          });
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[10.5px] border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                    >
                      <RotateCcw size={10} />
                      <span>Restore</span>
                    </button>
                  )}
                  {isCur && (
                    <span className="text-[10px] font-mono text-[var(--cc-accent)]">Current</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Unsaved Edit Note Input */}
      {dirty && (
        <input
          type="text"
          value={changeSummary}
          onChange={(e) => setChangeSummary(e.target.value)}
          placeholder="Optional revision summary (e.g., Adjusted shot 2 timing & transition)"
          className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1 text-[11px] text-[var(--cc-text)]"
        />
      )}

      {/* Hierarchical Sequence -> Scene -> Shot Editor */}
      {sequencesDraft.length === 0 ? (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] text-[var(--cc-muted)]">
            No storyboard shots compiled yet. Upload project media and generate an Edit Plan / Storyboard.
          </span>
          <button
            type="button"
            disabled={payload.mediaAssets.length === 0 || busyKey !== null}
            onClick={() =>
              void runBusy('init-sb', async () => {
                await onAction?.('generate_edit_plan', { projectId: payload.projectId });
              })
            }
            className="px-2.5 py-1 rounded-control text-[11px] font-semibold text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--cc-accent)' }}
          >
            Generate Storyboard
          </button>
        </div>
      ) : (
        <div className="space-y-3 max-h-96 overflow-y-auto claude-scroll pr-1">
          {sequencesDraft.map((seq, seqIdx) => (
            <div key={seq.id} className="space-y-2">
              <div className="text-[10.5px] font-mono uppercase tracking-wide text-[var(--cc-muted)]">
                Sequence {seq.order}: {seq.title}
              </div>

              {seq.scenes.map((scn, scnIdx) => (
                <div
                  key={scn.id}
                  data-testid={`storyboard-scene-${scn.order}`}
                  className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-2"
                >
                  {/* Scene Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cc-border)]/70 pb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-[var(--cc-text)] truncate">
                        Scene {scn.order}: {scn.title}
                      </span>
                      <span className="font-mono text-[10.5px] text-[var(--cc-muted)] shrink-0">
                        {scn.durationSec.toFixed(1)}s · {scn.shots.length} shot(s)
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={scn.locked || payload.mediaAssets.length === 0}
                        onClick={() => addShotFromAsset(seqIdx, scnIdx)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[10.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-40 cursor-pointer"
                      >
                        <Plus size={10} />
                        <span>Shot</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`toggle-scene-lock-${scn.id}`}
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runBusy(`lock-${scn.id}`, async () => {
                            await onAction?.('toggle_storyboard_node_lock', {
                              projectId: payload.projectId,
                              nodeId: scn.id,
                            });
                          })
                        }
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[10.5px] border cursor-pointer ${
                          scn.locked
                            ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]'
                            : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                        }`}
                      >
                        {scn.locked ? <Lock size={10} /> : <Unlock size={10} />}
                        <span>{scn.locked ? 'Scene Locked' : 'Lock Scene'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Shots List */}
                  <div className="space-y-2">
                    {scn.shots.map((shot, shotIdx) => {
                      const isNodeLocked = shot.locked || scn.locked;
                      return (
                        <div
                          key={shot.id}
                          data-testid={`storyboard-shot-${shot.id}`}
                          className={`rounded-md border p-2 space-y-2 ${
                            isNodeLocked
                              ? 'border-[var(--cc-accent)]/40 bg-[var(--cc-accent)]/5'
                              : 'border-[var(--cc-border)] bg-[var(--cc-card)]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {shot.thumbnailUrl ? (
                                <img
                                  src={shot.thumbnailUrl}
                                  alt={shot.title}
                                  className="w-12 h-8 object-cover rounded border border-[var(--cc-border)] shrink-0"
                                />
                              ) : (
                                <div className="w-12 h-8 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-center shrink-0">
                                  <Film size={12} className="text-[var(--cc-muted)]" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-medium text-[var(--cc-text)] truncate">
                                  Shot #{shotIdx + 1} · {shot.originalName}
                                </div>
                                <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                                  Source {shot.inSec.toFixed(2)}s&ndash;{shot.outSec.toFixed(2)}s · Timeline{' '}
                                  {shot.timelineStartSec.toFixed(2)}s ({shot.durationSec.toFixed(2)}s)
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label="Move shot up"
                                disabled={isNodeLocked || shotIdx === 0}
                                onClick={() => moveShot(seqIdx, scnIdx, shotIdx, -1)}
                                className="p-1 rounded border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-35 cursor-pointer"
                              >
                                <ArrowUp size={11} />
                              </button>
                              <button
                                type="button"
                                aria-label="Move shot down"
                                disabled={isNodeLocked || shotIdx === scn.shots.length - 1}
                                onClick={() => moveShot(seqIdx, scnIdx, shotIdx, 1)}
                                className="p-1 rounded border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-35 cursor-pointer"
                              >
                                <ArrowDown size={11} />
                              </button>
                              <button
                                type="button"
                                data-testid={`toggle-shot-lock-${shot.id}`}
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void runBusy(`lock-${shot.id}`, async () => {
                                    await onAction?.('toggle_storyboard_node_lock', {
                                      projectId: payload.projectId,
                                      nodeId: shot.id,
                                    });
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-1.5 py-1 rounded text-[10.5px] border cursor-pointer ${
                                  shot.locked
                                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]'
                                    : 'border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                                }`}
                                title={shot.locked ? 'Unlock shot' : 'Lock shot against accidental changes'}
                              >
                                {shot.locked ? <Lock size={10} /> : <Unlock size={10} />}
                              </button>
                              <button
                                type="button"
                                aria-label="Remove shot"
                                disabled={isNodeLocked || scn.shots.length <= 1}
                                onClick={() => removeShot(seqIdx, scnIdx, shot.id)}
                                className="p-1 rounded border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-rose-400 disabled:opacity-35 cursor-pointer"
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>

                          {/* Shot Properties Grid */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10.5px]">
                            <label className="space-y-0.5">
                              <span className="text-[var(--cc-muted)]">Source In (s)</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0}
                                disabled={isNodeLocked}
                                value={shot.inSec}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    inSec: Math.max(0, Number(e.target.value) || 0),
                                  }))
                                }
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              />
                            </label>

                            <label className="space-y-0.5">
                              <span className="text-[var(--cc-muted)]">Source Out (s)</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0.25}
                                disabled={isNodeLocked}
                                value={shot.outSec}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    outSec: Math.max(s.inSec + 0.25, Number(e.target.value) || s.inSec + 1),
                                  }))
                                }
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              />
                            </label>

                            <label className="space-y-0.5">
                              <span className="text-[var(--cc-muted)]">Transition</span>
                              <select
                                disabled={isNodeLocked}
                                value={shot.transition}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    transition: e.target.value as StoryboardShotDraft['transition'],
                                  }))
                                }
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              >
                                <option value="cut">Cut</option>
                                <option value="crossfade">Crossfade</option>
                                <option value="slide">Slide</option>
                                <option value="wipe">Wipe</option>
                              </select>
                            </label>

                            <label className="space-y-0.5">
                              <span className="text-[var(--cc-muted)]">Camera Motion</span>
                              <select
                                disabled={isNodeLocked}
                                value={shot.cameraMotion}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    cameraMotion: e.target.value as StoryboardShotDraft['cameraMotion'],
                                  }))
                                }
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              >
                                <option value="static">Static</option>
                                <option value="zoom_in">Zoom In</option>
                                <option value="zoom_out">Zoom Out</option>
                                <option value="pan_left">Pan Left</option>
                                <option value="pan_right">Pan Right</option>
                              </select>
                            </label>

                            <label className="space-y-0.5">
                              <span className="text-[var(--cc-muted)]">Speed</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0.5}
                                max={2.0}
                                disabled={isNodeLocked}
                                value={shot.speedFactor}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    speedFactor: Math.max(0.5, Math.min(2.0, Number(e.target.value) || 1)),
                                  }))
                                }
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              />
                            </label>

                            <label className="space-y-0.5">
                              <span className="text-[var(--cc-muted)]">B-Roll Overlay</span>
                              <select
                                disabled={isNodeLocked}
                                value={shot.brollOverlayAssetId || ''}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    brollOverlayAssetId: e.target.value ? e.target.value : null,
                                  }))
                                }
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              >
                                <option value="">None</option>
                                {payload.mediaAssets.map((ma) => (
                                  <option key={ma.assetId} value={ma.assetId}>
                                    {ma.originalName}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="col-span-2 space-y-0.5">
                              <span className="text-[var(--cc-muted)]">On-Screen Caption</span>
                              <input
                                type="text"
                                disabled={isNodeLocked}
                                value={shot.captionText}
                                onChange={(e) =>
                                  mutateShot(seqIdx, scnIdx, shot.id, (s) => ({
                                    ...s,
                                    captionText: e.target.value,
                                  }))
                                }
                                placeholder="Optional lower-third caption..."
                                className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] px-1.5 py-0.5 text-[11px] text-[var(--cc-text)] disabled:opacity-50"
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Explicit Manifest Approval Gate Box */}
      {payload.currentRevisionId && (
        <div
          data-testid="edit-storyboard-approval-panel"
          className={`rounded-lg border p-3 space-y-2 ${
            payload.status === 'approved'
              ? 'border-emerald-500/40 bg-emerald-500/5'
              : 'border-[var(--cc-accent)]/45 bg-[var(--cc-accent)]/5'
          }`}
        >
          {payload.status === 'approved' && payload.latestApproval ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 size={14} />
                  <span>Manifest Locked & Approved (Revision v{payload.revisionNumber})</span>
                </div>
                <div className="text-[10.5px] font-mono text-[var(--cc-muted)] break-all">
                  Manifest #{payload.latestApproval.manifestHash.slice(0, 14)} · Storyboard #
                  {payload.latestApproval.storyboardHash.slice(0, 14)}
                  {payload.dagSummary ? ` · DAG ${payload.dagSummary.nodesCount} nodes (${payload.dagSummary.status})` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void onAction?.('send_followup_prompt', {
                    prompt: 'Execute the approved edit manifest and run QA verification',
                  })
                }
                className="px-2.5 py-1 rounded-control text-[11px] font-semibold text-white shrink-0 cursor-pointer"
                style={{ backgroundColor: 'var(--cc-accent)' }}
              >
                Queue Deterministic Edit
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
                    <ShieldCheck size={14} style={{ color: 'var(--cc-accent)' }} />
                    <span>
                      {payload.status === 'needs_reapproval'
                        ? `Modified Since Prior Approval — Explicit Re-Approval Required (v${payload.revisionNumber})`
                        : `Approve Exact Storyboard Revision v${payload.revisionNumber} & Compile Immutable Manifest`}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                    Revision Hash: {payload.contentHash}
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="edit-storyboard-approve-btn"
                  disabled={dirty || payload.shotsCount === 0 || busyKey !== null}
                  onClick={handleApproveManifest}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-control text-[11.5px] font-semibold text-white shrink-0 disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: 'var(--cc-accent)' }}
                >
                  {busyKey === 'approve' ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
                  <span>
                    {dirty
                      ? 'Save Changes Before Approving'
                      : `Approve v${payload.revisionNumber} & Lock Manifest`}
                  </span>
                </button>
              </div>
              <input
                type="text"
                value={approvalNote}
                onChange={(e) => setApprovalNote(e.target.value)}
                placeholder="Approval sign-off note..."
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1 text-[11px] text-[var(--cc-text)]"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
