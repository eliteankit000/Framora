import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Film,
  History,
  Layers,
  Lock,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateVisualProfilePayload } from '../schema';

const QA_TONE: Record<string, string> = {
  PASS: 'border-emerald-500/40 text-emerald-400',
  WARNING: 'border-amber-500/40 text-amber-300',
  NEEDS_REVISION: 'border-amber-500/50 text-amber-300',
  BLOCKED: 'border-rose-500/60 text-rose-400',
};

export const CreateVisualProfileArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateVisualProfilePayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [selectedProfileId, setSelectedProfileId] = useState<string>(payload.profiles[0]?.id || '');
  const activeProfile = useMemo(
    () => payload.profiles.find((p) => p.id === selectedProfileId) ?? payload.profiles[0] ?? null,
    [payload.profiles, selectedProfileId],
  );

  const [newName, setNewName] = useState('Brand Visual Direction');
  const [newDesc, setNewDesc] = useState('');
  const [mode, setMode] = useState<'faithful' | 'enhanced_cinematic' | 'original_framora'>(
    activeProfile?.applicationMode || 'enhanced_cinematic',
  );
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>(
    payload.referenceAssets.filter((r) => r.rightsConfirmed).slice(0, 3).map((r) => r.id),
  );
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  const [selectedReId, setSelectedReId] = useState<string>(payload.reStyleCandidates[0]?.id || '');
  const [reRightsConfirmed, setReRightsConfirmed] = useState(false);

  const [shotSecEdit, setShotSecEdit] = useState<number>(activeProfile?.shotDurationTargetSec ?? 3.2);
  const [descEdit, setDescEdit] = useState<string>(activeProfile?.description || '');
  const [answersDraft, setAnswersDraft] = useState<Record<string, string>>({});
  const [showRevisions, setShowRevisions] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const toggleRefAsset = (assetId: string) => {
    setSelectedRefIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId],
    );
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Palette size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-visual-profile-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={
        activeProfile
          ? `${activeProfile.name} · v${activeProfile.version} · ${activeProfile.applicationMode} · ${activeProfile.isApproved ? 'Approved' : 'Draft'}`
          : 'Analyze reference videos/images/audio or bridge an RE style profile'
      }
      headerBadges={
        <>
          {activeProfile && (
            <span className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${QA_TONE[activeProfile.qaStatus] || QA_TONE.WARNING}`}>
              QA {activeProfile.qaStatus}
            </span>
          )}
          <span
            className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${
              activeProfile?.isApproved
                ? 'border-emerald-500/40 text-emerald-400'
                : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
            }`}
          >
            {activeProfile?.isApproved ? 'Locked Approved' : 'Draft'}
          </span>
        </>
      }
    >
      {() => (
      <div className="space-y-3 text-xs text-[var(--cc-text)]">
        {/* Copyright boundary notice */}
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-bg)]/80 px-3 py-2 flex items-start gap-2">
          <ShieldCheck size={14} className="shrink-0 mt-0.5 text-[var(--cc-accent)]" />
          <div className="text-[11px] text-[var(--cc-muted)] leading-relaxed">
            {payload.copyrightSafeguard}
          </div>
        </div>

        {/* Existing profiles switcher */}
        {payload.profiles.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {payload.profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedProfileId(p.id);
                  setShotSecEdit(p.shotDurationTargetSec);
                  setDescEdit(p.description);
                  setMode(p.applicationMode);
                }}
                className={`px-2.5 py-1 rounded-md border text-[11px] transition-colors ${
                  activeProfile?.id === p.id
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                    : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                }`}
              >
                {p.name} · v{p.version} {p.isApproved ? '✓' : ''}
              </button>
            ))}
          </div>
        )}

        {/* Active profile forensic summary & editable direction */}
        {activeProfile && (
          <div className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-surface)] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye size={13} className="text-[var(--cc-accent)]" />
                <span className="font-medium text-[var(--cc-text)]">{activeProfile.name}</span>
                <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                  Confidence {(activeProfile.confidence * 100).toFixed(0)}% · {activeProfile.contentHash.slice(0, 10)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {activeProfile.revisions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowRevisions((v) => !v)}
                    className="px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] flex items-center gap-1"
                  >
                    <History size={11} /> History ({activeProfile.revisions.length})
                  </button>
                )}
                <button
                  type="button"
                  disabled={!onAction || !activeProfile.rightsConfirmed || busyKey === 'approve-vis'}
                  onClick={() =>
                    runBusy('approve-vis', async () => {
                      await onAction?.('create_visual_approve', {
                        profileId: activeProfile.id,
                        contentHash: activeProfile.contentHash,
                      });
                    })
                  }
                  className="px-2.5 py-1 rounded border border-[var(--cc-accent)] bg-[var(--cc-accent)] text-[#080808] font-medium text-[11px] disabled:opacity-45 flex items-center gap-1"
                >
                  <Lock size={11} />
                  {activeProfile.isApproved ? 'Approved' : 'Approve Profile Hash'}
                </button>
              </div>
            </div>

            {/* Color Palette Swatches */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider text-[var(--cc-muted)]">Palette</span>
              {activeProfile.palette.map((hex, i) => (
                <div
                  key={`${hex}-${i}`}
                  className="flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px]"
                >
                  <span className="w-3 h-3 rounded-sm border border-white/10" style={{ backgroundColor: hex }} />
                  <span>{hex}</span>
                </div>
              ))}
            </div>

            {/* Extracted camera / transition / typography / sound specs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-2">
                <div className="text-[10px] text-[var(--cc-muted)]">Camera & Pacing</div>
                <div className="font-medium mt-0.5">{activeProfile.shotDurationTargetSec}s / shot · {activeProfile.motionTempo}</div>
                <div className="text-[10px] text-[var(--cc-muted)] truncate">{activeProfile.allowedMoves.join(', ')}</div>
              </div>
              <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-2">
                <div className="text-[10px] text-[var(--cc-muted)]">Transitions</div>
                <div className="font-medium mt-0.5">{activeProfile.transitionPrimary} ({activeProfile.transitionDurationSec}s)</div>
                <div className="text-[10px] text-[var(--cc-muted)] truncate">{activeProfile.contrastProfile}</div>
              </div>
              <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-2">
                <div className="text-[10px] text-[var(--cc-muted)]">Typography Rules</div>
                <div className="font-medium mt-0.5">{activeProfile.typographyFontStyle}</div>
                <div className="text-[10px] text-[var(--cc-muted)]">{activeProfile.typographyPosition}</div>
              </div>
              <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-2">
                <div className="text-[10px] text-[var(--cc-muted)]">Sound Direction</div>
                <div className="font-medium mt-0.5">{activeProfile.targetLufs} LUFS{activeProfile.estimatedBpm ? ` · ${activeProfile.estimatedBpm} BPM` : ''}</div>
                <div className="text-[10px] text-[var(--cc-muted)] truncate">{activeProfile.soundMood}</div>
              </div>
            </div>

            {/* QA Issues */}
            {activeProfile.qaIssues.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 px-2.5 py-2 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-300">
                  <AlertTriangle size={12} /> Reference QA Findings
                </div>
                {activeProfile.qaIssues.map((iss, idx) => (
                  <div key={idx} className="text-[11px] text-amber-200/90">• {iss}</div>
                ))}
              </div>
            )}

            {/* Unresolved Questions inline resolution */}
            {activeProfile.unresolvedQuestions.length > 0 && (
              <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-bg)] p-2.5 space-y-2">
                <div className="text-[11px] font-medium text-[var(--cc-text)]">Unresolved Direction Questions</div>
                {activeProfile.unresolvedQuestions.map((uq) => (
                  <div key={uq.id} className="space-y-1">
                    <div className="text-[11px] text-[var(--cc-muted)]">[{uq.domain}] {uq.question}</div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={answersDraft[uq.id] ?? uq.answer ?? ''}
                        onChange={(e) => setAnswersDraft((p) => ({ ...p, [uq.id]: e.target.value }))}
                        placeholder="Specify your direction or answer..."
                        className="flex-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
                      />
                      <button
                        type="button"
                        disabled={!onAction || !(answersDraft[uq.id] || '').trim() || busyKey === `ans-${uq.id}`}
                        onClick={() =>
                          runBusy(`ans-${uq.id}`, async () => {
                            await onAction?.('create_visual_update_profile', {
                              profileId: activeProfile.id,
                              resolvedQuestionId: uq.id,
                              resolvedQuestionAnswer: (answersDraft[uq.id] || '').trim(),
                              changeSummary: `Resolved ${uq.domain} direction question`,
                            });
                          })
                        }
                        className="px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] text-[10px] hover:border-[var(--cc-accent)]"
                      >
                        Save Answer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Inline Quick Rule Tuning */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-[var(--cc-muted)]">Target Shot Duration (sec)</label>
                <input
                  type="number"
                  step="0.2"
                  min="0.5"
                  max="20"
                  value={shotSecEdit}
                  onChange={(e) => setShotSecEdit(Number(e.target.value || 3.2))}
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px]"
                />
              </div>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <label className="text-[10px] text-[var(--cc-muted)]">Editable Visual Direction Note</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={descEdit}
                    onChange={(e) => setDescEdit(e.target.value)}
                    className="flex-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px]"
                  />
                  <button
                    type="button"
                    disabled={!onAction || busyKey === 'save-vis-edit'}
                    onClick={() =>
                      runBusy('save-vis-edit', async () => {
                        await onAction?.('create_visual_update_profile', {
                          profileId: activeProfile.id,
                          applicationMode: mode,
                          description: descEdit,
                          shotDurationTargetSec: shotSecEdit,
                          changeSummary: 'Edited visual rules in Visual Profile Studio',
                        });
                      })
                    }
                    className="px-2.5 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] hover:border-[var(--cc-accent)]"
                  >
                    Save New Rev
                  </button>
                </div>
              </div>
            </div>

            {/* Revision history & restore */}
            {showRevisions && activeProfile.revisions.length > 0 && (
              <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-bg)] p-2 space-y-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--cc-muted)]">Revisions</div>
                {activeProfile.revisions.map((rv) => (
                  <div key={rv.id} className="flex items-center justify-between text-[11px] border-t border-[var(--cc-border)]/50 pt-1">
                    <div>
                      <span className="font-mono text-[var(--cc-accent)]">Rev #{rv.revisionNumber}</span>{' '}
                      <span className="text-[var(--cc-muted)]">[{rv.editSource}]</span> {rv.changeSummary}
                    </div>
                    <button
                      type="button"
                      disabled={!onAction || busyKey === `restore-${rv.revisionNumber}`}
                      onClick={() =>
                        runBusy(`restore-${rv.revisionNumber}`, async () => {
                          await onAction?.('create_visual_restore_revision', {
                            profileId: activeProfile.id,
                            revisionNumber: rv.revisionNumber,
                          });
                        })
                      }
                      className="px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] hover:border-[var(--cc-accent)]"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Analyze new visual references OR bridge from RE style */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Multi-Reference Analysis Intake */}
          <div className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
              <Film size={13} className="text-[var(--cc-accent)]" />
              Analyze Uploaded References (Video / Image / Audio)
            </div>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Profile name..."
              className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2.5 py-1 text-[11px]"
            />
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Describe creative visual mood, lighting, pacing, or reference goal..."
              className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2.5 py-1 text-[11px]"
            />
            <div className="flex flex-wrap gap-1.5">
              {payload.modes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={m.description}
                  onClick={() => setMode(m.id)}
                  className={`px-2 py-1 rounded border text-[10px] ${
                    mode === m.id
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {payload.referenceAssets.length > 0 && (
              <div className="max-h-24 overflow-y-auto space-y-1 rounded border border-[var(--cc-border)] bg-[var(--cc-bg)] p-2">
                {payload.referenceAssets.map((ra) => (
                  <label key={ra.id} className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
                    <span className="flex items-center gap-1.5 truncate">
                      <input
                        type="checkbox"
                        checked={selectedRefIds.includes(ra.id)}
                        onChange={() => toggleRefAsset(ra.id)}
                      />
                      <span className="truncate">{ra.originalName}</span>
                    </span>
                    <span className="font-mono text-[10px] text-[var(--cc-muted)]">{ra.category}</span>
                  </label>
                ))}
              </div>
            )}
            <label className="flex items-start gap-2 text-[11px] text-[var(--cc-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>I confirm full usage rights for all selected visual/audio references (no pixel copying).</span>
            </label>
            <button
              type="button"
              disabled={!onAction || !rightsConfirmed || !newName.trim() || busyKey === 'analyze-refs'}
              onClick={() =>
                runBusy('analyze-refs', async () => {
                  await onAction?.('create_visual_analyze_refs', {
                    projectId: payload.projectId ?? null,
                    name: newName.trim(),
                    description: newDesc.trim() || null,
                    applicationMode: mode,
                    sourceAssetIdsCsv: selectedRefIds.join(','),
                    rightsConfirmed,
                  });
                })
              }
              className="w-full py-1.5 rounded-lg border border-[var(--cc-accent)] bg-[var(--cc-accent)]/20 text-[var(--cc-text)] font-medium text-[11px] hover:bg-[var(--cc-accent)] hover:text-[#080808] transition-colors disabled:opacity-45 flex items-center justify-center gap-1.5"
            >
              <Sparkles size={12} />
              Analyze References & Build Style Profile
            </button>
          </div>

          {/* Bidirectional RE Style Bridge */}
          <div className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-2.5 flex flex-col justify-between">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                <Layers size={13} className="text-[var(--cc-accent)]" />
                Bridge from Reverse Engineering Style Profile
              </div>
              <p className="text-[11px] text-[var(--cc-muted)]">
                Convert any saved FRM-051 Reverse Engineering style profile & Edit AST into a Create Mode Visual Style Profile.
              </p>
              {payload.reStyleCandidates.length > 0 ? (
                <select
                  value={selectedReId}
                  onChange={(e) => setSelectedReId(e.target.value)}
                  className="w-full rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2.5 py-1.5 text-[11px]"
                >
                  {payload.reStyleCandidates.map((rs) => (
                    <option key={rs.id} value={rs.id}>
                      {rs.name} · Rev #{rs.revisionNumber} ({rs.productionType || 'style'})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="rounded border border-dashed border-[var(--cc-border)] px-2.5 py-2 text-[11px] text-[var(--cc-muted)]">
                  No Reverse Engineering styles saved yet. Extract one in Reverse mode to import here.
                </div>
              )}
              <label className="flex items-start gap-2 text-[11px] text-[var(--cc-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={reRightsConfirmed}
                  onChange={(e) => setReRightsConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>I confirm authorization to apply this bridged style structure in Create Mode.</span>
              </label>
            </div>
            <button
              type="button"
              disabled={!onAction || !selectedReId || !reRightsConfirmed || busyKey === 'import-re'}
              onClick={() =>
                runBusy('import-re', async () => {
                  await onAction?.('create_visual_import_re_style', {
                    projectId: payload.projectId ?? null,
                    reStyleProfileId: selectedReId,
                    applicationMode: mode,
                    rightsConfirmed: reRightsConfirmed,
                  });
                })
              }
              className="w-full py-1.5 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-surface)] text-[var(--cc-text)] font-medium text-[11px] hover:border-[var(--cc-accent)] disabled:opacity-45 flex items-center justify-center gap-1.5"
            >
              <RefreshCw size={12} />
              Import RE Style into Visual Profile
            </button>
          </div>
        </div>
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
