import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Loader2,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MediaIntakePayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

const INTAKE_ROLE_OPTIONS: Array<{ value: MediaIntakePayload['items'][number]['mediaRole']; label: string }> = [
  { value: 'raw_footage', label: 'Raw footage' },
  { value: 'b_roll', label: 'B-roll' },
  { value: 'reference_video', label: 'Reference video' },
  { value: 'reference_image', label: 'Reference image' },
  { value: 'voiceover', label: 'Voiceover' },
  { value: 'music', label: 'Music' },
  { value: 'sound_effect', label: 'Sound effect' },
  { value: 'image_graphic', label: 'Image / Graphic' },
  { value: 'logo_watermark', label: 'Logo / Watermark' },
  { value: 'font_file', label: 'Font file' },
  { value: 'existing_framora_video', label: 'FRAMORA video' },
  { value: 'flattened_video', label: 'Flattened video' },
  { value: 'other', label: 'Captions / Other' },
];

function formatSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatSec(sec?: number | null): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '';
  const mins = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(1).padStart(4, '0');
  return mins > 0 ? `${mins}:${rem}` : `${sec.toFixed(1)}s`;
}

export function formatMediaIntakeCopy(payload: MediaIntakePayload, title: string): string {
  const lines = [
    `# ${title}`,
    `Project: ${payload.projectTitle} (${payload.aspectRatio})`,
    `Assets: ${payload.totalAssetsCount} total · ${payload.analyzedCount} inspected · ${payload.readyToAnalyzeCount} pending`,
  ];
  for (const item of payload.items) {
    lines.push(
      `- ${item.originalName} [${item.mediaRole}] · ${item.inspectionStatus} · rights=${item.rightsConfirmed ? 'confirmed' : 'unconfirmed'}`,
    );
  }
  return lines.join('\n');
}

