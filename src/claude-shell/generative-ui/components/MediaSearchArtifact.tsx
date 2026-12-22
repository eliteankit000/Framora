import React, { useState } from 'react';
import { Crosshair, Loader2, Search, Star } from 'lucide-react';
import type { MediaSearchPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

export function formatMediaSearchCopy(payload: MediaSearchPayload, title: string): string {
  const lines = [
    `# ${title}`,
    `Query: "${payload.query}" · Indexed segments: ${payload.totalIndexedSegments} · Transcripts: ${payload.totalIndexedTranscripts}`,
  ];
  for (const m of payload.matches) {
    lines.push(
      `- ${m.originalName} [${m.startSec.toFixed(1)}s–${m.endSec.toFixed(1)}s] (${m.matchSource}, score=${m.score}): ${m.matchReason}`,
    );
  }
  return lines.join('\n');
}

export const MediaSearchArtifactView: React.FC<GenerativeArtifactViewProps<MediaSearchPayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const [query, setQuery] = useState(payload.query || '');
  const [roleFilter, setRoleFilter] = useState(payload.mediaRoleFilter || '');
  const [bestOnly, setBestOnly] = useState(Boolean(payload.bestOnly));
  const [searching, setSearching] = useState(false);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAction || searching) return;
    setSearching(true);
    try {
      await onAction('search_edit_media', {
        projectId: payload.projectId,
        query: query.trim(),
        roleFilter: roleFilter || null,
        bestOnly,
      });
    } finally {
      setSearching(false);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Search size={14} style={{ color: 'var(--cc-accent)' }} />}
      copyText={formatMediaSearchCopy(payload, artifact.title)}
      showExpand
      testId="edit-media-search-artifact"
      summaryLine={`${payload.matches.length} match(es) across ${payload.totalIndexedSegments} shot segments & ${payload.totalIndexedTranscripts} transcript(s)`}
      headerBadges={
        <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-muted)]">
          {payload.matches.length} results
        </span>
      }
    >
      {() => (
      <div className="p-3 space-y-3">
        <form onSubmit={(e) => void handleSearchSubmit(e)} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            data-testid="media-search-query-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search spoken words, B-roll subjects, lighting, camera..."
            aria-label="Search project footage"
            className="flex-1 min-w-0 min-h-[36px] px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[12px] text-[var(--cc-text)] placeholder-[var(--cc-muted)] focus:outline-none focus:border-[var(--cc-accent)]"
          />
          <select
            aria-label="Filter by media role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="min-h-[36px] px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11.5px] font-mono text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
          >
            <option value="">All roles</option>
            <option value="raw_footage">Raw footage</option>
            <option value="b_roll">B-roll</option>
            <option value="voiceover">Voiceover</option>
            <option value="music">Music</option>
          </select>
          <label className="inline-flex items-center gap-1.5 px-2.5 min-h-[36px] rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={bestOnly}
              onChange={(e) => setBestOnly(e.target.checked)}
              className="accent-[var(--cc-accent)]"
            />
            <span>Best takes</span>
          </label>
          <button
            type="submit"
            disabled={searching}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-control text-[12px] font-medium text-white cursor-pointer disabled:opacity-55 shrink-0"
            style={{ backgroundColor: 'var(--cc-accent)' }}
          >
            {searching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
            <span>Search</span>
          </button>
        </form>

        {payload.matches.length === 0 ? (
          <div className="rounded-md border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)]/40 px-3 py-4 text-center text-[11.5px] text-[var(--cc-muted)]">
            No matching moments found yet. Run footage inspection on unindexed media or broaden your search terms.
          </div>
        ) : (
          <div className="space-y-1.5">
            {payload.matches.map((hit, idx) => (
              <div
                key={`${hit.mediaId}-${hit.startSec}-${idx}`}
                className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {hit.thumbnailUrl && (
                    <img
                      src={hit.thumbnailUrl}
                      alt={hit.originalName}
                      loading="lazy"
                      className="h-12 w-16 rounded-sm border border-[var(--cc-border)] bg-black object-cover shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12px] font-medium text-[var(--cc-text)] truncate max-w-[220px]">
                        {hit.originalName}
                      </span>
                      <span className="font-mono text-[10.5px] text-[var(--cc-accent)]">
                        {hit.startSec.toFixed(1)}s–{hit.endSec.toFixed(1)}s
                      </span>
                      <span className="px-1.5 py-0.2 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[9.5px] text-[var(--cc-muted)]">
                        {hit.matchSource.replace('_', ' ')}
                      </span>
                      {hit.isBestTake && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]">
                          <Star size={9} fill="currentColor" />
                          Best
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--cc-muted)] leading-snug">
                      {hit.matchReason}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void onAction?.('target_edit_segment', {
                        projectId: payload.projectId,
                        mediaId: hit.mediaId,
                        assetId: hit.assetId,
                        segmentId: hit.segmentId ?? null,
                        originalName: hit.originalName,
                        startSec: hit.startSec,
                        endSec: hit.endSec,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] sm:min-h-[30px] rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60 cursor-pointer"
                  >
                    <Crosshair size={11} style={{ color: 'var(--cc-accent)' }} />
                    <span>Target Clip</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
