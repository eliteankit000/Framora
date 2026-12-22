import React, { useMemo, useState } from 'react';
import { Check, Clock, Feather, Layers, ShieldAlert, Sparkles } from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateWritingStylePayload } from '../schema';

export const CreateWritingStyleArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateWritingStylePayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const activeProfile = payload.profiles[0] ?? null;

  const [selectedBaseId, setSelectedBaseId] = useState(
    activeProfile?.baseStyle || payload.catalog[0]?.id || 'educational_explainer',
  );
  const [hybridIds, setHybridIds] = useState<string[]>(activeProfile?.hybridComponents || []);
  const [isHybridMode, setIsHybridMode] = useState(Boolean(activeProfile?.isHybrid));
  const [profileName, setProfileName] = useState(activeProfile?.name || 'Custom Narrative Style');
  const [customDirection, setCustomDirection] = useState(activeProfile?.customDirection || '');
  const [referenceText, setReferenceText] = useState('');
  const [language, setLanguage] = useState(payload.calibration.language || 'en');
  const [durationSec, setDurationSec] = useState(payload.calibration.targetDurationSec || 60);
  const [customWordCount, setCustomWordCount] = useState<string>('');
  const [pauseIntensity, setPauseIntensity] = useState<'tight' | 'balanced' | 'dramatic'>('balanced');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const selectedStyleMeta = payload.catalog.find((c) => c.id === selectedBaseId) ?? payload.catalog[0];

  const liveWpm = useMemo(() => {
    const l = language.toLowerCase();
    let wpm = l === 'hi' ? 120 : l === 'hinglish' ? 130 : 140;
    if (pauseIntensity === 'dramatic') wpm -= 12;
    else if (pauseIntensity === 'tight') wpm += 10;
    if (/investigative|cinematic/i.test(selectedBaseId)) wpm -= 5;
    return Math.max(95, Math.min(180, wpm));
  }, [language, pauseIntensity, selectedBaseId]);

  const liveTargetWords = useMemo(() => {
    const cw = Number.parseInt(customWordCount, 10);
    if (Number.isFinite(cw) && cw >= 10) return cw;
    return Math.max(20, Math.round((durationSec / 60) * liveWpm));
  }, [customWordCount, durationSec, liveWpm]);

  const liveEstMinutes = useMemo(() => (liveTargetWords / liveWpm).toFixed(2), [liveTargetWords, liveWpm]);

  const toggleHybridStyle = (id: string) => {
    setHybridIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-3), id],
    );
  };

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
      icon={<Feather size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      headerBadges={
        <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
          WRITING STYLE & DURATION
        </span>
      }
      summaryLine={`${selectedStyleMeta?.name || selectedBaseId} · ${liveTargetWords}w @ ${liveWpm} WPM (~${durationSec}s)`}
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {/* Curated 14-Style Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-medium text-[var(--cc-text)] flex items-center gap-1.5">
                <Feather size={12} style={{ color: 'var(--cc-accent)' }} />
                <span>Recommended Writing Styles ({payload.catalog.length})</span>
              </div>
              <button
                type="button"
                onClick={() => setIsHybridMode((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] border cursor-pointer ${
                  isHybridMode
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                    : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                }`}
              >
                <Layers size={10} />
                <span>{isHybridMode ? 'Hybrid Blend ON' : 'Single / Hybrid'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto claude-scroll pr-1">
              {payload.catalog.map((st) => {
                const isSelected = selectedBaseId === st.id;
                const inHybrid = hybridIds.includes(st.id);
                return (
                  <div
                    key={st.id}
                    className={`rounded-md border p-2 space-y-1 transition-colors ${
                      isSelected
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/10'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBaseId(st.id);
                          setProfileName(st.name);
                          if (isHybridMode) toggleHybridStyle(st.id);
                        }}
                        className="text-left font-medium text-[11.5px] text-[var(--cc-text)] hover:text-[var(--cc-accent)] cursor-pointer truncate"
                      >
                        {st.name}
                      </button>
                      {isHybridMode && (
                        <button
                          type="button"
                          onClick={() => toggleHybridStyle(st.id)}
                          className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] border cursor-pointer ${
                            inHybrid
                              ? 'border-[var(--cc-accent)] text-[var(--cc-accent)]'
                              : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                          }`}
                        >
                          {inHybrid ? 'In Blend' : '+ Blend'}
                        </button>
                      )}
                    </div>
                    <div className="text-[10.5px] text-[var(--cc-muted)] leading-snug">{st.explanation}</div>
                    <div className="text-[10px] font-mono text-[var(--cc-muted)] truncate">
                      Tone: {st.toneDescription} · e.g. &ldquo;{st.exampleHook}&rdquo;
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reference Style Extraction & Custom Direction */}
          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-[var(--cc-text)]">
                Do you have a script or narration whose writing style you like?
              </span>
              <span className="text-[10px] font-mono text-emerald-400">Structure only · zero copying</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Style profile name"
                className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] outline-none"
              />
              <input
                type="text"
                value={customDirection}
                onChange={(e) => setCustomDirection(e.target.value)}
                placeholder="Custom mix (e.g. Suspense with crisp facts, no filler)"
                className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] outline-none"
              />
            </div>

            <textarea
              rows={2}
              value={referenceText}
              onChange={(e) => setReferenceText(e.target.value)}
              placeholder="Optional: paste reference narration sample to analyze hook structure, cadence & transitions without copying wording..."
              className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] outline-none resize-none"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyKey === 'save-ws'}
                onClick={() =>
                  runAct('save-ws', 'create_select_writing_style', {
                    projectId: payload.projectId ?? null,
                    name: profileName.trim() || selectedStyleMeta?.name || 'Custom Style',
                    baseStyle: selectedBaseId,
                    isHybrid: isHybridMode && hybridIds.length >= 2,
                    hybridComponents: isHybridMode ? hybridIds : [],
                    customDirection,
                    referenceText: referenceText.trim() || undefined,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 cursor-pointer"
              >
                <Check size={12} />
                <span>{busyKey === 'save-ws' ? 'Analyzing & Saving...' : 'Save & Use Writing Style'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  runAct('draft-scr', 'create_generate_script', {
                    projectId: payload.projectId ?? null,
                    topic: `${selectedStyleMeta?.name || 'Script'} · ${customDirection || 'calibrated draft'}`.slice(0, 140),
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
              >
                <Sparkles size={11} />
                <span>Draft Script With Style</span>
              </button>
            </div>

            {activeProfile?.analysisSummary && (
              <div className="pt-1.5 border-t border-[var(--cc-border)] text-[10.5px] text-[var(--cc-muted)] space-y-0.5">
                <div>
                  <span className="text-[var(--cc-text)] font-medium">Latest Extracted Cadence:</span>{' '}
                  {activeProfile.analysisSummary.hookStructure} · {activeProfile.analysisSummary.sentenceLengthProfile} · Pacing {activeProfile.analysisSummary.pacing}
                </div>
                {activeProfile.analysisSummary.qaWarnings?.map((w, i) => (
                  <div key={i} className="flex items-center gap-1 text-amber-400">
                    <ShieldAlert size={10} />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Duration & WPM Calibration Controls */}
          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium text-[11.5px] text-[var(--cc-text)]">
                <Clock size={12} style={{ color: 'var(--cc-accent)' }} />
                <span>Script Length & Spoken Duration Calibration</span>
              </div>
              <span className="font-mono text-[10.5px] text-[var(--cc-muted)]">
                {liveTargetWords} words ÷ {liveWpm} WPM ≈ {liveEstMinutes} min
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {payload.durationPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setDurationSec(p.seconds);
                    setCustomWordCount('');
                  }}
                  className={`px-2 py-0.5 rounded-full font-mono text-[10px] border cursor-pointer ${
                    durationSec === p.seconds && !customWordCount
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                  }`}
                >
                  {p.id}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Narration language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] outline-none"
              >
                <option value="en">English (140 WPM base)</option>
                <option value="hi">Hindi (120 WPM base)</option>
                <option value="hinglish">Hinglish (130 WPM base)</option>
              </select>
              <select
                aria-label="Pause intensity"
                value={pauseIntensity}
                onChange={(e) => setPauseIntensity(e.target.value as any)}
                className="px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] outline-none"
              >
                <option value="tight">Tight Pacing (+10 WPM)</option>
                <option value="balanced">Balanced Pauses</option>
                <option value="dramatic">Dramatic Pauses (-12 WPM)</option>
              </select>
              <input
                type="number"
                min={10}
                max={30000}
                value={customWordCount}
                onChange={(e) => setCustomWordCount(e.target.value)}
                placeholder="Custom word target"
                className="w-36 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] outline-none"
              />
              <button
                type="button"
                disabled={busyKey === 'cal-dur'}
                onClick={() =>
                  runAct('cal-dur', 'create_calibrate_duration', {
                    projectId: payload.projectId ?? null,
                    language,
                    targetDurationSec: customWordCount ? undefined : durationSec,
                    targetWordCount: customWordCount ? Number(customWordCount) : undefined,
                    narrationStyle: selectedBaseId,
                    pauseIntensity,
                  })
                }
                className="px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border-strong)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
              >
                Calibrate Target
              </button>
            </div>

            <div className="text-[10.5px] text-[var(--cc-muted)]">
              {payload.calibration.disclaimer}
              {payload.calibration.measuredAudioSec != null && payload.calibration.measuredAudioSec > 0 && (
                <span className="ml-1.5 font-mono text-emerald-400">
                  Measured audio duration: {payload.calibration.measuredAudioSec.toFixed(1)}s vs {durationSec}s target.
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
