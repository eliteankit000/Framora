import React, { useState } from 'react';
import { Archive, Check, FileText, Plus, Sparkles, Target } from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateCampaignBriefPayload } from '../schema';

export const CreateCampaignBriefArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateCampaignBriefPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const active = payload.campaigns[0] ?? null;

  const [title, setTitle] = useState(
    active?.title || payload.selectedIdeaTitle || 'New Video Campaign',
  );
  const [objective, setObjective] = useState(active?.objective || '');
  const [niche, setNiche] = useState(active?.niche || '');
  const [targetAudience, setTargetAudience] = useState(active?.targetAudience || '');
  const [primaryPlatform, setPrimaryPlatform] = useState(active?.primaryPlatform || 'youtube_shorts');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1' | '4:5'>(
    active?.aspectRatio || '9:16',
  );
  const [language, setLanguage] = useState(active?.language || 'en');
  const [durationTargetSec, setDurationTargetSec] = useState(active?.durationTargetSec || 60);
  const [writingDirection, setWritingDirection] = useState(active?.writingDirection || '');
  const [busyKey, setBusyKey] = useState<string | null>(null);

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
      icon={<Target size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      headerBadges={
        <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
          CAMPAIGN BRIEF
        </span>
      }
      summaryLine={
        active
          ? `${active.title} · ${active.primaryPlatform} · ${active.aspectRatio} · ${active.durationTargetSec}s`
          : 'Configure audience, platform target, aspect ratio & creative direction'
      }
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {payload.selectedIdeaTitle && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 px-2.5 py-1.5 flex items-center gap-2 text-[11px]">
              <Target size={12} style={{ color: 'var(--cc-accent)' }} />
              <span className="text-[var(--cc-muted)]">Selected Idea:</span>
              <span className="font-medium text-[var(--cc-text)] truncate">{payload.selectedIdeaTitle}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Campaign / Video brief title"
              className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
            />
            <input
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Niche or category"
              className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
            />
            <input
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              placeholder="Target audience"
              className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
            />
            <div className="flex items-center gap-2">
              <select
                aria-label="Primary platform"
                value={primaryPlatform}
                onChange={(e) => setPrimaryPlatform(e.target.value)}
                className="flex-1 px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
              >
                <option value="youtube_shorts">YouTube Shorts</option>
                <option value="youtube">YouTube</option>
                <option value="instagram_reels">Instagram Reels</option>
                <option value="tiktok">TikTok</option>
                <option value="linkedin">LinkedIn</option>
              </select>
              <select
                aria-label="Aspect ratio"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as any)}
                className="px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[var(--cc-text)] outline-none"
              >
                <option value="9:16">9:16</option>
                <option value="16:9">16:9</option>
                <option value="1:1">1:1</option>
                <option value="4:5">4:5</option>
              </select>
              <input
                type="number"
                min={10}
                max={3600}
                value={durationTargetSec}
                onChange={(e) => setDurationTargetSec(Math.max(10, Number(e.target.value) || 60))}
                aria-label="Duration target seconds"
                className="w-16 px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[var(--cc-text)] outline-none"
              />
            </div>
          </div>

          <textarea
            rows={2}
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="Campaign objective, key message & CTA..."
            className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none resize-none"
          />

          <input
            type="text"
            value={writingDirection}
            onChange={(e) => setWritingDirection(e.target.value)}
            placeholder="Writing & tone direction (e.g. educational_explainer, crisp technical)"
            className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            {active ? (
              <button
                type="button"
                disabled={busyKey === 'upd-camp'}
                onClick={() =>
                  runAct('upd-camp', 'create_campaign_update', {
                    campaignId: active.id,
                    projectId: payload.projectId ?? null,
                    title: title.trim() || active.title,
                    objective,
                    niche,
                    targetAudience,
                    primaryPlatform,
                    aspectRatio,
                    language,
                    writingDirection,
                    durationTargetSec,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 cursor-pointer"
              >
                <Check size={12} />
                <span>{busyKey === 'upd-camp' ? 'Saving...' : 'Update Brief'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busyKey === 'new-camp'}
                onClick={() =>
                  runAct('new-camp', 'create_save_campaign', {
                    projectId: payload.projectId ?? null,
                    title: title.trim() || 'New Video Campaign',
                    objective,
                    niche,
                    targetAudience,
                    platform: primaryPlatform,
                    aspectRatio,
                    language,
                    writingDirection,
                    durationTargetSec,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 cursor-pointer"
              >
                <Plus size={12} />
                <span>{busyKey === 'new-camp' ? 'Creating...' : 'Create Brief'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                runAct('camp-rsh', 'create_run_research', {
                  projectId: payload.projectId ?? null,
                  topic: `${title} ${niche}`.trim(),
                  niche: niche || undefined,
                  platform: primaryPlatform,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
            >
              <Sparkles size={11} />
              <span>Run Brief Research</span>
            </button>
            <button
              type="button"
              onClick={() =>
                runAct('camp-scr', 'create_generate_script', {
                  projectId: payload.projectId ?? null,
                  topic: `${title}${objective ? ` — ${objective}` : ''}`,
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
            >
              <FileText size={11} />
              <span>Draft Script</span>
            </button>
            {active && active.status !== 'archived' && (
              <button
                type="button"
                onClick={() =>
                  runAct('arc-camp', 'create_campaign_update', {
                    campaignId: active.id,
                    status: 'archived',
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] border border-[var(--cc-border)] text-[var(--cc-muted)] cursor-pointer ml-auto"
              >
                <Archive size={11} />
                <span>Archive</span>
              </button>
            )}
          </div>
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
