import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  History,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateVoiceoverStudioPayload } from '../schema';

const EMOTIONS = [
  'neutral',
  'calm',
  'excited',
  'suspenseful',
  'sad',
  'confident',
  'curious',
  'serious',
  'humorous',
  'energetic',
  'dramatic',
  'custom',
] as const;

const QA_TONE: Record<string, string> = {
  PASS: 'border-emerald-500/40 text-emerald-400',
  WARNING: 'border-amber-500/40 text-amber-300',
  NEEDS_REVISION: 'border-amber-500/50 text-amber-300',
  BLOCKED: 'border-rose-500/60 text-rose-400',
};

export const CreateVoiceoverStudioArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateVoiceoverStudioPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const sess = payload.activeSession ?? null;

  const [provider, setProvider] = useState<'elevenlabs' | 'uploaded' | 'custom'>(
    (sess?.provider as any) || (payload.configured ? 'elevenlabs' : 'uploaded'),
  );
  const [selectedModelId, setSelectedModelId] = useState(
    sess?.modelId || payload.models[0]?.modelId || 'eleven_multilingual_v2',
  );
  const [selectedVoiceId, setSelectedVoiceId] = useState(
    sess?.voiceId || payload.voices[0]?.voiceId || '',
  );
  const [globalDelivery, setGlobalDelivery] = useState(sess?.globalDelivery || 'neutral');
  const [langFilter, setLangFilter] = useState('');
  const [accentFilter, setAccentFilter] = useState('');
  const [presentationFilter, setPresentationFilter] = useState('');
  const [cloningConsent, setCloningConsent] = useState(Boolean(sess?.cloningPermissionConfirmed));

  // Capability-gated voice settings
  const [speed, setSpeed] = useState<number>(sess?.settings?.speed ?? 1.0);
  const [stability, setStability] = useState<number>(sess?.settings?.stability ?? 0.5);
  const [similarityBoost, setSimilarityBoost] = useState<number>(sess?.settings?.similarityBoost ?? 0.75);
  const [styleExag, setStyleExag] = useState<number>(sess?.settings?.style ?? 0);
  const [speakerBoost, setSpeakerBoost] = useState<boolean>(sess?.settings?.speakerBoost ?? true);

  // Pronunciation dictionary
  const [dict, setDict] = useState<Array<{ term: string; spokenAs: string }>>(
    sess?.pronunciationDict ?? [],
  );
  const [newTerm, setNewTerm] = useState('');
  const [newSpokenAs, setNewSpokenAs] = useState('');

  // Segment delivery / pauses / timing overrides
  const [uploadedBySeg, setUploadedBySeg] = useState<Record<string, string>>({});
  const [editingWordSegId, setEditingWordSegId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const modelCap = useMemo(
    () => payload.models.find((m) => m.modelId === selectedModelId) ?? payload.models[0],
    [payload.models, selectedModelId],
  );

  const filteredVoices = useMemo(() => {
    return payload.voices.filter((v) => {
      if (langFilter && !v.language.toLowerCase().includes(langFilter.toLowerCase())) return false;
      if (accentFilter && !v.accent.toLowerCase().includes(accentFilter.toLowerCase())) return false;
      if (presentationFilter && !v.presentation.toLowerCase().includes(presentationFilter.toLowerCase())) return false;
      return true;
    });
  }, [payload.voices, langFilter, accentFilter, presentationFilter]);

  const selectedVoiceObj = useMemo(
    () => payload.voices.find((v) => v.voiceId === selectedVoiceId) ?? null,
    [payload.voices, selectedVoiceId],
  );

  const runAct = async (key: string, actionId: any, params: any) => {
    setBusyKey(key);
    try {
      await onAction(actionId, params);
    } finally {
      setBusyKey(null);
    }
  };

  const buildFilteredSettings = () => {
    const out: Record<string, unknown> = {};
    if (!modelCap || modelCap.supportsSpeed) out.speed = speed;
    if (!modelCap || modelCap.supportsStability) out.stability = stability;
    if (!modelCap || modelCap.supportsSimilarity) out.similarityBoost = similarityBoost;
    if (modelCap?.supportsStyle) out.style = styleExag;
    if (!modelCap || modelCap.supportsSpeakerBoost) out.speakerBoost = speakerBoost;
    return out;
  };

  const requiresConsentGate =
    provider === 'custom' || Boolean(selectedVoiceObj && selectedVoiceObj.cloningPermitted === false);

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Mic size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      headerBadges={
        <div className="flex items-center gap-1.5">
          <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
            VOICEOVER STUDIO
          </span>
          {sess && (
            <span className={`px-2 py-0.2 rounded-full font-mono text-[9.5px] border ${QA_TONE[sess.qaStatus] || ''}`}>
              {sess.qaStatus} · {sess.measuredDurationSec.toFixed(1)}s
            </span>
          )}
        </div>
      }
      summaryLine={
        sess
          ? `${sess.voiceName || sess.provider} · ${sess.modelId} · ${sess.segments.filter((s) => s.status === 'ready').length}/${sess.segments.length} segments ready`
          : payload.scriptApproved
            ? 'Configure ElevenLabs voice, delivery emotions & audio alignment'
            : 'Requires approved script revision hash before production voice synthesis'
      }
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {!payload.scriptApproved && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-amber-300">
                <AlertTriangle size={13} className="shrink-0" />
                <span>Final voiceover generation is gated until the active script revision is hash-approved.</span>
              </div>
              {payload.activeScriptId && payload.activeScriptRevisionId && (
                <button
                  type="button"
                  disabled={busyKey === 'approve-scr'}
                  onClick={() =>
                    runAct('approve-scr', 'create_approve_script', {
                      projectId: payload.projectId ?? null,
                      scriptId: payload.activeScriptId,
                      revisionId: payload.activeScriptRevisionId,
                    })
                  }
                  className="px-2.5 py-1 rounded-control border border-amber-400/50 bg-[var(--cc-card)] text-[var(--cc-text)] cursor-pointer"
                >
                  Approve Script First
                </button>
              )}
            </div>
          )}

          {!payload.configured && provider !== 'uploaded' && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 px-2.5 py-2 flex items-start gap-2 text-[11px] text-[var(--cc-muted)]">
              <AlertTriangle size={13} className="text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-[var(--cc-text)]">ElevenLabs API Key Not Configured</div>
                <div>
                  {payload.configMessage ||
                    'Configure ELEVENLABS_API_KEY for cloud voice synthesis, or switch source to Uploaded Recording below.'}
                </div>
              </div>
            </div>
          )}

          {/* Voice Source, Model Registry & Capability-Aware Settings */}
          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                <Sliders size={12} style={{ color: 'var(--cc-accent)' }} />
                <span>Voice Source & Model Capabilities</span>
              </div>
              <div className="flex items-center gap-1">
                {(['elevenlabs', 'custom', 'uploaded'] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setProvider(src)}
                    className={`px-2 py-0.5 rounded-full font-mono text-[10px] border cursor-pointer ${
                      provider === src
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                    }`}
                  >
                    {src === 'elevenlabs' ? 'ElevenLabs' : src === 'custom' ? 'Custom Clone' : 'Uploaded Audio'}
                  </button>
                ))}
              </div>
            </div>

            {requiresConsentGate && (
              <label className="flex items-center gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloningConsent}
                  onChange={(e) => setCloningConsent(e.target.checked)}
                  className="accent-[var(--cc-accent)]"
                />
                <span>
                  I confirm explicit legal voice ownership / cloning authorization for this voice source.
                </span>
              </label>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px]">
                <span className="text-[var(--cc-muted)]">Model (unsupported controls hidden automatically)</span>
                <select
                  value={selectedModelId}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  className="w-full px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
                >
                  {payload.models.map((m) => (
                    <option key={m.modelId} value={m.modelId}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[11px]">
                <span className="text-[var(--cc-muted)]">Global Delivery Emotion</span>
                <select
                  value={globalDelivery}
                  onChange={(e) => setGlobalDelivery(e.target.value)}
                  className="w-full px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
                >
                  {EMOTIONS.map((em) => (
                    <option key={em} value={em}>
                      {em}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {modelCap && (
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[var(--cc-muted)]">
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  {modelCap.supportsParagraphDelivery ? 'Paragraph delivery: ON' : 'Paragraph delivery: OFF'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  {modelCap.supportsAudioTags ? 'Audio tags: ON' : 'Audio tags: Hidden'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  {modelCap.supportsSentenceDelivery ? 'Sentence delivery: ON' : 'Sentence delivery: Hidden'}
                </span>
              </div>
            )}

            {/* Dynamic capability-aware sliders: ONLY render settings supported by the chosen model */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px] font-mono">
              {(!modelCap || modelCap.supportsSpeed) && (
                <label className="space-y-0.5">
                  <span className="text-[var(--cc-muted)]">Speed ({speed.toFixed(2)}x)</span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.2}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(Number.parseFloat(e.target.value))}
                    className="w-full accent-[var(--cc-accent)]"
                  />
                </label>
              )}
              {(!modelCap || modelCap.supportsStability) && (
                <label className="space-y-0.5">
                  <span className="text-[var(--cc-muted)]">Stability ({stability.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={stability}
                    onChange={(e) => setStability(Number.parseFloat(e.target.value))}
                    className="w-full accent-[var(--cc-accent)]"
                  />
                </label>
              )}
              {(!modelCap || modelCap.supportsSimilarity) && (
                <label className="space-y-0.5">
                  <span className="text-[var(--cc-muted)]">Similarity ({similarityBoost.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={similarityBoost}
                    onChange={(e) => setSimilarityBoost(Number.parseFloat(e.target.value))}
                    className="w-full accent-[var(--cc-accent)]"
                  />
                </label>
              )}
              {modelCap?.supportsStyle && (
                <label className="space-y-0.5">
                  <span className="text-[var(--cc-muted)]">Style ({styleExag.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={styleExag}
                    onChange={(e) => setStyleExag(Number.parseFloat(e.target.value))}
                    className="w-full accent-[var(--cc-accent)]"
                  />
                </label>
              )}
            </div>

            {(!modelCap || modelCap.supportsSpeakerBoost) && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={speakerBoost}
                  onChange={(e) => setSpeakerBoost(e.target.checked)}
                  className="accent-[var(--cc-accent)]"
                />
                <span>Speaker Boost enabled</span>
              </label>
            )}
          </div>

          {/* Voice Discovery & Audition Comparison */}
          {provider !== 'uploaded' && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--cc-text)] text-[11.5px]">
                  Voice Discovery ({filteredVoices.length})
                </span>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <input
                    type="text"
                    value={langFilter}
                    onChange={(e) => setLangFilter(e.target.value)}
                    placeholder="Language"
                    className="w-20 px-2 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] outline-none"
                  />
                  <input
                    type="text"
                    value={accentFilter}
                    onChange={(e) => setAccentFilter(e.target.value)}
                    placeholder="Accent"
                    className="w-20 px-2 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] outline-none"
                  />
                  <input
                    type="text"
                    value={presentationFilter}
                    onChange={(e) => setPresentationFilter(e.target.value)}
                    placeholder="Presentation"
                    className="w-24 px-2 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] outline-none"
                  />
                </div>
              </div>

              {filteredVoices.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto claude-scroll pr-1">
                  {filteredVoices.map((v) => {
                    const active = v.voiceId === selectedVoiceId;
                    return (
                      <div
                        key={v.voiceId}
                        className={`rounded border p-2 flex items-center justify-between gap-2 ${
                          active ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/10' : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedVoiceId(v.voiceId)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="font-medium text-[var(--cc-text)] truncate">{v.name}</div>
                          <div className="text-[10px] font-mono text-[var(--cc-muted)] truncate">
                            {v.language} · {v.accent} · {v.presentation}
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `aud-${v.voiceId}`}
                          onClick={() =>
                            runAct(`aud-${v.voiceId}`, 'create_voiceover_audition', {
                              projectId: payload.projectId ?? null,
                              voiceId: v.voiceId,
                              modelId: selectedModelId,
                              sampleText: payload.activeScriptSampleText,
                              totalScriptWordCount: payload.activeScriptWordCount,
                              settings: buildFilteredSettings(),
                            })
                          }
                          className="px-2 py-1 rounded-control border border-[var(--cc-border)] text-[10px] font-mono text-[var(--cc-text)] cursor-pointer shrink-0"
                        >
                          {busyKey === `aud-${v.voiceId}` ? '...' : 'Audition'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--cc-muted)]">
                  <span>Enter custom/authorized Voice ID:</span>
                  <input
                    type="text"
                    value={selectedVoiceId}
                    onChange={(e) => setSelectedVoiceId(e.target.value)}
                    placeholder="ElevenLabs Voice ID"
                    className="px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] outline-none font-mono"
                  />
                </div>
              )}

              {payload.lastAudition && payload.lastAudition.audioUrl && (
                <div className="rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
                    <span className="text-[var(--cc-text)]">
                      Audition Preview ({payload.lastAudition.measuredSampleSec.toFixed(1)}s · {payload.lastAudition.measuredWpm} WPM)
                    </span>
                    <span className="text-[var(--cc-accent)]">
                      Calibrated script est: ~{payload.lastAudition.calibratedScriptDurationSec.toFixed(1)}s
                    </span>
                  </div>
                  <audio controls preload="metadata" src={payload.lastAudition.audioUrl} className="w-full h-8" />
                </div>
              )}
            </div>
          )}

          {/* Pronunciation Dictionary (hidden when selected model disables pronunciation dictionary) */}
          {(!modelCap || modelCap.supportsPronunciationDict) && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--cc-text)]">
                <BookOpen size={12} style={{ color: 'var(--cc-accent)' }} />
                <span>Pronunciation Dictionary ({dict.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <input
                  type="text"
                  value={newTerm}
                  onChange={(e) => setNewTerm(e.target.value)}
                  placeholder="Written term (e.g. SiPh)"
                  className="flex-1 min-w-[120px] px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] outline-none"
                />
                <input
                  type="text"
                  value={newSpokenAs}
                  onChange={(e) => setNewSpokenAs(e.target.value)}
                  placeholder="Spoken as (e.g. sai-figh)"
                  className="flex-1 min-w-[140px] px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] outline-none"
                />
                <button
                  type="button"
                  disabled={!newTerm.trim() || !newSpokenAs.trim()}
                  onClick={() => {
                    setDict((prev) => [...prev, { term: newTerm.trim(), spokenAs: newSpokenAs.trim() }]);
                    setNewTerm('');
                    setNewSpokenAs('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                >
                  <Plus size={11} />
                  <span>Add Rule</span>
                </button>
              </div>
              {dict.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {dict.map((entry, idx) => (
                    <span
                      key={`${entry.term}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px]"
                    >
                      <span>{entry.term} -&gt; {entry.spokenAs}</span>
                      <button
                        type="button"
                        onClick={() => setDict((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[var(--cc-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Create or Save Voiceover Session Bar */}
          <div className="flex flex-wrap items-center gap-2">
            {!sess && payload.activeScriptId && payload.activeScriptRevisionId ? (
              <button
                type="button"
                disabled={busyKey === 'create-vo' || !payload.scriptApproved || (requiresConsentGate && !cloningConsent)}
                onClick={() =>
                  runAct('create-vo', 'create_voiceover_create_session', {
                    projectId: payload.projectId ?? null,
                    scriptId: payload.activeScriptId,
                    scriptRevisionId: payload.activeScriptRevisionId,
                    provider,
                    voiceId: selectedVoiceId,
                    voiceName: selectedVoiceObj?.name || selectedVoiceId || 'Narration',
                    modelId: selectedModelId,
                    settings: buildFilteredSettings(),
                    globalDelivery,
                    pronunciationDict: dict,
                    cloningPermissionConfirmed: cloningConsent,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-0 rounded-control border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[11.5px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
              >
                <Sparkles size={12} />
                <span>{busyKey === 'create-vo' ? 'Initializing...' : 'Initialize Voiceover Session'}</span>
              </button>
            ) : sess ? (
              <>
                <button
                  type="button"
                  disabled={busyKey === 'save-settings' || (requiresConsentGate && !cloningConsent)}
                  onClick={() =>
                    runAct('save-settings', 'create_voiceover_update_session', {
                      sessionId: sess.id,
                      provider,
                      voiceId: selectedVoiceId || sess.voiceId,
                      voiceName: selectedVoiceObj?.name || sess.voiceName,
                      modelId: selectedModelId,
                      cloningPermissionConfirmed: cloningConsent,
                      settings: buildFilteredSettings(),
                      globalDelivery,
                      pronunciationDict: dict,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  <span>Apply Settings & Dictionary</span>
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'synth-all'}
                  onClick={() =>
                    runAct('synth-all', 'create_voiceover_synthesize_all', {
                      sessionId: sess.id,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[11px] font-medium text-[var(--cc-text)] cursor-pointer"
                >
                  <Volume2 size={11} />
                  <span>{busyKey === 'synth-all' ? 'Synthesizing All...' : 'Synthesize All Pending'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'stitch'}
                  onClick={() =>
                    runAct('stitch', 'create_voiceover_realign_stitch', {
                      sessionId: sess.id,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  <RefreshCw size={11} />
                  <span>{busyKey === 'stitch' ? 'Stitching...' : 'Rebuild Alignment & Stitch Audio'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-muted)] cursor-pointer"
                >
                  <History size={11} />
                  <span>Versions ({sess.history.length})</span>
                </button>
              </>
            ) : null}
          </div>

          {/* Revision History & Compare */}
          {sess && showHistory && sess.history.length > 0 && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--cc-text)]">Voiceover Revision History</div>
              {sess.history.map((h) => (
                <div
                  key={h.revisionNumber}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1 text-[10.5px]"
                >
                  <span className="text-[var(--cc-text)]">
                    <strong>v{h.revisionNumber}</strong> · {h.summary} · {h.measuredDurationSec.toFixed(1)}s
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      runAct(`restore-vo-${h.revisionNumber}`, 'create_voiceover_update_session', {
                        sessionId: sess.id,
                        restoreRevisionNumber: h.revisionNumber,
                      })
                    }
                    className="px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] text-[var(--cc-accent)] cursor-pointer"
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Stitched Master Track Player & Alignment Integrity */}
          {sess && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px]">
                <span className="text-[var(--cc-text)] font-semibold">
                  Combined Narration Track · Measured {sess.measuredDurationSec.toFixed(1)}s
                </span>
                <span className="px-1.5 py-0.5 rounded border border-[var(--cc-border)] text-[var(--cc-muted)]">
                  Alignment: {sess.alignmentSource || 'pending'}
                </span>
              </div>
              {sess.combinedAudioUrl ? (
                <audio controls preload="metadata" src={sess.combinedAudioUrl} className="w-full h-9" />
              ) : (
                <div className="text-[11px] text-[var(--cc-muted)]">
                  Synthesize or assign segment audio and click Rebuild Alignment &amp; Stitch Audio to produce the combined playback track.
                </div>
              )}
              {sess.qaWarnings.length > 0 && (
                <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 space-y-1 text-[10.5px] text-amber-300">
                  {sess.qaWarnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Per-Segment Controls, Uploaded Recording Assignment & Word Timing Editor */}
          {sess && sess.segments.length > 0 && (
            <div className="space-y-2">
              {sess.segments.map((seg) => (
                <div
                  key={seg.segmentId}
                  className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] text-[var(--cc-accent)]">
                      SEG {seg.order} · {seg.status.toUpperCase()} · Est {seg.estimatedDurationSec}s / Measured{' '}
                      {seg.measuredDurationSec.toFixed(1)}s
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`Emotion segment ${seg.order}`}
                        defaultValue={seg.delivery}
                        onChange={(e) =>
                          runAct(`emo-${seg.segmentId}`, 'create_voiceover_update_session', {
                            sessionId: sess.id,
                            segmentUpdates: [{ segmentId: seg.segmentId, delivery: e.target.value }],
                          })
                        }
                        className="px-2 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-text)] outline-none"
                      >
                        {EMOTIONS.map((em) => (
                          <option key={em} value={em}>
                            {em}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        aria-label={`Pause after segment ${seg.order}`}
                        min={0}
                        max={4}
                        step={0.1}
                        defaultValue={seg.pauseAfterSec}
                        onBlur={(e) =>
                          runAct(`pause-${seg.segmentId}`, 'create_voiceover_update_session', {
                            sessionId: sess.id,
                            segmentUpdates: [
                              {
                                segmentId: seg.segmentId,
                                pauseAfterSec: Math.max(0, Math.min(4, Number.parseFloat(e.target.value) || 0)),
                              },
                            ],
                          })
                        }
                        className="w-16 px-1.5 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] font-mono text-[var(--cc-text)]"
                        title="Pause after segment (seconds)"
                      />
                    </div>
                  </div>

                  <div className="text-[11.5px] text-[var(--cc-text)] leading-relaxed">{seg.text}</div>

                  {seg.audioUrl && (
                    <audio controls preload="metadata" src={seg.audioUrl} className="w-full h-8" />
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === `synth-${seg.segmentId}`}
                      onClick={() =>
                        runAct(`synth-${seg.segmentId}`, 'create_voiceover_synthesize_segment', {
                          sessionId: sess.id,
                          segmentId: seg.segmentId,
                          delivery: seg.delivery,
                          pauseAfterSec: seg.pauseAfterSec,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-text)] cursor-pointer"
                    >
                      <Play size={10} />
                      <span>{seg.assetId ? 'Regenerate Segment' : 'Synthesize Segment'}</span>
                    </button>

                    {payload.uploadedAssets.length > 0 && (
                      <div className="flex items-center gap-1">
                        <select
                          value={uploadedBySeg[seg.segmentId] || ''}
                          onChange={(e) => setUploadedBySeg((p) => ({ ...p, [seg.segmentId]: e.target.value }))}
                          className="px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-text)]"
                        >
                          <option value="">Use uploaded audio...</option>
                          {payload.uploadedAssets.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.originalName} ({a.durationSec ? `${a.durationSec.toFixed(1)}s` : 'audio'})
                            </option>
                          ))}
                        </select>
                        {uploadedBySeg[seg.segmentId] && (
                          <button
                            type="button"
                            onClick={() =>
                              runAct(`up-${seg.segmentId}`, 'create_voiceover_synthesize_segment', {
                                sessionId: sess.id,
                                segmentId: seg.segmentId,
                                uploadedAssetId: uploadedBySeg[seg.segmentId],
                              })
                            }
                            className="px-2 py-1 rounded border border-[var(--cc-accent)] text-[10.5px] text-[var(--cc-text)] cursor-pointer"
                          >
                            Assign Upload
                          </button>
                        )}
                      </div>
                    )}

                    {seg.wordTimings.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingWordSegId((prev) => (prev === seg.segmentId ? null : seg.segmentId))
                        }
                        className="px-2 py-1 rounded border border-[var(--cc-border)] text-[10px] font-mono text-[var(--cc-muted)] cursor-pointer"
                      >
                        Word Timings ({seg.wordTimings.length}
                        {seg.wordTimings.some((w) => w.uncertain) ? ' · estimated' : ''})
                      </button>
                    )}
                  </div>

                  {editingWordSegId === seg.segmentId && (
                    <div className="rounded border border-[var(--cc-border)] bg-[var(--cc-card)] p-2 space-y-1.5">
                      <div className="text-[10px] font-mono text-[var(--cc-muted)]">
                        Word Alignment ({seg.alignmentSource || 'estimated'}) — adjust boundary timing if needed
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto claude-scroll">
                        {seg.wordTimings.slice(0, 24).map((w, wi) => (
                          <span
                            key={`${w.word}-${wi}`}
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                              w.uncertain
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                                : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-text)]'
                            }`}
                          >
                            {w.word} [{w.startSec.toFixed(2)}-{w.endSec.toFixed(2)}s]
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Hash-Locked Voiceover Approval */}
          {sess && (
            <div className="flex items-center justify-end pt-1 border-t border-[var(--cc-border)]">
              <button
                type="button"
                disabled={
                  busyKey === 'approve-vo' ||
                  sess.qaStatus === 'BLOCKED' ||
                  sess.status === 'invalidated' ||
                  sess.status === 'approved'
                }
                onClick={() =>
                  runAct('approve-vo', 'create_voiceover_approve', {
                    sessionId: sess.id,
                    contentHash: sess.contentHash,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-0 rounded-control border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[11.5px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
              >
                <CheckCircle2 size={12} />
                <span>
                  {sess.status === 'approved'
                    ? 'Voiceover Hash Approved'
                    : busyKey === 'approve-vo'
                      ? 'Approving...'
                      : 'Approve Voiceover Revision'}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
