import React, { useState } from 'react';
import {
  Archive,
  Bookmark,
  Calendar,
  Check,
  Columns2,
  FileText,
  GitFork,
  Globe,
  Info,
  Search,
  Sparkles,
  ThumbsDown,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateResearchHubPayload } from '../schema';

const CATEGORY_LABEL: Record<string, string> = {
  trending_now: 'Trending Now',
  emerging_opportunity: 'Emerging',
  breakout_content: 'Breakout',
  evergreen_demand: 'Evergreen',
  original_ai_idea: 'Original AI',
};

const STATUS_FILTERS = ['ALL', 'DISCOVERED', 'SAVED', 'SELECTED', 'REJECTED', 'ARCHIVED'] as const;

export const CreateResearchHubArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateResearchHubPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [queryInput, setQueryInput] = useState(payload.latestRun?.query || '');
  const [countryInput, setCountryInput] = useState(payload.latestRun?.country || 'US');
  const [platformInput, setPlatformInput] = useState(payload.latestRun?.platform || 'youtube');
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('ALL');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [similarResult, setSimilarResult] = useState<{ ideaId: string; title: string } | null>(null);

  const runAct = async (key: string, actionId: any, params: any) => {
    setBusyKey(key);
    try {
      await onAction(actionId, params);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleCompare = (id: string) => {
    setCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev.slice(-1), id],
    );
  };

  const filteredIdeas = payload.ideas.filter((i) =>
    statusFilter === 'ALL' ? i.status !== 'ARCHIVED' : i.status === statusFilter,
  );
  const comparedIdeas = compareIds
    .map((id) => payload.ideas.find((i) => i.id === id))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Globe size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      headerBadges={
        <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
          RESEARCH & IDEA HUB
        </span>
      }
      summaryLine={
        payload.latestRun
          ? `${payload.latestRun.platform || 'youtube'} · ${payload.latestRun.country || 'global'} · ${payload.ideas.length} ranked ideas`
          : 'Discover evidence-backed video ideas without fabricated analytics'
      }
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {/* Research Filter Bar */}
          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[180px] flex items-center gap-1.5 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)]">
              <Search size={12} className="text-[var(--cc-muted)] shrink-0" />
              <input
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Topic or niche (e.g. AI Agents workflows in India)"
                className="w-full bg-transparent text-[11.5px] text-[var(--cc-text)] outline-none"
              />
            </div>
            <select
              aria-label="Research platform"
              value={platformInput}
              onChange={(e) => setPlatformInput(e.target.value)}
              className="px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] outline-none"
            >
              <option value="youtube">YouTube</option>
              <option value="youtube_shorts">YouTube Shorts</option>
              <option value="instagram_reels">Instagram Reels</option>
              <option value="tiktok">TikTok</option>
              <option value="linkedin">LinkedIn</option>
            </select>
            <input
              type="text"
              aria-label="Region country code"
              value={countryInput}
              onChange={(e) => setCountryInput(e.target.value.slice(0, 8))}
              className="w-16 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] font-mono text-[var(--cc-text)] outline-none"
              placeholder="US"
            />
            <button
              type="button"
              disabled={busyKey === 'run-rsh'}
              onClick={() =>
                runAct('run-rsh', 'create_run_research', {
                  projectId: payload.projectId ?? null,
                  topic: queryInput.trim() || 'Trending creator topics',
                  niche: queryInput.trim() || undefined,
                  platform: platformInput,
                  country: countryInput.trim() || 'US',
                })
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 disabled:opacity-45 cursor-pointer"
            >
              <Sparkles size={11} />
              <span>{busyKey === 'run-rsh' ? 'Researching...' : 'Discover'}</span>
            </button>
          </div>

          {/* Transparent Sources & Limitations */}
          {payload.latestRun && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/30 p-2 space-y-1 text-[11px] text-[var(--cc-muted)]">
              <div className="flex flex-wrap items-center gap-2">
                <Globe size={11} style={{ color: 'var(--cc-accent)' }} />
                <span className="font-medium text-[var(--cc-text)]">Sources consulted:</span>
                <span>{payload.latestRun.sourcesConsulted.join(', ') || 'Baseline niche synthesis'}</span>
              </div>
              {payload.latestRun.limitations.slice(0, 2).map((lim, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <Info size={11} className="shrink-0 mt-0.5 text-amber-400" />
                  <span>{lim}</span>
                </div>
              ))}
            </div>
          )}

          {/* Lifecycle Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {STATUS_FILTERS.map((sf) => (
                <button
                  key={sf}
                  type="button"
                  onClick={() => setStatusFilter(sf)}
                  className={`px-2 py-0.5 rounded-full font-mono text-[10px] border cursor-pointer ${
                    statusFilter === sf
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                  }`}
                >
                  {sf}
                </button>
              ))}
            </div>
            {similarResult && (
              <span className="text-[10.5px] font-mono text-[var(--cc-accent)]">
                Triggered similarity scan for &ldquo;{similarResult.title.slice(0, 32)}&rdquo;
              </span>
            )}
          </div>

          {/* Side-by-side Compare Panel */}
          {comparedIdeas.length === 2 && (
            <div className="rounded-md border border-[var(--cc-accent)]/50 bg-[var(--cc-card)] p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {comparedIdeas.map((ci) => (
                <div key={ci.id} className="space-y-1 text-[11px]">
                  <div className="font-semibold text-[var(--cc-text)] truncate">{ci.title}</div>
                  <div className="font-mono text-[10px] text-[var(--cc-muted)]">
                    Score {Math.round(ci.overallScore * 100)}% · Fit {Math.round(ci.scoreBreakdown.brandFit * 100)}% · Gap {Math.round(ci.scoreBreakdown.contentGap * 100)}% · Originality {Math.round(ci.scoreBreakdown.originality * 100)}%
                  </div>
                  <div className="text-[var(--cc-muted)]">{ci.originalAngle}</div>
                </div>
              ))}
            </div>
          )}

          {/* Ranked Ideas List */}
          <div className="space-y-2 max-h-96 overflow-y-auto claude-scroll pr-1">
            {filteredIdeas.length === 0 ? (
              <div className="rounded-md border border-[var(--cc-border)] p-3 text-[11.5px] text-[var(--cc-muted)]">
                No ideas in {statusFilter} filter yet. Click Discover above to run bounded topic research.
              </div>
            ) : (
              filteredIdeas.map((idea) => {
                const isSelected = idea.status === 'SELECTED';
                const isCompared = compareIds.includes(idea.id);
                return (
                  <div
                    key={idea.id}
                    data-testid={`research-idea-${idea.id}`}
                    className={`rounded-md border p-2.5 space-y-2 ${
                      isSelected
                        ? 'border-emerald-500/50 bg-emerald-500/5'
                        : 'border-[var(--cc-border)] bg-[var(--cc-card)]/80'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-text)]">
                            #{idea.rankOrder}
                          </span>
                          <span className="font-mono text-[10px] px-1.5 py-0.2 rounded border border-[var(--cc-border)] text-[var(--cc-muted)]">
                            {CATEGORY_LABEL[idea.trendCategory] || idea.trendCategory}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                            {idea.recommendedFormat} · {idea.estimatedDurationSec}s · Score {Math.round(idea.overallScore * 100)}%
                          </span>
                          {idea.duplicateSimilarity !== undefined && idea.duplicateSimilarity > 0.4 && (
                            <span className="font-mono text-[10px] px-1.5 py-0.2 rounded border border-amber-500/40 text-amber-300">
                              {Math.round(idea.duplicateSimilarity * 100)}% overlap
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-[var(--cc-text)]">{idea.title}</div>
                        <div className="text-[11px] text-[var(--cc-muted)]">{idea.originalAngle}</div>
                        <div className="text-[11px] text-[var(--cc-text)]/90 italic">Hook: {idea.suggestedHook}</div>
                      </div>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)] shrink-0">
                        {idea.status}
                      </span>
                    </div>

                    <div className="text-[10.5px] text-[var(--cc-muted)]">
                      {idea.scoreBreakdown.rationale}
                      {idea.calendarDate ? ` · Scheduled ${idea.calendarDate}` : ''}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--cc-border)]/70">
                      <button
                        type="button"
                        disabled={busyKey === `sel-${idea.id}`}
                        onClick={() =>
                          runAct(`sel-${idea.id}`, 'create_idea_action', {
                            ideaId: idea.id,
                            status: 'SELECTED',
                            projectId: payload.projectId ?? null,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 cursor-pointer"
                      >
                        <Check size={10} />
                        <span>{isSelected ? 'Selected' : 'Select'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `sav-${idea.id}`}
                        onClick={() =>
                          runAct(`sav-${idea.id}`, 'create_idea_action', {
                            ideaId: idea.id,
                            status: 'SAVED',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                      >
                        <Bookmark size={10} />
                        <span>Save</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `alt-${idea.id}`}
                        onClick={() =>
                          runAct(`alt-${idea.id}`, 'create_idea_alt_angle', {
                            ideaId: idea.id,
                            prompt: 'Sharper visual contrarian angle',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-text)] cursor-pointer"
                      >
                        <GitFork size={10} />
                        <span>{busyKey === `alt-${idea.id}` ? 'Re-angling...' : 'Alt Angle'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSimilarResult({ ideaId: idea.id, title: idea.title });
                          void runAct(`sim-${idea.id}`, 'create_idea_find_similar', { ideaId: idea.id });
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-text)] cursor-pointer"
                      >
                        <Search size={10} />
                        <span>Similar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleCompare(idea.id)}
                        className={`inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border cursor-pointer ${
                          isCompared ? 'border-[var(--cc-accent)] text-[var(--cc-accent)]' : 'border-[var(--cc-border)] text-[var(--cc-text)]'
                        }`}
                      >
                        <Columns2 size={10} />
                        <span>{isCompared ? 'Compared' : 'Compare'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAct(`cal-${idea.id}`, 'create_idea_schedule', {
                            ideaId: idea.id,
                            calendarDate: new Date(Date.now() + 86400_000).toISOString().slice(0, 10),
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-text)] cursor-pointer"
                      >
                        <Calendar size={10} />
                        <span>Schedule</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `scr-${idea.id}`}
                        onClick={() =>
                          runAct(`scr-${idea.id}`, 'create_idea_to_script', {
                            projectId: payload.projectId ?? null,
                            ideaId: idea.id,
                            title: idea.title,
                            angle: idea.originalAngle,
                            durationSec: idea.estimatedDurationSec,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                      >
                        <FileText size={10} />
                        <span>Write Script</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAct(`rej-${idea.id}`, 'create_idea_action', {
                            ideaId: idea.id,
                            status: 'REJECTED',
                          })
                        }
                        title="Reject idea"
                        className="inline-flex items-center gap-1 px-1.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <ThumbsDown size={10} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAct(`arc-${idea.id}`, 'create_idea_action', {
                            ideaId: idea.id,
                            status: 'ARCHIVED',
                          })
                        }
                        title="Archive idea"
                        className="inline-flex items-center gap-1 px-1.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] border border-[var(--cc-border)] text-[var(--cc-muted)] cursor-pointer"
                      >
                        <Archive size={10} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