export const MediaIntakeArtifactView: React.FC<GenerativeArtifactViewProps<MediaIntakePayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const [busyId, setBusyId] = useState<string | null>(null);

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyId) return;
    setBusyId(key);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const categoryBadges = [
    { label: 'Primary Footage', active: payload.hasPrimaryFootage },
    { label: 'B-roll', active: payload.hasBroll },
    { label: 'Audio', active: payload.hasAudio },
    { label: 'References', active: payload.hasReference },
    { label: 'Graphics & Captions', active: payload.hasGraphicsOrCaptions },
  ];

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Film size={14} style={{ color: 'var(--cc-accent)' }} />}
      copyText={formatMediaIntakeCopy(payload, artifact.title)}
      showExpand
      testId="edit-media-intake-artifact"
      summaryLine={`${payload.totalAssetsCount} assets · ${payload.analyzedCount} inspected · ${payload.aspectRatio}`}
      headerBadges={
        <>
          <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.aspectRatio}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${
              payload.allRightsConfirmed
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {payload.allRightsConfirmed ? 'Rights confirmed' : 'Rights needed'}
          </span>
        </>
      }
    >
      {() => (
      <div className="p-3 space-y-3">
        {/* Category Readiness Strip */}
        <div className="flex flex-wrap gap-1.5">
          {categoryBadges.map((cat) => (
            <span
              key={cat.label}
              className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${
                cat.active
                  ? 'border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/12 text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 text-[var(--cc-muted)] opacity-75'
              }`}
            >
              {cat.active ? '● ' : '○ '}
              {cat.label}
            </span>
          ))}
        </div>

        {/* Warnings */}
        {payload.warnings.length > 0 && (
          <div className="space-y-1.5">
            {payload.warnings.map((w, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11.5px] text-amber-200"
              >
                <AlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-400" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Asset List or Empty State */}
        {payload.items.length === 0 ? (
          <div
            data-testid="media-intake-empty"
            className="rounded-md border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)]/40 px-3 py-4 text-center space-y-2"
          >
            <div className="text-[12.5px] font-medium text-[var(--cc-text)]">
              No footage or assets attached to &ldquo;{payload.projectTitle}&rdquo; yet
            </div>
            <div className="text-[11px] text-[var(--cc-muted)] max-w-md mx-auto">
              Upload raw video clips, B-roll, voiceovers, music, SFX, logos, fonts, `.srt`/`.vtt` captions, or reference videos via <span className="font-mono">+</span> below.
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {payload.items.map((item) => {
              const durLabel = formatSec(item.durationSec);
              const resLabel = item.width && item.height ? `${item.width}x${item.height}` : '';
              return (
                <div
                  key={item.mediaId}
                  data-testid={`media-intake-row-${item.mediaId}`}
                  className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/55 px-2.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12px] font-medium text-[var(--cc-text)] truncate max-w-[260px]">
                        {item.originalName}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border ${
                          item.inspectionStatus === 'ready'
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                            : item.inspectionStatus === 'failed'
                              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                              : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]'
                        }`}
                      >
                        {item.inspectionStatus}
                      </span>
                      {item.isFlattenedWarning && (
                        <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-amber-500/40 bg-amber-500/10 text-amber-300">
                          Flattened
                        </span>
                      )}
                      {item.sourceOrigin === 'native_framora_project' && (
                        <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-accent)]/40 bg-[var(--cc-accent)]/10 text-[var(--cc-accent)]">
                          Native Project
                        </span>
                      )}
                      {item.duplicateOfAssetId && (
                        <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-amber-500/40 bg-amber-500/10 text-amber-300">
                          Duplicate
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-muted)] truncate">
                      {formatSize(item.sizeBytes)}
                      {durLabel ? ` · ${durLabel}` : ''}
                      {resLabel ? ` · ${resLabel}` : ''}
                      {item.notes ? ` · ${item.notes}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    <select
                      data-testid={`intake-role-select-${item.mediaId}`}
                      aria-label={`Media role for ${item.originalName}`}
                      value={item.mediaRole}
                      disabled={busyId === `role:${item.mediaId}`}
                      onChange={(e) => {
                        const mediaRole = e.target.value;
                        void runBusy(`role:${item.mediaId}`, () =>
                          onAction?.('assign_edit_media_role', {
                            projectId: payload.projectId,
                            mediaId: item.mediaId,
                            mediaRole,
                          }),
                        );
                      }}
                      className="min-h-[32px] px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] font-mono text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                    >
                      {INTAKE_ROLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      data-testid={`intake-rights-toggle-${item.mediaId}`}
                      disabled={busyId === `rights:${item.mediaId}`}
                      aria-pressed={item.rightsConfirmed}
                      onClick={() =>
                        void runBusy(`rights:${item.mediaId}`, () =>
                          onAction?.('confirm_edit_media_rights', {
                            projectId: payload.projectId,
                            mediaId: item.mediaId,
                            rightsConfirmed: !item.rightsConfirmed,
                          }),
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-[32px] rounded-control border text-[11px] cursor-pointer ${
                        item.rightsConfirmed
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/45 bg-amber-500/10 text-amber-300'
                      }`}
                      title={item.rightsConfirmed ? 'Rights confirmed' : 'Click to confirm usage rights'}
                    >
                      <ShieldCheck size={11} />
                      <span>{item.rightsConfirmed ? 'Rights OK' : 'Confirm Rights'}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`intake-remove-btn-${item.mediaId}`}
                      disabled={busyId === `remove:${item.mediaId}`}
                      aria-label={`Remove ${item.originalName} from Edit Project`}
                      onClick={() =>
                        void runBusy(`remove:${item.mediaId}`, () =>
                          onAction?.('remove_edit_media', {
                            projectId: payload.projectId,
                            mediaId: item.mediaId,
                          }),
                        )
                      }
                      className="inline-flex items-center justify-center p-1.5 min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-rose-400 hover:border-rose-500/40 cursor-pointer"
                    >
                      {busyId === `remove:${item.mediaId}` ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Primary Action Bar (upload triggers excluded — uploads live exclusively in prompt box +) */}
        {payload.actions && payload.actions.some((a) => a.actionId !== 'open_edit_media_picker' && a.actionId !== 'attach_reference_media') && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {payload.actions
              .filter((act) => act.actionId !== 'open_edit_media_picker' && act.actionId !== 'attach_reference_media')
              .map((act) => {
                const isAnalyze = act.actionId === 'start_footage_analysis';
                const isPrimary = act.variant === 'primary';
                return (
                  <button
                    key={`${act.actionId}-${act.label}`}
                    type="button"
                    data-testid={`intake-action-${act.actionId}`}
                    disabled={Boolean(act.disabled) || busyId === act.actionId}
                    onClick={() =>
                      void runBusy(act.actionId, () => onAction?.(act.actionId, act.params))
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-control text-[12px] font-medium border transition-colors cursor-pointer disabled:opacity-45 ${
                      isPrimary
                        ? 'text-white border-transparent'
                        : 'border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)]'
                    }`}
                    style={isPrimary ? { backgroundColor: 'var(--cc-accent)' } : undefined}
                  >
                    {busyId === act.actionId ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : isAnalyze ? (
                      <ScanSearch size={13} />
                    ) : null}
                    <span>{act.label}</span>
                  </button>
                );
              })}
            {payload.analyzedCount > 0 && payload.readyToAnalyzeCount === 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
                <CheckCircle2 size={12} />
                All uploaded media inspected
              </span>
            )}
          </div>
        )}

        {/* Next Prompt Suggestion Chips */}
        {payload.suggestedPrompts && payload.suggestedPrompts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--cc-border)]/70">
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-[var(--cc-muted)] mr-1">
              <Sparkles size={10} style={{ color: 'var(--cc-accent)' }} />
              Try:
            </span>
            {payload.suggestedPrompts.slice(0, 3).map((promptText, idx) => (
              <button
                key={idx}
                type="button"
                data-testid={`intake-prompt-chip-${idx}`}
                onClick={() => void onAction?.('apply_edit_prompt_suggestion', { prompt: promptText })}
                className="px-2.5 py-1 min-h-[36px] sm:min-h-0 rounded-full border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60 cursor-pointer transition-colors text-left"
              >
                {promptText}
              </button>
            ))}
          </div>
        )}
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
