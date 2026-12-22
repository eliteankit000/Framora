import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Mic, Sliders, Volume2 } from 'lucide-react';
import type { AudioPlayerArtifact, AudioSettingsArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const AudioPlayerArtifactView: React.FC<{
  artifact: AudioPlayerArtifact;
  createController?: CreateWorkspaceController;
  onRequestPrompt?: (prompt: string) => void;
}> = ({ artifact, createController, onRequestPrompt }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const liveSess = createController?.voiceData?.sessions?.find((s: any) => s.id === artifact.data.sessionId) ||
    createController?.voiceData?.sessions?.[0];

  const status = String(liveSess?.status ?? artifact.data.status ?? 'draft');
  const voiceName = String(liveSess?.voice_name ?? artifact.data.voiceName ?? 'Narration');
  const durationSec = Number(liveSess?.measured_duration_sec ?? artifact.data.measuredDurationSec ?? 0);
  const audioUrl = liveSess?.combined_asset_id
    ? `/api/assets/${encodeURIComponent(liveSess.combined_asset_id)}/file`
    : artifact.data.audioUrl;

  useEffect(() => {
    const el = audioRef.current;
    return () => {
      el?.pause();
    };
  }, []);

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<Volume2 size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${status} · ${durationSec.toFixed(1)}s`}
      badgeTone={status === 'approved' || status === 'ready' ? 'success' : 'neutral'}
      onRefresh={createController ? () => createController.refresh() : undefined}
      refreshing={Boolean(createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {voiceName} · {durationSec.toFixed(1)}s · {artifact.data.alignedSegmentsCount ?? 0} aligned segments
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] font-mono text-[11px]">
            <div>
              <div className="text-[10px] text-[var(--cc-muted)]">Voice</div>
              <div className="text-[var(--cc-text)] truncate">{voiceName}</div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--cc-muted)]">Duration</div>
              <div className="text-[var(--cc-text)]">{durationSec.toFixed(1)}s</div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--cc-muted)]">Status</div>
              <div className="text-[var(--cc-text)]">{status}</div>
            </div>
          </div>

          {audioUrl ? (
            <audio ref={audioRef} controls preload="metadata" src={audioUrl} className="w-full" />
          ) : (
            <div className="p-3 rounded-md border border-dashed border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)] space-y-1.5">
              <div>No synthesized or uploaded audio track generated yet.</div>
              {createController?.voiceData?.message && (
                <div className="text-amber-300 flex items-center gap-1.5 text-[11px]">
                  <AlertTriangle size={12} className="shrink-0" />
                  <span>{createController.voiceData.message}</span>
                </div>
              )}
              {onRequestPrompt && (
                <button
                  type="button"
                  onClick={() => onRequestPrompt('Align existing script timing or prepare narration track.')}
                  className="px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                >
                  Request voice alignment in chat
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};

export const AudioSettingsArtifactView: React.FC<{
  artifact: AudioSettingsArtifact;
  createController?: CreateWorkspaceController;
}> = ({ artifact, createController }) => {
  const voices =
    createController?.voiceData?.voices && createController.voiceData.voices.length > 0
      ? createController.voiceData.voices
      : artifact.data.availableVoices;
  const models =
    createController?.voiceModels && createController.voiceModels.length > 0
      ? createController.voiceModels.map((m: any) => ({ id: String(m.modelId || m.id), label: String(m.label || m.name) }))
      : artifact.data.availableModels;

  const [voiceId, setVoiceId] = useState<string>(artifact.data.selectedVoiceId || voices[0]?.voiceId || '');
  const [modelId, setModelId] = useState<string>(
    artifact.data.selectedModelId || models[0]?.id || 'eleven_multilingual_v2',
  );

  useEffect(() => {
    if (!voiceId && voices[0]?.voiceId) setVoiceId(voices[0].voiceId);
  }, [voiceId, voices]);

  const configured = Boolean(createController?.voiceData?.configured);
  const busy = createController?.busyAction === 'vo-create';

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<Sliders size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={configured ? 'Voice Provider Ready' : 'Upload / Config Needed'}
      badgeTone={configured ? 'success' : 'warn'}
      compactSummary={
        <span className="truncate block">
          Model: {modelId} · {voices.length > 0 ? `${voices.length} voices` : 'Provider awaiting API key or uploaded audio'}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {!configured && (
            <div className="p-2.5 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-300 text-[11px] flex items-start gap-2">
              <AlertTriangle size={13} className="shrink-0 mt-0.5" />
              <span>
                {createController?.voiceData?.message ||
                  'Live TTS provider is not configured. Attach your own recorded voiceover via + in the chat composer cleanly.'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--cc-muted)]">Voice Model</span>
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)]"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[var(--cc-muted)]">Voice Profile</span>
              <select
                value={voiceId}
                disabled={voices.length === 0}
                onChange={(e) => setVoiceId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)] disabled:opacity-50"
              >
                {voices.length === 0 ? (
                  <option value="">No external voices available</option>
                ) : (
                  voices.map((v: any) => (
                    <option key={v.voiceId} value={v.voiceId}>
                      {v.name} ({v.language || 'en'})
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          {createController && (
            <button
              type="button"
              disabled={!configured || !voiceId || busy}
              onClick={() => void createController.createVoiceoverSession(voiceId, modelId)}
              className="cc-btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-control text-[11.5px] disabled:opacity-45 cursor-pointer"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Mic size={12} />}
              <span>Create Voiceover Session</span>
            </button>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
