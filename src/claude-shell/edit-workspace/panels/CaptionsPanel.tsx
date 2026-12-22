import React, { useState } from 'react';
import { AlertTriangle, Loader2, MessageSquareText, Plus } from 'lucide-react';
import { editStudioApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface CaptionsPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const CaptionsPanel: React.FC<CaptionsPanelProps> = ({
  projectId,
  editController,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const transcripts = Array.isArray(editController.mediaData?.transcripts) ? editController.mediaData.transcripts : [];
  const videoAssets = mediaRows.filter((m: any) => String(m.detected_mime || m.mime || '').startsWith('video/') || ['raw_footage', 'voiceover'].includes(String(m.media_role || '')));

  const [assetId, setAssetId] = useState(videoAssets[0]?.asset_id || '');
  const [captionText, setCaptionText] = useState('');
  const [saving, setSaving] = useState(false);

  const handleAttach = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAsset = assetId || videoAssets[0]?.asset_id || '';
    if (!projectId || !targetAsset || !captionText.trim()) return;
    setSaving(true);
    try {
      await editStudioApi.attachTranscript(projectId, {
        assetId: targetAsset,
        fullText: captionText.trim(),
        captionText: captionText.trim(),
      });
      setCaptionText('');
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'Captions', title: 'Attached manual transcript / caption text' });
      onToast?.('Captions indexed', 'Available for moment search and safe-zone burn-in.', 'success');
    } catch (err: any) {
      onToast?.('Attach failed', err?.message || 'Unable to attach transcript', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-testid="ew-captions-panel" className="space-y-4">
      {/* Renderer capability disclosure */}
      <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[11px] text-[var(--cc-info)] space-y-0.5">
        <div className="font-medium">Caption Renderer Scope</div>
        <div>
          Current burn-in supports single-line lower-third banner PNG overlays (max 120 characters, 78% Y safe zone). Word-level kinetic highlight burn-in is not yet registered. All wording/timing changes are proposed strictly via Composer Chat.
        </div>
      </div>

      {/* Attach manual transcript / SRT / VTT */}
      <form
        onSubmit={(e) => void handleAttach(e)}
        className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-[var(--cc-text)]">Attach Transcript / SRT / VTT</div>
          <select
            aria-label="Target media asset for transcript"
            value={assetId || videoAssets[0]?.asset_id || ''}
            onChange={(e) => setAssetId(e.target.value)}
            className="h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] max-w-[240px]"
          >
            {videoAssets.length === 0 ? (
              <option value="">No video/voiceover asset yet</option>
            ) : (
              videoAssets.map((m: any) => (
                <option key={m.asset_id} value={m.asset_id}>
                  {m.original_name || m.asset_id}
                </option>
              ))
            )}
          </select>
        </div>

        <textarea
          rows={3}
          value={captionText}
          onChange={(e) => setCaptionText(e.target.value)}
          placeholder="Paste plain transcript text, SRT, or VTT cues to index searchable moments and prepare safe-zone captions…"
          className="w-full p-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)] resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSendPromptToComposer('Update captions to be concise, readable inside platform safe zones, and fix any spelling errors.')}
            className="text-[11px] text-[var(--cc-accent)] hover:underline cursor-pointer"
          >
            Propose corrections via Composer
          </button>
          <button
            type="submit"
            disabled={saving || videoAssets.length === 0 || !captionText.trim()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span>Attach Transcript</span>
          </button>
        </div>
      </form>

      {/* Existing transcripts */}
      {transcripts.length === 0 ? (
        <div className="p-5 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-1.5">
          <MessageSquareText size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
          <p className="text-[12.5px] font-medium text-[var(--cc-text)]">No transcript or caption track yet</p>
          <p className="text-[11.5px] text-[var(--cc-muted)]">
            Automatic speech-to-text requires configured provider keys (OpenAI / Whisper). Paste a transcript or SRT/VTT above anytime.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {transcripts.map((t: any, idx: number) => (
            <div
              key={t.id || idx}
              className="p-3 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1.5 text-[11.5px]"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--cc-muted)]">
                <span>Asset: {t.asset_id} · Status: {t.status || 'ready'} · Lang: {t.language || 'en'}</span>
              </div>
              {t.blocked_reason && (
                <div className="inline-flex items-center gap-1 text-[11px] text-[var(--cc-warn)]">
                  <AlertTriangle size={12} aria-hidden="true" />
                  <span>{t.blocked_reason}</span>
                </div>
              )}
              {t.full_text && (
                <pre className="whitespace-pre-wrap font-sans text-[12px] text-[var(--cc-text)] max-h-40 overflow-y-auto claude-scroll">
                  {t.full_text}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
