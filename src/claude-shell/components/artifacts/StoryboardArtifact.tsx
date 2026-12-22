import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clapperboard,
  Copy,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import { createStudioApi } from '../../../lib/create-mode-api';
import { editStudioApi } from '../../../lib/edit-mode-api';
import type { StoryboardArtifact, StoryboardSceneItem } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const StoryboardArtifactView: React.FC<{
  artifact: StoryboardArtifact;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  onRequestPrompt?: (prompt: string) => void;
  onActionCompleted?: (title: string, detail: string) => void;
  defaultExpanded?: boolean;
}> = ({
  artifact,
  createController,
  editController,
  onRequestPrompt,
  onActionCompleted,
  defaultExpanded = false,
}) => {
  const isEdit = artifact.data.domain === 'edit';
  const liveHier = isEdit
    ? editController?.storyboardHierarchy
    : createController?.storyboardHierarchy;
  const activeSbId = isEdit
    ? editController?.sbData?.storyboard?.id || artifact.data.storyboardId
    : createController?.activeStoryboard?.id || artifact.data.storyboardId;
  const liveRevNum = isEdit
    ? Number(editController?.activeStoryboardRev?.revision_number ?? artifact.data.revisionNumber ?? 1)
    : Number(createController?.activeStoryboardRev?.revision_number ?? artifact.data.revisionNumber ?? 1);
  const sbStatus = isEdit
    ? String(editController?.sbData?.storyboard?.status ?? artifact.data.status ?? 'draft')
    : String(createController?.activeStoryboard?.status ?? artifact.data.status ?? 'draft');

  const extractScenes = (): StoryboardSceneItem[] => {
    if (liveHier?.sequences?.length) {
      const flat: StoryboardSceneItem[] = [];
      let cursor = 0;
      for (const seq of liveHier.sequences) {
        for (const sc of seq.scenes || []) {
          const d = Number(sc.durationSec || 5);
          flat.push({
            id: String(sc.id || `sc-${flat.length + 1}`),
            sceneNumber: flat.length + 1,
            title: String(sc.title || `Scene ${flat.length + 1}`),
            durationSec: d,
            startSec: cursor,
            endSec: cursor + d,
            visualPrompt: sc.visualDescription || sc.visualPrompt || sc.purpose || '',
            narration: sc.narration || sc.narrationText || '',
            cameraDirection: sc.cameraDirection || 'Static',
            transition: sc.transition || 'Cut',
            assetRefId: sc.assetRefId ?? null,
          });
          cursor += d;
        }
      }
      if (flat.length > 0) return flat;
    }
    return artifact.data.scenes;
  };

  const serverScenes = extractScenes();
  const [scenes, setScenes] = useState<StoryboardSceneItem[]>(serverScenes);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setScenes(extractScenes());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSbId, liveRevNum, artifact.id]);

  const dirty = JSON.stringify(scenes) !== JSON.stringify(serverScenes);

  const renumber = (list: StoryboardSceneItem[]) => {
    let cursor = 0;
    return list.map((s, idx) => {
      const dur = Math.max(1, Number(s.durationSec) || 4);
      const item: StoryboardSceneItem = {
        ...s,
        sceneNumber: idx + 1,
        durationSec: dur,
        startSec: cursor,
        endSec: cursor + dur,
      };
      cursor += dur;
      return item;
    });
  };

  const handleMove = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= scenes.length) return;
    const copy = [...scenes];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    setScenes(renumber(copy));
    setSelectedIdx(nextIdx);
  };

  const handleDuplicate = (idx: number) => {
    const src = scenes[idx];
    if (!src) return;
    const copy = [...scenes];
    copy.splice(idx + 1, 0, {
      ...src,
      id: `sc-${Date.now()}-${idx}`,
      title: `${src.title} (Copy)`,
    });
    setScenes(renumber(copy));
    setSelectedIdx(idx + 1);
  };

  const handleRemove = (idx: number) => {
    if (scenes.length <= 1) return;
    const copy = scenes.filter((_, i) => i !== idx);
    setScenes(renumber(copy));
    setSelectedIdx(Math.max(0, Math.min(selectedIdx, copy.length - 1)));
  };

  const handleAddScene = () => {
    const copy = [
      ...scenes,
      {
        id: `sc-${Date.now()}`,
        sceneNumber: scenes.length + 1,
        title: `Scene ${scenes.length + 1}`,
        durationSec: 4,
        visualPrompt: 'Describe scene visual framing and motion',
        cameraDirection: 'Smooth push',
        transition: 'Cut',
      },
    ];
    setScenes(renumber(copy));
    setSelectedIdx(copy.length - 1);
  };

  const handleSaveRevision = async () => {
    setSaving(true);
    try {
      const nextHierarchy = {
        ...(liveHier || {}),
        sequences: [
          {
            id: liveHier?.sequences?.[0]?.id || 'seq-main',
            title: liveHier?.sequences?.[0]?.title || 'Main Sequence',
            scenes: scenes.map((s) => ({
              id: s.id,
              title: s.title,
              durationSec: s.durationSec,
              visualDescription: s.visualPrompt || '',
              narration: s.narration || '',
              cameraDirection: s.cameraDirection || 'Static',
              transition: s.transition || 'Cut',
            })),
          },
        ],
      };
      if (isEdit) {
        await editStudioApi.updateStoryboard(artifact.projectId, {
          hierarchy: nextHierarchy,
          changeSummary: `Updated ${scenes.length} storyboard scenes in chat`,
        });
        await editController?.refresh();
      } else if (activeSbId) {
        await createStudioApi.updateStoryboard(activeSbId, {
          hierarchy: nextHierarchy,
          editSource: 'manual_edit',
          changeSummary: `Updated ${scenes.length} storyboard scenes in chat`,
        });
        await createController?.refresh();
      }
      onActionCompleted?.('Storyboard revision saved', `Saved Rev v${liveRevNum + 1} (${scenes.length} scenes)`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      defaultExpanded={defaultExpanded}
      icon={<Clapperboard size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`v${liveRevNum} · ${scenes.length} scenes · ${sbStatus}`}
      badgeTone={sbStatus === 'approved' || sbStatus === 'locked' ? 'success' : 'accent'}
      onRefresh={() => (isEdit ? editController?.refresh() : createController?.refresh())}
      refreshing={Boolean(isEdit ? editController?.loading : createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {scenes.map((s) => `${s.sceneNumber}. ${s.title} (${s.durationSec}s)`).join(' → ')}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
            <div className="flex items-center gap-1.5 flex-wrap">
              {!isEdit && createController && (
                <button
                  type="button"
                  data-testid="artifact-sb-generate-btn"
                  disabled={saving || createController.busyAction === 'gen-storyboard'}
                  onClick={() => void createController.generateStoryboard()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/12 text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] disabled:opacity-45 cursor-pointer"
                >
                  <Sparkles size={11} />
                  <span>{scenes.length === 0 ? 'Generate Storyboard' : 'Regenerate'}</span>
                </button>
              )}
              <button
                type="button"
                data-testid="artifact-sb-add-scene-btn"
                onClick={handleAddScene}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
              >
                <Plus size={11} />
                <span>Add Scene</span>
              </button>
              {dirty && (
                <button
                  type="button"
                  onClick={() => setScenes(serverScenes)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                >
                  <Undo2 size={11} />
                  <span>Reset Draft</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                data-testid="artifact-sb-save-btn"
                disabled={!dirty || (!isEdit && !activeSbId) || saving}
                onClick={() => void handleSaveRevision()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/15 text-[11px] font-medium text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
              >
                {saving && <Loader2 size={11} className="animate-spin" />}
                <span>Save Revision</span>
              </button>

              {(isEdit ? editController : createController) && (
                <button
                  type="button"
                  data-testid="artifact-sb-approve-btn"
                  disabled={saving || !activeSbId}
                  onClick={() =>
                    void (isEdit
                      ? editController?.compileAndApproveManifest()
                      : createController?.approveStoryboardAndCompile())
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] font-medium text-white disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: 'var(--cc-accent)' }}
                >
                  <Check size={11} />
                  <span>{isEdit ? 'Approve Manifest' : 'Approve Storyboard'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {scenes.map((sc, idx) => {
              const selected = selectedIdx === idx;
              return (
                <div
                  key={sc.id}
                  onClick={() => setSelectedIdx(idx)}
                  className={`p-2.5 rounded-md border transition-colors space-y-2 ${
                    selected
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-sidebar)]'
                      : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-accent)] shrink-0">
                        S{idx + 1}
                      </span>
                      <input
                        type="text"
                        aria-label={`Scene ${idx + 1} title`}
                        value={sc.title}
                        onChange={(e) => {
                          const v = e.target.value;
                          setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, title: v } : it)));
                        }}
                        className="flex-1 min-w-0 bg-transparent text-[12px] font-semibold text-[var(--cc-text)] focus:outline-none border-b border-transparent focus:border-[var(--cc-accent)]"
                      />
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMove(idx, -1);
                        }}
                        disabled={idx === 0}
                        title="Move scene up"
                        className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMove(idx, 1);
                        }}
                        disabled={idx === scenes.length - 1}
                        title="Move scene down"
                        className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDuplicate(idx);
                        }}
                        title="Duplicate scene"
                        className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                      >
                        <Copy size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemove(idx);
                        }}
                        disabled={scenes.length <= 1}
                        title="Remove scene"
                        className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>

                  <textarea
                    aria-label={`Scene ${idx + 1} visual direction`}
                    value={sc.visualPrompt || ''}
                    rows={2}
                    onChange={(e) => {
                      const v = e.target.value;
                      setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, visualPrompt: v } : it)));
                    }}
                    className="w-full px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[11px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1 text-[var(--cc-muted)]">
                        <span>Dur:</span>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={sc.durationSec}
                          onChange={(e) => {
                            const next = Number(e.target.value) || 4;
                            setScenes((prev) => renumber(prev.map((it, i) => (i === idx ? { ...it, durationSec: next } : it))));
                          }}
                          className="w-12 px-1 py-0.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] font-mono text-[10.5px] text-[var(--cc-text)]"
                        />
                        <span>s</span>
                      </label>
                      <input
                        type="text"
                        aria-label={`Scene ${idx + 1} camera`}
                        value={sc.cameraDirection || ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, cameraDirection: v } : it)));
                        }}
                        placeholder="Camera motion"
                        className="w-28 px-1.5 py-0.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] text-[10.5px] text-[var(--cc-text)]"
                      />
                    </div>
                    {onRequestPrompt && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRequestPrompt(`Make scene ${idx + 1} ("${sc.title}") more dynamic and visually striking.`);
                        }}
                        className="inline-flex items-center gap-1 text-[var(--cc-accent)] hover:underline cursor-pointer"
                      >
                        <Sparkles size={10} />
                        <span>Direct in chat</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
