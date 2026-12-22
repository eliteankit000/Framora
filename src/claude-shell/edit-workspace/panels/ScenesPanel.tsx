import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clapperboard, FileText, Sparkles } from 'lucide-react';
import { editStudioApi, parseJsonSafe } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { EditWorkspaceSelection, SessionEventItem } from '../types';

export interface ScenesPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  selection: EditWorkspaceSelection;
  onSeek: (sec: number) => void;
  onChangeSelection: (next: EditWorkspaceSelection) => void;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const SEGMENT_KINDS = ['all', 'scene', 'shot', 'speech', 'silence', 'action_peak', 'broll_candidate'] as const;

export const ScenesPanel: React.FC<ScenesPanelProps> = ({
  projectId,
  editController,
  selection,
  onSeek,
  onChangeSelection,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [bestOnly, setBestOnly] = useState(false);
  const [busySegId, setBusySegId] = useState<string | null>(null);
  const [txAssetId, setTxAssetId] = useState<string>('');
  const [txText, setTxText] = useState<string>('');
  const [txBusy, setTxBusy] = useState(false);

  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const segmentRows = Array.isArray(editController.mediaData?.segments) ? editController.mediaData.segments : [];
  const transcripts = Array.isArray(editController.mediaData?.transcripts) ? editController.mediaData.transcripts : [];

  const mediaById = useMemo(() => {
    const map = new Map<string, any>();
    for (const m of mediaRows) {
      map.set(String(m.id), m);
      map.set(String(m.asset_id), m);
    }
    return map;
  }, [mediaRows]);

  const filteredSegments = useMemo(() => {
    return segmentRows.filter((s: any) => {
      if (kindFilter !== 'all' && String(s.segment_kind || '') !== kindFilter) return false;
      if (bestOnly && !s.is_best_take) return false;
      return true;
    });
  }, [segmentRows, kindFilter, bestOnly]);

  const handlePatchSegment = async (
    segmentId: string,
    patch: { isBestTake?: boolean; segmentKind?: string; cameraFraming?: string },
  ) => {
    setBusySegId(segmentId);
    try {
      await editStudioApi.updateSegment(projectId, segmentId, patch);
      await editController.refresh();
      onRecordEvent?.({ kind: 'info', source: 'Scenes', title: 'Updated segment classification' });
    } catch (err: any) {
      onToast?.('Update failed', err?.message || 'Unable to update scene classification', 'error');
    } finally {
      setBusySegId(null);
    }
  };

  const handleAttachTranscript = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAsset = txAssetId || mediaRows[0]?.asset_id || '';
    if (!targetAsset || !txText.trim()) return;
    setTxBusy(true);
    try {
      await editStudioApi.attachTranscript(projectId, {
        assetId: targetAsset,
        captionText: txText.trim(),
      });
      setTxText('');
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'Transcript', title: 'Transcript/captions indexed for search' });
      onToast?.('Transcript indexed', 'Captions indexed for scene matching.', 'success');
    } catch (err: any) {
      onToast?.('Transcript failed', err?.message || 'Unable to attach transcript', 'error');
    } finally {
      setTxBusy(false);
    }
  };

  return (
    <div data-testid="ew-scenes-panel" className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {SEGMENT_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`h-6 px-2.5 rounded-full text-[11px] font-medium border cursor-pointer ${
                kindFilter === k
                  ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
              }`}
            >
              {k === 'all' ? 'All' : k.replace(/_/g, ' ')}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
          <input
            type="checkbox"
            checked={bestOnly}
            onChange={(e) => setBestOnly(e.target.checked)}
            className="accent-[var(--cc-accent)]"
          />
          <span>Best takes only</span>
        </label>
      </div>

      {/* Honest privacy notice */}
      <p className="text-[10.5px] text-[var(--cc-muted)]">
        Measured strictly from frames, audio energy, and transcripts. No sensitive-attribute inference (ethnicity, emotion diagnosis, age, or identity) is performed.
      </p>

      {/* Segments Grid */}
      {filteredSegments.length === 0 ? (
        <div className="p-6 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-2">
          <Clapperboard size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
          <p className="text-[12.5px] font-medium text-[var(--cc-text)]">No scenes or shots detected yet</p>
          <p className="text-[11.5px] text-[var(--cc-muted)] max-w-md mx-auto">
            Upload footage in Media and run Analyze footage to populate scene boundaries, camera framing, quality warnings, and best-take rankings.
          </p>
          <button
            type="button"
            disabled={mediaRows.length === 0 || editController.busyAction !== null}
            onClick={() => void editController.analyzeProjectMedia()}
            className="h-8 px-3 rounded-[var(--radius-control,10px)] border border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[12px] font-medium cursor-pointer disabled:opacity-45"
          >
            Analyze footage
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          {filteredSegments.map((seg: any) => {
            const media = mediaById.get(String(seg.media_id)) || mediaById.get(String(seg.asset_id));
            const thumbUrls: string[] = Array.isArray(media?.thumbnailUrls) ? media.thumbnailUrls : [];
            const thumbSrc = thumbUrls[Number(seg.segment_index || 0) % Math.max(1, thumbUrls.length)] || null;
            const tags = parseJsonSafe<string[]>(seg.tags_json, []);
            const meta = parseJsonSafe<Record<string, any>>(seg.metadata_json, {});
            const warnings: string[] = Array.isArray(meta.warnings) ? meta.warnings : [];
            const selected = selection.sceneIds.includes(seg.id) || selection.clipIds.includes(seg.id);
            const busy = busySegId === seg.id;

            return (
              <div
                key={seg.id}
                data-testid={`ew-scene-card-${seg.id}`}
                className={`p-3 rounded-[var(--radius-sm,9px)] border space-y-2 text-[11.5px] ${
                  selected
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)]/40'
                    : 'border-[var(--cc-border)] bg-[var(--cc-page)]'
                }`}
              >
                <div className="flex gap-2.5">
                  <div className="w-24 h-16 shrink-0 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[#050505] overflow-hidden flex items-center justify-center">
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={`Thumbnail for ${seg.segment_kind} at ${Number(seg.start_sec || 0).toFixed(1)}s`}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Clapperboard size={16} className="text-[var(--cc-subtle)]" aria-hidden="true" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--cc-text)] truncate">
                        {String(seg.segment_kind || 'scene').replace(/_/g, ' ')} · {seg.camera_framing || 'medium'}
                      </span>
                      {seg.is_best_take && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 rounded-full bg-[var(--cc-success-bg)] text-[var(--cc-success)] shrink-0">
                          <CheckCircle2 size={10} aria-hidden="true" />
                          Best take
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                      {Number(seg.start_sec || 0).toFixed(1)}s – {Number(seg.end_sec || 0).toFixed(1)}s ({Number(seg.duration_sec || 0).toFixed(1)}s)
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-subtle)]">
                      Quality: {Number(seg.quality_score || 0).toFixed(2)} · Energy: {Number(seg.energy_score || 0).toFixed(2)}
                    </div>
                  </div>
                </div>

                {seg.visual_summary && (
                  <p className="text-[11.5px] text-[var(--cc-muted)]">{seg.visual_summary}</p>
                )}

                {tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {tags.slice(0, 6).map((t) => (
                      <span key={t} className="px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] text-[10px] font-mono text-[var(--cc-muted)]">
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {warnings.length > 0 && (
                  <div className="p-1.5 rounded-[var(--radius-xs,6px)] bg-[var(--cc-warn-bg)] text-[var(--cc-warn)] text-[10.5px] flex items-center gap-1.5">
                    <AlertTriangle size={12} aria-hidden="true" />
                    <span>{warnings.join(' · ')}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--cc-border)]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSeek(Number(seg.start_sec || 0));
                        onChangeSelection({
                          type: 'scene',
                          elementIds: [seg.id],
                          clipIds: [],
                          sceneIds: [seg.id],
                          trackIds: [],
                          timeRanges: [{ start: Number(seg.start_sec || 0), end: Number(seg.end_sec || 0) }],
                          locked: false,
                          lockedIds: [],
                          sourceLabel: `${seg.segment_kind} (${Number(seg.start_sec || 0).toFixed(1)}s–${Number(seg.end_sec || 0).toFixed(1)}s)`,
                          boundRevisionId: editController.activeTimelineRev?.id || null,
                        });
                      }}
                      className="h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] hover:border-[var(--cc-accent)]/60 text-[10.5px] cursor-pointer"
                    >
                      Select
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePatchSegment(seg.id, { isBestTake: !seg.is_best_take })}
                      className="h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer disabled:opacity-45"
                    >
                      {seg.is_best_take ? 'Unmark best' : 'Mark best'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onSendPromptToComposer(
                        `Reclassify or refine the segment at ${Number(seg.start_sec || 0).toFixed(1)}s–${Number(seg.end_sec || 0).toFixed(1)}s (${media?.original_name || seg.asset_id}).`,
                      )
                    }
                    className="inline-flex items-center gap-1 text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer"
                  >
                    <Sparkles size={10.5} aria-hidden="true" />
                    <span>Correct with Composer</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Transcripts & Manual SRT/VTT Attach */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--cc-text)]">
          <FileText size={13.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
          <span>Transcripts & Captions ({transcripts.length})</span>
        </div>

        {transcripts.length > 0 && (
          <div className="space-y-1.5">
            {transcripts.map((tr: any) => (
              <div key={tr.id} className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] space-y-1">
                <div className="flex justify-between font-mono text-[10px] text-[var(--cc-muted)]">
                  <span>{tr.provider} · {tr.language}</span>
                  <span>{tr.status}</span>
                </div>
                {tr.status === 'blocked' && tr.blocked_reason && (
                  <div className="text-[var(--cc-warn)]">{tr.blocked_reason}</div>
                )}
                {tr.full_text && <p className="text-[var(--cc-text)] whitespace-pre-wrap">{tr.full_text}</p>}
              </div>
            ))}
          </div>
        )}

        {mediaRows.length > 0 && (
          <form onSubmit={(e) => void handleAttachTranscript(e)} className="space-y-2 pt-1 border-t border-[var(--cc-border)]">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="ew-tx-asset" className="text-[11px] font-mono text-[var(--cc-muted)]">Asset</label>
              <select
                id="ew-tx-asset"
                value={txAssetId || mediaRows[0]?.asset_id || ''}
                onChange={(e) => setTxAssetId(e.target.value)}
                className="h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)]"
              >
                {mediaRows.map((m: any) => (
                  <option key={m.asset_id} value={m.asset_id}>
                    {m.original_name || m.asset_id}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={2}
              value={txText}
              onChange={(e) => setTxText(e.target.value)}
              placeholder="Paste transcript or SRT/VTT captions to index for non-filename moment search…"
              className="w-full p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
            />
            <button
              type="submit"
              disabled={txBusy || !txText.trim()}
              className="h-7 px-3 rounded-[var(--radius-xs,6px)] border border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[11.5px] font-medium cursor-pointer disabled:opacity-45"
            >
              {txBusy ? 'Indexing…' : 'Attach & Index Transcript'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
