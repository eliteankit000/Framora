import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  Film,
  GitBranch,
  History,
  Layers,
  Lock,
  Music2,
  Plus,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Wand2,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateStoryboardStudioPayload } from '../schema';

const QA_TONE: Record<string, string> = {
  PASS: 'border-emerald-500/40 text-emerald-400',
  WARNING: 'border-amber-500/40 text-amber-300',
  NEEDS_REVISION: 'border-amber-500/50 text-amber-300',
  BLOCKED: 'border-rose-500/60 text-rose-400',
};

const NODE_STATE_TONE: Record<string, string> = {
  completed: 'border-emerald-500/40 text-emerald-300',
  cached: 'border-cyan-500/40 text-cyan-300',
  ready: 'border-amber-500/40 text-amber-300',
  running: 'border-[var(--cc-accent)] text-[var(--cc-accent)]',
  invalidated: 'border-rose-500/50 text-rose-300',
  failed: 'border-rose-500/70 text-rose-400',
  pending: 'border-[var(--cc-border)] text-[var(--cc-muted)]',
};

const CAMERA_MOVES = ['static', 'pan_left', 'pan_right', 'zoom_in', 'zoom_out', 'dolly_push', 'handheld'] as const;
const TRANSITIONS = ['cut', 'crossfade', 'slide', 'dissolve', 'whip_pan'] as const;

