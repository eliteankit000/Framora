import React, { useState } from 'react';
import { Check, Film, FolderOpen, Plus } from 'lucide-react';
import type { ProjectPickerPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

const ASPECT_RATIO_OPTIONS: Array<'9:16' | '16:9' | '1:1' | '4:5'> = ['9:16', '16:9', '1:1', '4:5'];

export const ProjectPickerArtifactView: React.FC<GenerativeArtifactViewProps<ProjectPickerPayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const [title, setTitle] = useState(() => payload.suggestedTitle || '');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1' | '4:5'>(
    payload.suggestedAspectRatio || '9:16',
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const handleSelectProject = async (projectId: string) => {
    if (!onAction || busyKey) return;
    setBusyKey(`sel:${projectId}`);
    try {
      await onAction('select_edit_project', { projectId });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAction || busyKey) return;
    const trimmed = title.trim() || 'New Edit Project';
    setBusyKey('create');
    try {
      await onAction('create_edit_project', {
        title: trimmed,
        aspectRatio,
        targetDurationSec: 30,
      });
      setTitle('');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<FolderOpen size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="edit-project-picker-artifact"
      summaryLine={
        payload.activeProjectId
          ? `Active project bound · ${payload.projects.length} project(s) available`
          : `No active project bound · choose an existing project or create one below`
      }
      headerBadges={
        <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-muted)]">
          {payload.projects.length} projects
        </span>
      }
    >
      {() => (
      <div className="p-3 space-y-3">
        {payload.projects.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
              Your Edit Projects
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {payload.projects.map((p) => {
                const isActive = p.id === payload.activeProjectId;
                const isBusy = busyKey === `sel:${p.id}`;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`project-picker-item-${p.id}`}
                    disabled={Boolean(busyKey)}
                    onClick={() => void handleSelectProject(p.id)}
                    className={`w-full min-h-[44px] sm:min-h-0 px-3 py-2 rounded-md border text-left transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-between gap-2 ${
                      isActive
                        ? 'border-[var(--cc-accent)]/70 bg-[var(--cc-accent)]/10 text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 hover:border-[var(--cc-border-strong)] text-[var(--cc-text)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Film size={12} className="shrink-0 text-[var(--cc-muted)]" />
                        <span className="text-[12px] font-medium truncate">{p.title}</span>
                      </div>
                      <div className="text-[10.5px] font-mono text-[var(--cc-muted)] mt-0.5 truncate">
                        {p.aspectRatio} · {p.mediaCount} media ({p.analyzedMediaCount} inspected) · {p.currentStage}
                      </div>
                    </div>
                    {isActive ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--cc-accent)]/20 text-[var(--cc-accent)] shrink-0">
                        <Check size={10} />
                        Active
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-muted)] shrink-0">
                        {isBusy ? 'Switching...' : 'Select'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => void handleCreateProject(e)}
          data-testid="project-picker-create-form"
          className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-2"
        >
          <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
            Create New Edit Project
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              data-testid="project-picker-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Project title (e.g. Launch Reel Cut)"
              aria-label="New Edit Project title"
              maxLength={120}
              className="flex-1 min-w-0 min-h-[36px] px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)] placeholder-[var(--cc-muted)] focus:outline-none focus:border-[var(--cc-accent)]"
            />
            <select
              data-testid="project-picker-ratio-select"
              aria-label="Target aspect ratio"
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1' | '4:5')}
              className="min-h-[36px] px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] font-mono text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
            >
              {ASPECT_RATIO_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <button
              type="submit"
              data-testid="project-picker-create-btn"
              disabled={Boolean(busyKey)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-control text-[12px] font-medium text-white cursor-pointer disabled:opacity-55 shrink-0"
              style={{ backgroundColor: 'var(--cc-accent)' }}
            >
              <Plus size={13} />
              <span>{busyKey === 'create' ? 'Creating...' : 'Create Project'}</span>
            </button>
          </div>
        </form>
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
