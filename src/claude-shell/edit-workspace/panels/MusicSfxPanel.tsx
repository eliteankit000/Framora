import React, { useMemo, useRef, useState } from 'react';
import { Activity, CheckCircle2, Loader2, Music, ShieldCheck, Upload } from 'lucide-react';
import { editStudioApi, workspaceApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface MusicSfxPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const DUCKING_PROFILES = [
  { id: 'subtle', label: 'Subtle (-10 dB)', note: 'Light dip under speech for ambient beds' },
  { id: 'balanced', label: 'Balanced (-16 dB)', note: 'Default voice-forward sidechain ducking' },
  { id: 'aggressive', label: 'Aggressive (-22 dB)', note: 'Strong carve-out for dense narration' },
] as const;

export const MusicSfxPanel: React.FC<MusicSfxPanelProps> = ({
  projectId,
  editController,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [uploadRole, setUploadRole] = useState<'music' | 'voiceover' | 'sound_effect'>('music');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [applyingBeats, setApplyingBeats] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const audioRows = useMemo(
    () =>
      mediaRows.filter((m: any) =>
        ['music', 'voiceover', 'sound_effect'].includes(String(m.media_role || '')),
      ),
    [mediaRows],
  );
  const beatAnalysis = editController.intelligenceData?.beatAnalysis || null;
  const hasStoryboard = Boolean(editController.storyboardHierarchy?.sequences?.length);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !projectId) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const up = await workspaceApi.uploadAsset(file, { projectId, kind: 'voiceover' });
        await editStudioApi.registerMedia(projectId, {
          assetId: up.asset.id,
          mediaRole: uploadRole,
          sourceOrigin: 'uploaded',
          rightsConfirmed,
        });
        onRecordEvent?.({ kind: 'success', source: 'Music & SFX', title: `Uploaded ${file.name} (${uploadRole})` });
      }
      await editController.refresh();
      onToast?.('Audio asset added', 'Ready for ducking mix and beat-sync estimates.', 'success');
    } catch (err: any) {
      onToast?.('Upload failed', err?.message || 'Unable to upload audio asset', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleRights = async (mediaId: string, nextValue: boolean) => {
    setBusyId(mediaId);
    try {
      await editStudioApi.updateMedia(projectId, mediaId, { rightsConfirmed: nextValue });
      await editController.refresh();
    } catch (err: any) {
      onToast?.('Update failed', err?.message || 'Unable to update audio rights', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyBeatSync = async () => {
    if (!projectId) return;
    setApplyingBeats(true);
    try {
      await editStudioApi.applyBeatSync(projectId, 0.35);
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'Music & SFX', title: 'Applied estimated beat-sync cut alignment' });
      onToast?.('Beat-sync applied', 'Storyboard cuts aligned within 0.35s tolerance (new revision).', 'success');
    } catch (err: any) {
      onToast?.('Beat-sync failed', err?.message || 'Requires storyboard and detected beat markers.', 'error');
    } finally {
      setApplyingBeats(false);
    }
  };

  return (
    <div data-testid="ew-music-sfx-panel" className="space-y-4">
      {/* Upload Audio Asset */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="ew-audio-role" className="text-[11px] font-mono text-[var(--cc-muted)]">Role</label>
          <select
            id="ew-audio-role"
            value={uploadRole}
            onChange={(e) => setUploadRole(e.target.value as 'music' | 'voiceover' | 'sound_effect')}
            className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
          >
            <option value="music">Music Bed</option>
            <option value="voiceover">Voiceover / Narration</option>
            <option value="sound_effect">Sound Effect (SFX)</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(e) => setRightsConfirmed(e.target.checked)}
              className="accent-[var(--cc-accent)]"
            />
            <span>Licensed for project use</span>
          </label>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="audio/*"
            onChange={(e) => {
              void handleUpload(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45"
          >
            {uploading ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload size={13} aria-hidden="true" />}
            <span>Add audio</span>
          </button>
        </div>
      </div>

      {/* Audio Asset Library */}
      {audioRows.length === 0 ? (
        <div className="p-5 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-1.5">
          <Music size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
          <p className="text-[12.5px] font-medium text-[var(--cc-text)]">No music, voiceover, or SFX assets yet</p>
          <p className="text-[11.5px] text-[var(--cc-muted)]">
            Upload licensed tracks above to analyze beat estimates and configure voice-forward ducking.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {audioRows.map((a: any) => (
            <div
              key={a.id}
              className="p-3 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
            >
              <div className="min-w-0 flex-1">
                <div className="font-medium text-[var(--cc-text)] truncate">{a.original_name || a.asset_id}</div>
                <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                  {a.media_role} · {a.duration_sec ? `${Number(a.duration_sec).toFixed(1)}s` : 'duration pending'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyId === a.id}
                  onClick={() => void handleToggleRights(a.id, !a.rights_confirmed)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border text-[10.5px] cursor-pointer ${
                    a.rights_confirmed
                      ? 'border-[var(--cc-success)]/45 bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
                      : 'border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]'
                  }`}
                >
                  {a.rights_confirmed ? <CheckCircle2 size={11} aria-hidden="true" /> : <ShieldCheck size={11} aria-hidden="true" />}
                  <span>{a.rights_confirmed ? 'Licensed' : 'Confirm license'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSendPromptToComposer(`Place audio asset "${a.original_name || a.asset_id}" (${a.media_role}) with balanced voice-forward ducking.`)
                  }
                  className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer"
                >
                  Mix via Composer
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Beat Detection (Estimate Only) */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2 text-[11.5px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
            <Activity size={13.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>Beat Detection (Estimate Only)</span>
          </div>
          <button
            type="button"
            disabled={applyingBeats || !beatAnalysis?.available || !beatAnalysis?.beatsSec?.length || !hasStoryboard}
            onClick={() => void handleApplyBeatSync()}
            className="h-7 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {applyingBeats ? 'Aligning…' : 'Apply Beat Sync'}
          </button>
        </div>
        {beatAnalysis?.available ? (
          <div className="text-[11px] font-mono text-[var(--cc-muted)]">
            Estimated BPM: {beatAnalysis.bpm ?? '—'} · Confidence: {Number(beatAnalysis.confidence || 0).toFixed(2)} · Markers: {beatAnalysis.beatsSec?.length || 0} (review rhythm manually before locking)
          </div>
        ) : (
          <div className="text-[11px] text-[var(--cc-muted)]">
            {beatAnalysis?.reason || 'Upload an audio or video source to compute estimated tempo markers.'}
          </div>
        )}
      </div>

      {/* Supported Ducking Profiles */}
      <div className="space-y-2">
        <div className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
          Supported Ducking &amp; Loudness Profiles (EBU R128 + sidechaincompress)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {DUCKING_PROFILES.map((p) => (
            <div
              key={p.id}
              className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1 text-[11px]"
            >
              <div className="font-medium text-[var(--cc-text)]">{p.label}</div>
              <div className="text-[var(--cc-muted)]">{p.note}</div>
              <button
                type="button"
                onClick={() => onSendPromptToComposer(`Use ${p.id} audio ducking profile and normalize loudness to EBU R128.`)}
                className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer"
              >
                Propose via Composer
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