export const CreateStoryboardStudioArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateStoryboardStudioPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [activeTab, setActiveTab] = useState<'scenes' | 'graph' | 'history'>('scenes');
  const [patchInput, setPatchInput] = useState('');
  const [patchSceneIndex, setPatchSceneIndex] = useState<string>('');
  const [showAddScene, setShowAddScene] = useState(false);
  const [newSceneTitle, setNewSceneTitle] = useState('');
  const [newSceneNarration, setNewSceneNarration] = useState('');
  const [newSceneDuration, setNewSceneDuration] = useState(5);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    durationSec: number;
    cameraMove: (typeof CAMERA_MOVES)[number];
    transition: (typeof TRANSITIONS)[number];
    musicCue: string;
  }>({
    durationSec: 5,
    cameraMove: 'static',
    transition: 'cut',
    musicCue: '',
  });
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const flatScenes = useMemo(
    () => payload.sequences.flatMap((q) => q.scenes),
    [payload.sequences],
  );

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const approvedCount = flatScenes.filter((s) => s.approved).length;
  const lockedCount = flatScenes.filter((s) => s.locked).length;

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Film size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-storyboard-studio-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={
        payload.storyboardId
          ? `${flatScenes.length} scenes · ${payload.totalDurationSec.toFixed(1)}s · Rev #${payload.revisionNumber} · ${payload.aspectRatio} · ${lockedCount} locked`
          : 'Generate structured Sequence -> Scene -> Shot storyboard from script & visual style'
      }
      headerBadges={
        <>
          <span className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${QA_TONE[payload.qaStatus] || QA_TONE.WARNING}`}>
            QA {payload.qaStatus}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${
              payload.approvalStatus === 'approved'
                ? 'border-emerald-500/40 text-emerald-400'
                : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
            }`}
          >
            {payload.approvalStatus === 'approved' ? 'Plan Approved' : 'Draft'}
          </span>
          {payload.graph && (
            <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] font-mono text-[10px] text-[var(--cc-muted)]">
              DAG {payload.graph.totalNodes} nodes
            </span>
          )}
        </>
      }
    >
      {() => (
        <div className="space-y-3 text-xs">
          {/* Prerequisite & Plan Hash Status Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={payload.prerequisites.hasScript ? 'text-emerald-400' : 'text-amber-300'}>
                {payload.prerequisites.hasScript ? '✓ Script' : '○ Script optional'}
              </span>
              <span className={payload.prerequisites.hasVoiceover ? 'text-emerald-400' : 'text-[var(--cc-muted)]'}>
                {payload.prerequisites.hasVoiceover ? '✓ Voiceover timings' : '○ Estimated pacing'}
              </span>
              <span className={payload.prerequisites.hasVisualStyle ? 'text-emerald-400' : 'text-[var(--cc-muted)]'}>
                {payload.prerequisites.hasVisualStyle ? '✓ Visual style' : '○ Default style preset'}
              </span>
              {payload.planHash && (
                <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                  Hash {payload.planHash.slice(0, 10)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {(['scenes', 'graph', 'history'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`rounded-[7px] px-2.5 py-1 text-[11px] font-medium transition ${
                    activeTab === tab
                      ? 'bg-[var(--cc-accent)] text-[#09090b]'
                      : 'border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                  }`}
                >
                  {tab === 'scenes'
                    ? `Scenes (${flatScenes.length})`
                    : tab === 'graph'
                      ? `DAG (${payload.graph?.totalNodes ?? 0})`
                      : `Diff & Revs (${payload.revisions.length})`}
                </button>
              ))}
            </div>
          </div>

          {payload.qaIssues.length > 0 && (
            <div className="rounded-[10px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <div className="mb-1 flex items-center gap-1.5 font-medium">
                <AlertTriangle size={13} />
                Storyboard QA Checks ({payload.qaIssues.length})
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {payload.qaIssues.map((iss, idx) => (
                  <li key={idx}>{iss}</li>
                ))}
              </ul>
            </div>
          )}

          {/* SCENES TAB */}
          {activeTab === 'scenes' && (
            <div className="space-y-3">
              {payload.storyboardId && (
                <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-surface)] p-2">
                  <Wand2 size={13} className="shrink-0 text-[var(--cc-accent)]" />
                  <input
                    type="text"
                    value={patchInput}
                    onChange={(e) => setPatchInput(e.target.value)}
                    placeholder="Patch storyboard in natural language (e.g. 'Make Scene 2 zoom_in and 4s')..."
                    className="min-w-[200px] flex-1 rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2.5 py-1.5 text-[11px] text-[var(--cc-text)] outline-none focus:border-[var(--cc-accent)]"
                  />
                  <select
                    value={patchSceneIndex}
                    onChange={(e) => setPatchSceneIndex(e.target.value)}
                    className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2 py-1.5 text-[11px] text-[var(--cc-text)]"
                  >
                    <option value="">Auto scene</option>
                    {flatScenes.map((s) => (
                      <option key={s.id} value={String(s.order)}>
                        Scene {s.order}{s.locked ? ' (Locked)' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!onAction || patchInput.trim().length < 2 || busyKey === 'patch'}
                    onClick={() =>
                      runBusy('patch', async () => {
                        await onAction?.('create_storyboard_composer_patch', {
                          storyboardId: payload.storyboardId!,
                          instruction: patchInput.trim(),
                          sceneIndex: patchSceneIndex ? Number(patchSceneIndex) : null,
                          apply: true,
                        });
                        setPatchInput('');
                      })
                    }
                    className="rounded-[7px] bg-[var(--cc-accent)] px-2.5 py-1.5 text-[11px] font-medium text-[#09090b] disabled:opacity-50"
                  >
                    {busyKey === 'patch' ? 'Patching…' : 'Apply AI Patch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddScene((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--cc-border)] px-2 py-1.5 text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]"
                  >
                    <Plus size={12} /> Add Scene
                  </button>
                </div>
              )}

              {showAddScene && payload.storyboardId && (
                <div className="space-y-2 rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={newSceneTitle}
                      onChange={(e) => setNewSceneTitle(e.target.value)}
                      placeholder="New scene title"
                      className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2.5 py-1.5 text-[11px] text-[var(--cc-text)] sm:col-span-2"
                    />
                    <input
                      type="number"
                      min={1.5}
                      max={120}
                      step={0.5}
                      value={newSceneDuration}
                      onChange={(e) => setNewSceneDuration(Number(e.target.value) || 5)}
                      className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2.5 py-1.5 text-[11px] text-[var(--cc-text)]"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={newSceneNarration}
                    onChange={(e) => setNewSceneNarration(e.target.value)}
                    placeholder="Optional narration / voice line for this scene"
                    className="w-full rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2.5 py-1.5 text-[11px] text-[var(--cc-text)]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddScene(false)}
                      className="rounded-[7px] border border-[var(--cc-border)] px-2.5 py-1 text-[11px] text-[var(--cc-muted)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!newSceneTitle.trim() || busyKey === 'add_scene'}
                      onClick={() =>
                        runBusy('add_scene', async () => {
                          await onAction?.('create_storyboard_mutate_scene', {
                            storyboardId: payload.storyboardId!,
                            op: 'add_scene',
                            title: newSceneTitle.trim(),
                            narrationText: newSceneNarration.trim(),
                            durationSec: newSceneDuration,
                          });
                          setNewSceneTitle('');
                          setNewSceneNarration('');
                          setShowAddScene(false);
                        })
                      }
                      className="rounded-[7px] bg-[var(--cc-accent)] px-2.5 py-1 text-[11px] font-medium text-[#09090b] disabled:opacity-50"
                    >
                      Save New Scene
                    </button>
                  </div>
                </div>
              )}

              {payload.sequences.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-[var(--cc-border)] px-4 py-5 text-center text-[var(--cc-muted)]">
                  No storyboard compiled yet. Click <span className="text-[var(--cc-text)]">Generate Storyboard</span> below to create a grounded Sequence -&gt; Scene -&gt; Shot plan.
                </div>
              ) : (
                <div className="space-y-3">
                  {payload.sequences.map((seq) => (
                    <div
                      key={seq.id}
                      className="space-y-2 rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5"
                    >
                      <div className="flex items-center justify-between text-[11px] font-medium text-[var(--cc-muted)]">
                        <span className="inline-flex items-center gap-1.5">
                          <Layers size={12} className="text-[var(--cc-accent)]" />
                          {seq.title}
                        </span>
                        <span>{seq.scenes.length} scene(s)</span>
                      </div>

                      <div className="space-y-2">
                        {seq.scenes.map((scn, sIdx) => {
                          const nextScene = seq.scenes[sIdx + 1] ?? null;
                          const isEditing = editingSceneId === scn.id;
                          return (
                            <div
                              key={scn.id}
                              className={`rounded-[9px] border p-2.5 transition ${
                                scn.locked
                                  ? 'border-amber-500/40 bg-[#14110c]'
                                  : scn.approved
                                    ? 'border-emerald-500/35 bg-[#0e1511]'
                                    : 'border-[var(--cc-border)] bg-[var(--cc-surface)]'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="rounded-[6px] bg-[var(--cc-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cc-accent)]">
                                    S{scn.order}
                                  </span>
                                  <span className="font-medium text-[var(--cc-text)]">{scn.title}</span>
                                  <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                                    {scn.durationSec.toFixed(1)}s · {scn.transition}
                                  </span>
                                </div>

                                {payload.storyboardId && (
                                  <div className="flex flex-wrap items-center gap-1">
                                    <button
                                      type="button"
                                      title={scn.locked ? 'Unlock scene' : 'Lock scene against edits'}
                                      disabled={!onAction || Boolean(busyKey)}
                                      onClick={() =>
                                        runBusy(`lock-${scn.id}`, () =>
                                          onAction?.('create_storyboard_toggle_lock', {
                                            storyboardId: payload.storyboardId!,
                                            sceneId: scn.id,
                                            locked: !scn.locked,
                                          }),
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 text-[10px] ${
                                        scn.locked
                                          ? 'border-amber-500/50 text-amber-300'
                                          : 'border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                                      }`}
                                    >
                                      {scn.locked ? <Lock size={10} /> : <Unlock size={10} />}
                                      {scn.locked ? 'Locked' : 'Lock'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!onAction || Boolean(busyKey)}
                                      onClick={() =>
                                        runBusy(`approve-${scn.id}`, () =>
                                          onAction?.('create_storyboard_approve_scene', {
                                            storyboardId: payload.storyboardId!,
                                            sceneId: scn.id,
                                            approved: !scn.approved,
                                          }),
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 text-[10px] ${
                                        scn.approved
                                          ? 'border-emerald-500/50 text-emerald-300'
                                          : 'border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                                      }`}
                                    >
                                      <CheckCircle2 size={10} />
                                      {scn.approved ? 'Approved' : 'Approve'}
                                    </button>
                                    {!scn.locked && (
                                      <>
                                        <button
                                          type="button"
                                          title="Move up"
                                          disabled={sIdx === 0 || Boolean(busyKey)}
                                          onClick={() =>
                                            runBusy(`up-${scn.id}`, () =>
                                              onAction?.('create_storyboard_mutate_scene', {
                                                storyboardId: payload.storyboardId!,
                                                op: 'reorder_scene',
                                                sceneId: scn.id,
                                                direction: 'up',
                                              }),
                                            )
                                          }
                                          className="rounded-[6px] border border-[var(--cc-border)] p-1 text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-35"
                                        >
                                          <ArrowUp size={10} />
                                        </button>
                                        <button
                                          type="button"
                                          title="Move down"
                                          disabled={sIdx === seq.scenes.length - 1 || Boolean(busyKey)}
                                          onClick={() =>
                                            runBusy(`down-${scn.id}`, () =>
                                              onAction?.('create_storyboard_mutate_scene', {
                                                storyboardId: payload.storyboardId!,
                                                op: 'reorder_scene',
                                                sceneId: scn.id,
                                                direction: 'down',
                                              }),
                                            )
                                          }
                                          className="rounded-[6px] border border-[var(--cc-border)] p-1 text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-35"
                                        >
                                          <ArrowDown size={10} />
                                        </button>
                                        <button
                                          type="button"
                                          title="Split scene"
                                          disabled={Boolean(busyKey)}
                                          onClick={() =>
                                            runBusy(`split-${scn.id}`, () =>
                                              onAction?.('create_storyboard_mutate_scene', {
                                                storyboardId: payload.storyboardId!,
                                                op: 'split_scene',
                                                sceneId: scn.id,
                                              }),
                                            )
                                          }
                                          className="rounded-[6px] border border-[var(--cc-border)] p-1 text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                                        >
                                          <Scissors size={10} />
                                        </button>
                                        {nextScene && !nextScene.locked && (
                                          <button
                                            type="button"
                                            title="Merge with next scene"
                                            disabled={Boolean(busyKey)}
                                            onClick={() =>
                                              runBusy(`merge-${scn.id}`, () =>
                                                onAction?.('create_storyboard_mutate_scene', {
                                                  storyboardId: payload.storyboardId!,
                                                  op: 'merge_scenes',
                                                  sceneId: scn.id,
                                                  targetSceneId: nextScene.id,
                                                }),
                                              )
                                            }
                                            className="rounded-[6px] border border-[var(--cc-border)] px-1.5 py-0.5 text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                                          >
                                            Merge
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (isEditing) {
                                              setEditingSceneId(null);
                                            } else {
                                              setEditingSceneId(scn.id);
                                              setEditDraft({
                                                durationSec: scn.durationSec,
                                                cameraMove:
                                                  (CAMERA_MOVES.find((m) => m === scn.shots[0]?.cameraMove) ?? 'static'),
                                                transition:
                                                  (TRANSITIONS.find((t) => t === scn.transition) ?? 'cut'),
                                                musicCue: scn.musicCue || '',
                                              });
                                            }
                                          }}
                                          className="rounded-[6px] border border-[var(--cc-border)] px-1.5 py-0.5 text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                                        >
                                          {isEditing ? 'Close' : 'Edit'}
                                        </button>
                                        <button
                                          type="button"
                                          title="Delete scene"
                                          disabled={flatScenes.length <= 1 || Boolean(busyKey)}
                                          onClick={() =>
                                            runBusy(`del-${scn.id}`, () =>
                                              onAction?.('create_storyboard_mutate_scene', {
                                                storyboardId: payload.storyboardId!,
                                                op: 'delete_scene',
                                                sceneId: scn.id,
                                              }),
                                            )
                                          }
                                          className="rounded-[6px] border border-[var(--cc-border)] p-1 text-rose-400/80 hover:border-rose-500/50 disabled:opacity-35"
                                        >
                                          <Trash2 size={10} />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>

                              {scn.narrationText && (
                                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--cc-text)]/90">
                                  &ldquo;{scn.narrationText}&rdquo;
                                </p>
                              )}

                              {scn.shots.length > 0 && (
                                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                  {scn.shots.map((sh) => (
                                    <div
                                      key={sh.id}
                                      className="rounded-[7px] border border-[var(--cc-border)]/70 bg-[var(--cc-panel)] px-2 py-1.5 text-[10px]"
                                    >
                                      <div className="flex items-center justify-between gap-1 font-medium text-[var(--cc-text)]">
                                        <span className="inline-flex items-center gap-1">
                                          <Camera size={10} className="text-[var(--cc-accent)]" />
                                          {sh.title}
                                        </span>
                                        <span className="font-mono text-[var(--cc-muted)]">
                                          {sh.cameraMove} · {sh.durationSec.toFixed(1)}s
                                        </span>
                                      </div>
                                      <p className="mt-0.5 text-[var(--cc-muted)]">{sh.visualDescription}</p>
                                    </div>
                                  ))}
                                </div>
                              )}

                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-[var(--cc-muted)]">
                                <span className="inline-flex items-center gap-1">
                                  <Music2 size={10} /> {scn.musicCue || 'Adaptive bed'}
                                </span>
                                {scn.soundEffectCues.length > 0 && (
                                  <span>SFX: {scn.soundEffectCues.join(', ')}</span>
                                )}
                                {scn.characterIds.length > 0 && (
                                  <span>Chars: {scn.characterIds.length}</span>
                                )}
                                {scn.assetIds.length > 0 && (
                                  <span>Assets: {scn.assetIds.length}</span>
                                )}
                              </div>

                              {isEditing && payload.storyboardId && (
                                <div className="mt-2 grid grid-cols-2 gap-2 rounded-[8px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2 sm:grid-cols-4">
                                  <label className="text-[10px] text-[var(--cc-muted)]">
                                    Duration (s)
                                    <input
                                      type="number"
                                      min={1.5}
                                      max={120}
                                      step={0.5}
                                      value={editDraft.durationSec}
                                      onChange={(e) =>
                                        setEditDraft((d) => ({ ...d, durationSec: Number(e.target.value) || 5 }))
                                      }
                                      className="mt-0.5 w-full rounded-[6px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
                                    />
                                  </label>
                                  <label className="text-[10px] text-[var(--cc-muted)]">
                                    Camera Move
                                    <select
                                      value={editDraft.cameraMove}
                                      onChange={(e) =>
                                        setEditDraft((d) => ({ ...d, cameraMove: e.target.value as any }))
                                      }
                                      className="mt-0.5 w-full rounded-[6px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
                                    >
                                      {CAMERA_MOVES.map((m) => (
                                        <option key={m} value={m}>{m}</option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="text-[10px] text-[var(--cc-muted)]">
                                    Transition
                                    <select
                                      value={editDraft.transition}
                                      onChange={(e) =>
                                        setEditDraft((d) => ({ ...d, transition: e.target.value as any }))
                                      }
                                      className="mt-0.5 w-full rounded-[6px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
                                    >
                                      {TRANSITIONS.map((t) => (
                                        <option key={t} value={t}>{t}</option>
                                      ))}
                                    </select>
                                  </label>
                                  <div className="flex items-end">
                                    <button
                                      type="button"
                                      disabled={Boolean(busyKey)}
                                      onClick={() =>
                                        runBusy(`save-${scn.id}`, async () => {
                                          await onAction?.('create_storyboard_mutate_scene', {
                                            storyboardId: payload.storyboardId!,
                                            op: 'update_scene',
                                            sceneId: scn.id,
                                            durationSec: editDraft.durationSec,
                                            cameraMove: editDraft.cameraMove,
                                            transition: editDraft.transition,
                                            musicCue: editDraft.musicCue,
                                          });
                                          setEditingSceneId(null);
                                        })
                                      }
                                      className="w-full rounded-[6px] bg-[var(--cc-accent)] px-2 py-1 text-[11px] font-medium text-[#09090b]"
                                    >
                                      Save Scene
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* PRODUCTION GRAPH DAG TAB */}
          {activeTab === 'graph' && (
            <div className="space-y-2.5">
              {!payload.graph ? (
                <div className="rounded-[10px] border border-dashed border-[var(--cc-border)] px-4 py-5 text-center text-[var(--cc-muted)]">
                  Production Graph has not been compiled yet. Click <span className="text-[var(--cc-text)]">Compile Production Graph</span> below to generate the 11-node deterministic DAG.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-3 py-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[var(--cc-text)]">
                      <GitBranch size={12} className="text-[var(--cc-accent)]" />
                      Graph {payload.graph.graphHash.slice(0, 12)} · {payload.graph.executionLevels.length} parallel waves
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        runBusy('reset-failed', () =>
                          onAction?.('create_graph_invalidate_nodes', {
                            graphId: payload.graph!.id,
                            nodeIdsCsv: '',
                            resetFailedOnly: true,
                          }),
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--cc-border)] px-2 py-1 text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                    >
                      <RefreshCw size={10} /> Reset Failed Nodes
                    </button>
                  </div>

                  <div className="space-y-2">
                    {payload.graph.executionLevels.map((wave, lvlIdx) => (
                      <div key={lvlIdx} className="rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2">
                        <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--cc-muted)]">
                          Execution Wave {lvlIdx} (Bounded Parallel)
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                          {wave.map((nid) => {
                            const node = payload.graph!.nodes.find((n) => n.id === nid);
                            if (!node) return null;
                            return (
                              <div
                                key={node.id}
                                className="flex flex-col justify-between rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] p-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <div className="text-[11px] font-medium text-[var(--cc-text)]">{node.label}</div>
                                    <div className="font-mono text-[10px] text-[var(--cc-muted)]">{node.type}</div>
                                  </div>
                                  <span className={`rounded-[5px] border px-1.5 py-0.5 font-mono text-[9px] ${NODE_STATE_TONE[node.state] || NODE_STATE_TONE.pending}`}>
                                    {node.cacheHit ? 'cached' : node.state}
                                  </span>
                                </div>
                                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--cc-muted)]">
                                  <span>Deps: {node.dependsOn.length}</span>
                                  <button
                                    type="button"
                                    disabled={Boolean(busyKey)}
                                    onClick={() =>
                                      runBusy(`inv-${node.id}`, () =>
                                        onAction?.('create_graph_invalidate_nodes', {
                                          graphId: payload.graph!.id,
                                          nodeIdsCsv: node.id,
                                          resetFailedOnly: false,
                                        }),
                                      )
                                    }
                                    className="text-[10px] text-[var(--cc-muted)] underline hover:text-[var(--cc-accent)]"
                                  >
                                    Invalidate
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* DIFF & REVISIONS TAB */}
          {activeTab === 'history' && (
            <div className="space-y-2.5">
              {payload.diffFromPrevious.length > 0 && (
                <div className="rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5">
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--cc-text)]">
                    Diff vs Previous Revision
                  </div>
                  <div className="space-y-1">
                    {payload.diffFromPrevious.map((d, idx) => (
                      <div key={idx} className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--cc-text)]">
                          <span className="mr-1.5 font-mono text-[10px] uppercase text-[var(--cc-accent)]">
                            {d.kind}
                          </span>
                          {d.sceneTitle}
                        </span>
                        <span className="text-[10px] text-[var(--cc-muted)]">{d.summary}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                {payload.revisions.map((r) => (
                  <div
                    key={r.revisionNumber}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2.5 py-2 text-[11px]"
                  >
                    <div>
                      <span className="font-mono text-[var(--cc-accent)]">Rev #{r.revisionNumber}</span>
                      <span className="mx-1.5 text-[var(--cc-muted)]">· {r.editSource} ·</span>
                      <span className="text-[var(--cc-text)]">{r.changeSummary || 'Updated storyboard'}</span>
                    </div>
                    {payload.storyboardId && r.revisionNumber !== payload.revisionNumber && (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          runBusy(`restore-${r.revisionNumber}`, () =>
                            onAction?.('create_storyboard_restore_revision', {
                              storyboardId: payload.storyboardId!,
                              revisionNumber: r.revisionNumber,
                            }),
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--cc-border)] px-2 py-1 text-[10px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]"
                      >
                        <History size={10} /> Restore
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Footer */}
          {payload.actions && payload.actions.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cc-border)] pt-2.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--cc-muted)]">
                <ShieldCheck size={12} className="text-emerald-400" />
                {approvedCount}/{flatScenes.length} scenes approved · {lockedCount} locked
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {payload.actions.map((act, idx) => (
                  <button
                    key={`${act.actionId}-${idx}`}
                    type="button"
                    disabled={act.disabled || Boolean(busyKey)}
                    onClick={() =>
                      runBusy(`act-${act.actionId}-${idx}`, () =>
                        onAction?.(act.actionId, act.params),
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
                      act.variant === 'primary'
                        ? 'bg-[var(--cc-accent)] text-[#09090b] hover:brightness-110'
                        : act.variant === 'secondary'
                          ? 'border border-[var(--cc-accent)]/50 text-[var(--cc-accent)] hover:bg-[var(--cc-accent)]/10'
                          : 'border border-[var(--cc-border)] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/50'
                    }`}
                  >
                    <Sparkles size={11} />
                    {act.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
