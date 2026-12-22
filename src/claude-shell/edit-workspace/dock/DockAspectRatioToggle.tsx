import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { AspectRatio } from '../../types';
import { editStudioApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

const ACTIVE_JOB_STATES = new Set([
  'queued',
  'validating',
  'preparing',
  'processing_nodes',
  'composing',
  'mixing',
  'mastering',
  'qa_checking',
  'uploading',
]);

function ratioResolutionLabel(ratio: string): string {
  if (ratio === '16:9') return '1280×720';
  if (ratio === '1:1') return '1080×1080';
  if (ratio === '4:5') return '1080×1350';
  return '720×1280';
}

function RatioShapeIcon({ ratio }: { ratio: string }) {
  if (ratio === '16:9') {
    return (
      <svg width="14" height="10" viewBox="0 0 14 10" fill="none" aria-hidden="true" className="shrink-0">
        <rect x="0.75" y="1.25" width="12.5" height="7.5" rx="1.5" stroke="currentColor" strokeWidth="1.25" />
      </svg>
    );
  }
  if (ratio === '1:1') {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className="shrink-0">
        <rect x="1.25" y="1.25" width="9.5" height="9.5" rx="1.5" stroke="currentColor" strokeWidth="1.25" />
      </svg>
    );
  }
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" fill="none" aria-hidden="true" className="shrink-0">
      <rect x="1.25" y="0.75" width="7.5" height="12.5" rx="1.5" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export interface DockAspectRatioToggleProps {
  projectId: string;
  aspectRatio: AspectRatio;
  editModeAuthorized: boolean;
  editController: EditWorkspaceController;
  onRatioCommitted?: (nextRatio: AspectRatio) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const DockAspectRatioToggle: React.FC<DockAspectRatioToggleProps> = ({
  projectId,
  aspectRatio,
  editModeAuthorized,
  editController,
  onRatioCommitted,
  onRecordEvent,
  onToast,
}) => {
  const [pendingRatio, setPendingRatio] = useState<'16:9' | '9:16' | '1:1' | null>(null);
  const [reframeMode, setReframeMode] = useState<string>('letterbox');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [baseRevId, setBaseRevId] = useState<string | null>(null);
  const [focusedIdx, setFocusedIdx] = useState(0);

  const groupRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Read supported ratios and reframe modes strictly from server capability config (no hardcoded list)
  const supportedRatios = useMemo(
    () =>
      Array.isArray(editController.capabilities?.supportedAspectRatios)
        ? editController.capabilities!.supportedAspectRatios!
        : [],
    [editController.capabilities?.supportedAspectRatios],
  );
  const reframeModes = useMemo(
    () =>
      Array.isArray(editController.capabilities?.reframeModes)
        ? editController.capabilities!.reframeModes!
        : [],
    [editController.capabilities?.reframeModes],
  );

  // Use real timeline aspect ratio when present, falling back to active project/session ratio
  const currentRatio = String(editController.activeTimeline?.aspect_ratio || aspectRatio || '9:16');

  const activeJob = useMemo(() => {
    const j = editController.latestJob;
    if (!j) return null;
    return ACTIVE_JOB_STATES.has(String(j.status || '').toLowerCase()) ? j : null;
  }, [editController.latestJob]);

  const mediaCount = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media.length : 0;
  const exportsCount = Array.isArray(editController.exportsData?.exports) ? editController.exportsData.exports.length : 0;

  const globalDisabledReason = !projectId
    ? 'Open a project to change output aspect ratio'
    : !editModeAuthorized
      ? 'Edit Mode authorization required to change aspect ratio'
      : activeJob
        ? `Aspect ratio locked while job is ${activeJob.current_stage || activeJob.status}`
        : supportedRatios.length === 0
          ? 'Loading supported aspect ratios…'
          : null;

  useEffect(() => {
    if (reframeModes.length > 0 && !reframeModes.some((m) => m.id === reframeMode)) {
      setReframeMode(reframeModes[0].id);
    }
  }, [reframeModes, reframeMode]);

  // Sync roving index with current ratio
  useEffect(() => {
    const idx = supportedRatios.indexOf(currentRatio);
    if (idx >= 0) setFocusedIdx(idx);
  }, [currentRatio, supportedRatios]);

  // Close popover on Escape or outside click
  useEffect(() => {
    if (!pendingRatio) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPendingRatio(null);
        setErrorMsg(null);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        groupRef.current &&
        !groupRef.current.contains(target)
      ) {
        setPendingRatio(null);
        setErrorMsg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [pendingRatio]);

  const openConfirmForRatio = (ratio: string) => {
    if (globalDisabledReason) return;
    if (ratio === currentRatio) return;
    if (ratio !== '16:9' && ratio !== '9:16' && ratio !== '1:1') return;
    setErrorMsg(null);
    setBaseRevId(editController.activeTimelineRev?.id || null);
    setAnchorRect(groupRef.current?.getBoundingClientRect() || null);
    setPendingRatio(ratio);
  };

  const handleGroupKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (supportedRatios.length === 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (focusedIdx + 1) % supportedRatios.length;
      setFocusedIdx(next);
      optionRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (focusedIdx - 1 + supportedRatios.length) % supportedRatios.length;
      setFocusedIdx(prev);
      optionRefs.current[prev]?.focus();
    }
  };

  const handleApply = async () => {
    if (!pendingRatio || !projectId || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await editStudioApi.changeAspectRatio(projectId, {
        aspectRatio: pendingRatio,
        reframeMode,
        baseRevisionId: baseRevId,
      });
      await editController.refresh();
      onRatioCommitted?.(res.aspectRatio as AspectRatio);
      onRecordEvent?.({
        kind: 'info',
        source: 'Timeline',
        title: `Changed aspect ratio ${res.previousAspectRatio} → ${res.aspectRatio} (${res.reframeMode})`,
      });
      onToast?.(
        `Aspect ratio changed to ${res.aspectRatio}`,
        res.revision
          ? `Committed v${res.revision.revision_number}. Plan re-approval required before next render.`
          : 'Updated project output ratio.',
        'success',
      );
      setPendingRatio(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to change aspect ratio. Previous ratio kept intact.');
    } finally {
      setSubmitting(false);
    }
  };

  // Keep popover inside viewport bounds above the dock toggle
  const popoverStyle = useMemo<React.CSSProperties>(() => {
    const popW = Math.min(340, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 16);
    if (!anchorRect || typeof window === 'undefined') {
      return { width: popW, right: 8, bottom: 80 };
    }
    const right = Math.max(8, window.innerWidth - anchorRect.right);
    const bottom = Math.max(8, window.innerHeight - anchorRect.top + 8);
    return { width: popW, right, bottom };
  }, [anchorRect]);

  const ratiosToRender = supportedRatios.length > 0 ? supportedRatios : [];
  const selectedReframeObj = reframeModes.find((m) => m.id === reframeMode);

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label="Project aspect ratio"
      data-testid="ew-dock-aspect-toggle"
      onKeyDown={handleGroupKeyDown}
      className="shrink-0 flex items-center gap-0.5 pl-2 ml-1 border-l border-[var(--cc-border)]"
    >
      {ratiosToRender.map((ratio, idx) => {
        const isActive = ratio === currentRatio;
        const isSupported = ratio === '16:9' || ratio === '9:16' || ratio === '1:1';
        const disabled = Boolean(globalDisabledReason) || !isSupported;
        const titleText = globalDisabledReason
          ? globalDisabledReason
          : !isSupported
            ? `${ratio} is not supported by Edit Mode renderer`
            : `Aspect ratio ${ratio} (${ratioResolutionLabel(ratio)})`;
        const slug = ratio.replace(':', '-');

        return (
          <button
            key={ratio}
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={isActive}
            aria-label={`Aspect ratio ${ratio}`}
            aria-disabled={disabled}
            disabled={disabled}
            tabIndex={idx === focusedIdx ? 0 : -1}
            data-testid={`ew-aspect-opt-${slug}`}
            title={titleText}
            onClick={() => openConfirmForRatio(ratio)}
            className={`min-h-[44px] min-w-[44px] md:min-h-[24px] md:min-w-0 md:h-6 md:px-2 inline-flex items-center justify-center gap-1 rounded-[var(--radius-xs,6px)] text-[10.5px] font-mono whitespace-nowrap transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
              isActive
                ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/60'
                : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] border border-transparent'
            } ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`}
          >
            <RatioShapeIcon ratio={ratio} />
            <span className="ew-aspect-label hidden min-[900px]:inline">{ratio}</span>
          </button>
        );
      })}

      {pendingRatio &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-modal="false"
            aria-label={`Confirm aspect ratio change to ${pendingRatio}`}
            data-testid="ew-aspect-confirm-popover"
            style={popoverStyle}
            className="fixed z-[var(--z-popover,50)] rounded-[var(--radius-md,12px)] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-2xl p-3 text-[11.5px] text-[var(--cc-text)] space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--cc-border)] pb-2">
              <div className="font-semibold text-[12.5px]">Change aspect ratio</div>
              <span className="font-mono text-[10.5px] text-[var(--cc-accent)]">
                {currentRatio} → {pendingRatio}
              </span>
            </div>

            <div className="text-[11px] text-[var(--cc-muted)] space-y-1">
              <p>
                Output canvas: <span className="font-mono text-[var(--cc-text)]">{ratioResolutionLabel(currentRatio)}</span> →{' '}
                <span className="font-mono text-[var(--cc-text)]">{ratioResolutionLabel(pendingRatio)}</span>. Video is never stretched.
              </p>
              <p>
                {mediaCount === 0
                  ? 'No media is affected (project has no uploaded footage yet).'
                  : `${mediaCount} media item(s) will use the selected reframing mode on the next render.`}
              </p>
            </div>

            {reframeModes.length > 0 && (
              <label className="block space-y-1">
                <span className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                  Reframing behavior
                </span>
                <select
                  aria-label="Reframing behavior"
                  data-testid="ew-aspect-reframe-select"
                  value={reframeMode}
                  onChange={(e) => setReframeMode(e.target.value)}
                  className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11.5px] text-[var(--cc-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
                >
                  {reframeModes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {selectedReframeObj?.description && (
                  <p className="text-[10.5px] text-[var(--cc-subtle)]">{selectedReframeObj.description}</p>
                )}
              </label>
            )}

            <ul className="space-y-0.5 text-[10.5px] text-[var(--cc-muted)] border border-[var(--cc-border)] rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]/60 p-2">
              <li>• Plan approval: invalidated (re-approval required before render).</li>
              <li>• Processing graph: video/compose/caption/encode nodes invalidated (audio mix preserved).</li>
              <li>• Exports: {exportsCount > 0 ? `${exportsCount} existing export(s) marked stale.` : 'none queued yet.'}</li>
              <li>• QA status: resets to <span className="font-mono text-[var(--cc-text)]">Not Run</span>.</li>
              <li>• Cost impact (estimate): 0 credits for metadata/revision; re-render credits estimated only when a cloud render runs (pricing hold active).</li>
            </ul>

            {errorMsg && (
              <div
                role="alert"
                data-testid="ew-aspect-error"
                className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-danger)]/45 bg-[var(--cc-danger-bg)] text-[10.5px] text-[var(--cc-danger)] flex items-start gap-1.5"
              >
                <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="ew-aspect-cancel-btn"
                onClick={() => {
                  setPendingRatio(null);
                  setErrorMsg(null);
                }}
                className="h-7 px-3 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="ew-aspect-apply-btn"
                disabled={submitting}
                onClick={() => void handleApply()}
                className="h-7 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] hover:bg-[var(--cc-accent-hover)] text-[#111111] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
              >
                {submitting && <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                <span>Apply</span>
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
