import React, { useState } from 'react';
import { Check, CheckCircle2, Film, Layers, Loader2, Play, ScanSearch, Scissors, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../../lib/api';
import type { AspectRatio, ComposerMode, WorkspaceSelectionContext } from '../types';
import { parseValidatedArtifacts } from '../utils/artifactValidation';
import { ArtifactRenderer } from './artifacts/ArtifactRenderer';
import { GenerativeArtifactRenderer } from '../generative-ui/GenerativeArtifactRenderer';
import type { GenerativeActionHandlers } from '../generative-ui/actions';
import type { ArtifactSelection } from '../chat/selectionClient';
import {
  buildDomainIntelligenceArtifact,
  buildStyleArtifactCard,
  extractSnapshotFromLegacyStyleArtifact,
} from '../generative-ui/fromReController';
import type { StyleArtifactPayload } from '../generative-ui/fromReController';
import type { StyleFoundryController } from './foundry/useStyleFoundryController';
import type { CreateWorkspaceController } from './workspace/useCreateWorkspace';
import type { EditWorkspaceController } from './workspace/useEditWorkspace';

export interface ComposerActionItem {
  id: string;
  intent: string;
  title: string;
  description: string;
  studioTab?: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'GET';
  payload?: Record<string, unknown>;
  requiresConfirmation?: boolean;
  estimatedCreditCost?: number;
  willChange?: string[];
  willRemainUnchanged?: string[];
  status?: 'ready' | 'executed';
}

export interface ComposerStructuredCardProps {
  structuredParts: any;
  onActionCompleted?: (title: string, detail: string, responseData?: any) => void;
  onRequestPrompt?: (prompt: string) => void;
  aspectRatio?: AspectRatio;
  durationSec?: number;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  onSwitchMode?: (mode: ComposerMode) => void;
  isLatestReMessage?: boolean;
  isLatestMessage?: boolean;
  generativeActionHandlers?: GenerativeActionHandlers;
  activeSelections?: ArtifactSelection[];
  onChangeArtifactSelection?: (artifactId: string, next: ArtifactSelection | null) => void;
  onApprovalDecide?: (approvalId: string, optionId: string, revisionId: string, contentHash: string) => void;
}

export const ComposerStructuredCard: React.FC<ComposerStructuredCardProps> = ({
  structuredParts,
  onActionCompleted,
  onRequestPrompt,
  aspectRatio,
  durationSec,
  onChangeAspectRatio,
  selectionContext,
  onChangeSelectionContext,
  createController,
  editController,
  reController,
  onSwitchMode,
  isLatestReMessage = false,
  isLatestMessage = false,
  generativeActionHandlers,
  activeSelections,
  onChangeArtifactSelection,
  onApprovalDecide,
}) => {
  const [runningId, setRunningId] = useState<string | null>(null);
  const [doneMap, setDoneMap] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [rightsConfirmedByAction, setRightsConfirmedByAction] = useState<Record<string, boolean>>({});

  if (!structuredParts) return null;

  const validatedArtifacts = parseValidatedArtifacts(structuredParts.artifacts);
  const rawGenerativeArtifacts: unknown[] | null = Array.isArray(structuredParts.generativeArtifacts)
    ? structuredParts.generativeArtifacts
    : null;
  const generativeTypes = new Set(
    (rawGenerativeArtifacts || [])
      .map((a) => (a && typeof a === 'object' ? (a as any).type : null))
      .filter((t): t is string => typeof t === 'string'),
  );
  const artifactTypes = new Set(validatedArtifacts.map((a) => a.type));
  const isCreate = Boolean(structuredParts.createMode);
  const isEdit = structuredParts.analysis?.mode === 'edit' || structuredParts.mode === 'edit';
  const isReverseEngineering = Boolean(
    structuredParts.reverseEngineeringMode || structuredParts.mode === 'reverse_engineering',
  );
  const hasCrossModeGuidance = Boolean(
    structuredParts.blockedCrossModeOperation && structuredParts.suggestedModeSwitch,
  );
  if (
    !isCreate &&
    !isEdit &&
    !isReverseEngineering &&
    !hasCrossModeGuidance &&
    validatedArtifacts.length === 0 &&
    (!rawGenerativeArtifacts || rawGenerativeArtifacts.length === 0)
  ) {
    return null;
  }

  const rawArtifact = structuredParts.styleArtifact as StyleArtifactPayload | null | undefined;
  const liveMatchesStyle = Boolean(
    reController?.styleDetail &&
      (!rawArtifact?.styleId || reController.selectedStyleId === rawArtifact.styleId),
  );
  const resolvedArtifact: StyleArtifactPayload | null = isReverseEngineering
    ? liveMatchesStyle && reController?.styleDetail
      ? {
          styleId: reController.selectedStyleId,
          styleName:
            reController.styleDetail.metadata?.display_name ||
            reController.styleDetail.style?.name ||
            rawArtifact?.styleName ||
            'Active Style Profile',
          styleDescription:
            reController.styleDetail.style?.description ?? rawArtifact?.styleDescription ?? null,
          visibility:
            reController.styleDetail.style?.visibility ?? rawArtifact?.visibility ?? 'private',
          visibilityIntent:
            reController.styleDetail.style?.visibility_intent ?? rawArtifact?.visibilityIntent ?? 'private',
          preferredTargetMode:
            reController.styleDetail.style?.preferred_target_mode ?? rawArtifact?.preferredTargetMode ?? null,
          productionType:
            reController.styleDetail.style?.production_type ?? rawArtifact?.productionType ?? null,
          styleCategory:
            reController.styleDetail.style?.style_category ?? rawArtifact?.styleCategory ?? null,
          revisionNumber:
            reController.styleDetail.currentRevision?.revision_number ??
            rawArtifact?.revisionNumber ??
            1,
          contentHash:
            reController.styleDetail.currentRevision?.content_hash ?? rawArtifact?.contentHash ?? null,
          sources:
            (reController.setDetail?.sources || []).filter((s: any) => s.lifecycle_state !== 'removed')
              .length > 0
              ? reController.setDetail.sources.filter((s: any) => s.lifecycle_state !== 'removed')
              : rawArtifact?.sources,
          activeJob: reController.job ?? rawArtifact?.activeJob ?? null,
          latestPreview:
            reController.progressData?.latestPreviewForRevision ??
            reController.styleDetail?.latestPreview ??
            rawArtifact?.latestPreview ??
            null,
          progress: reController.progressData?.progress ?? rawArtifact?.progress ?? null,
          coverage: reController.progressData?.coverage ?? rawArtifact?.coverage ?? null,
          rendererReport: reController.progressData?.rendererReport ?? rawArtifact?.rendererReport ?? null,
          analyzerCapabilities:
            reController.progressData?.analyzerCapabilities ??
            reController.caps?.analyzers ??
            rawArtifact?.analyzerCapabilities ??
            [],
          spec14Domains:
            reController.progressData?.spec14Domains ??
            reController.styleDetail.currentRevision?.spec_14_domains_json ??
            rawArtifact?.spec14Domains ??
            null,
          domainStates:
            reController.progressData?.domainStates ??
            reController.styleDetail.currentRevision?.domain_states_json ??
            rawArtifact?.domainStates ??
            null,
          approval: reController.progressData?.approval ?? rawArtifact?.approval ?? null,
        }
      : (rawArtifact ?? null)
    : null;

  const executed = structuredParts.executedResults || structuredParts.analysis?.executedResults || {};
  // Policy gate (Phase 3): Direct `executedResults.*` inline cards are suppressed on plain turns
  // unless the server policy gate marked the turn as an explicit view/selection/approval request.
  const allowExecutedCards = Boolean(
    structuredParts.policyApprovedExecutedCards === true ||
      structuredParts.showExecutedCards === true,
  );
  const proposedActions: ComposerActionItem[] = Array.isArray(structuredParts.proposedActions)
    ? structuredParts.proposedActions
    : Array.isArray(structuredParts.analysis?.proposedActions)
      ? structuredParts.analysis.proposedActions
      : [];

  const runApiAction = async (
    key: string,
    title: string,
    method: 'POST' | 'PATCH' | 'GET',
    endpoint: string,
    payload?: Record<string, unknown>,
  ) => {
    if (!endpoint || runningId) return;
    setRunningId(key);
    try {
      let res: any;
      if (method === 'GET') {
        res = await api.get(endpoint);
      } else if (method === 'PATCH') {
        res = await api.patch(endpoint, payload || {});
      } else {
        res = await api.post(endpoint, payload || {});
      }
      setDoneMap((prev) => ({
        ...prev,
        [key]: { ok: true, text: 'Completed cleanly' },
      }));
      onActionCompleted?.(title, 'Action completed via Composer', res);
    } catch (err: any) {
      setDoneMap((prev) => ({
        ...prev,
        [key]: { ok: false, text: err?.message || 'Action could not complete' },
      }));
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div
      data-testid="composer-structured-results"
      className="mt-3 space-y-2.5 text-[12px]"
    >
      {/* Cross-mode safety guidance banner (requires explicit user click to switch mode) */}
      {hasCrossModeGuidance && structuredParts.suggestedModeSwitch && (
        <div
          data-testid="cross-mode-guidance-card"
          className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-semibold text-[12px] text-[var(--cc-text)]">
              {structuredParts.suggestedModeSwitch.operationSummary || 'Operation requires another production mode'}
            </div>
            {structuredParts.suggestedModeSwitch.reason && (
              <div className="text-[11px] text-[var(--cc-muted)] leading-snug">
                {structuredParts.suggestedModeSwitch.reason}
              </div>
            )}
          </div>
          {onSwitchMode && (
            <button
              type="button"
              data-testid="cross-mode-switch-cta"
              onClick={() => onSwitchMode(structuredParts.suggestedModeSwitch.requiredMode)}
              className="px-3 py-1.5 rounded-control text-[11.5px] font-semibold text-white shrink-0 transition-opacity hover:opacity-90 cursor-pointer"
              style={{ backgroundColor: 'var(--cc-accent)' }}
            >
              {structuredParts.suggestedModeSwitch.label || 'Switch Mode'}
            </button>
          )}
        </div>
      )}

      {/* 1. Research Ideas (policy-gated & suppressed when create_research_hub renders inline) */}
      {allowExecutedCards && executed.research?.ideas && Array.isArray(executed.research.ideas) && executed.research.ideas.length > 0 && !generativeTypes.has('create_research_hub') && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
              <Sparkles size={13} style={{ color: 'var(--cc-accent)' }} />
              <span>Researched Ideas ({executed.research.count ?? executed.research.ideas.length})</span>
            </div>
            <span className="text-[11px] font-mono text-[var(--cc-muted)]">Evidence-backed ranking</span>
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto claude-scroll pr-1">
            {executed.research.ideas.slice(0, 6).map((idea: any) => {
              const k = `idea-${idea.id}`;
              const status = doneMap[k];
              return (
                <div
                  key={idea.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--cc-text)] truncate">{idea.title}</div>
                    <div className="text-[11px] text-[var(--cc-muted)] truncate">
                      Score {Number(idea.score ?? 0).toFixed(1)} · {idea.evidenceSource}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={runningId === k || status?.ok}
                    onClick={() =>
                      runApiAction(k, `Selected "${idea.title}"`, 'PATCH', `/api/create/ideas/${idea.id}`, {
                        status: 'SELECTED',
                      })
                    }
                    className="px-2 py-1 rounded-control text-[11px] font-medium border border-[var(--cc-border-strong)] bg-[var(--cc-card)] hover:border-[var(--cc-accent)] text-[var(--cc-text)] shrink-0 disabled:opacity-60"
                  >
                    {runningId === k ? 'Saving...' : status?.ok ? 'Selected' : 'Select'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Interactive Script Card (policy-gated & suppressed if create_script_studio or SCRIPT_EDITOR renders) */}
      {allowExecutedCards && executed.script && !artifactTypes.has('SCRIPT_EDITOR') && !generativeTypes.has('create_script_studio') && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="font-semibold text-[var(--cc-text)]">
              Script Draft: {executed.script.title} (Rev #{executed.script.revisionNumber})
            </div>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)]">
              {executed.script.actualCount} / {executed.script.targetCount} words · QA {executed.script.qaStatus}
            </span>
          </div>
          {Array.isArray(executed.script.segments) && executed.script.segments.length > 0 && (
            <div className="space-y-1 text-[11.5px] text-[var(--cc-muted)] bg-[var(--cc-sidebar)]/50 p-2 rounded-md border border-[var(--cc-border)]/70">
              {executed.script.segments.map((seg: any, idx: number) => (
                <div key={seg.id || idx} className="leading-snug">
                  <span className="font-mono text-[10.5px] text-[var(--cc-accent)] mr-1.5 uppercase">
                    [{String(seg.type || 'segment').replace(/_/g, ' ')}]
                  </span>
                  <span className="text-[var(--cc-text)]">{seg.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Analyzed Media / Search Matches / Style Recipe / Storyboard Summaries */}
      {allowExecutedCards && Array.isArray(executed.analyzedMedia) &&
        executed.analyzedMedia.length > 0 &&
        !generativeTypes.has('media_intake') &&
        !generativeTypes.has('footage_analysis') && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
            <Film size={13} style={{ color: 'var(--cc-accent)' }} />
            <span>Inspected Media Telemetry ({executed.analyzedMedia.length})</span>
          </div>
          {executed.analyzedMedia.slice(0, 5).map((m: any, i: number) => (
            <div key={m.assetId || i} className="text-[11.5px] text-[var(--cc-muted)] flex items-center justify-between gap-2">
              <span className="text-[var(--cc-text)] truncate">{m.originalName || m.assetId}</span>
              <span className="font-mono text-[10.5px] shrink-0">
                {m.durationSec ? `${Number(m.durationSec).toFixed(1)}s` : 'ready'} · {m.segmentsCount ?? 0} segs
              </span>
            </div>
          ))}
        </div>
      )}

      {allowExecutedCards && Array.isArray(executed.searchMatches) &&
        executed.searchMatches.length > 0 &&
        !generativeTypes.has('media_search') && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
            <Search size={13} style={{ color: 'var(--cc-accent)' }} />
            <span>Matched Source Clips ({executed.searchMatches.length})</span>
          </div>
          {executed.searchMatches.slice(0, 5).map((hit: any, idx: number) => (
            <div key={idx} className="text-[11.5px] text-[var(--cc-muted)] flex items-center justify-between gap-2">
              <span className="text-[var(--cc-text)] truncate">
                {hit.originalName} ({Number(hit.startSec).toFixed(1)}s - {Number(hit.endSec).toFixed(1)}s)
              </span>
              <span className="font-mono text-[10.5px] shrink-0">{hit.matchReason}</span>
            </div>
          ))}
        </div>
      )}

      {allowExecutedCards && executed.storyboard && !artifactTypes.has('STORYBOARD') && !generativeTypes.has('edit_plan') && !generativeTypes.has('edit_storyboard') && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
              <Layers size={13} style={{ color: 'var(--cc-accent)' }} />
              <span>Storyboard Draft · {executed.storyboard.scenesCount} scenes (Rev #{executed.storyboard.revisionNumber})</span>
            </div>
          </div>
          {Array.isArray(executed.storyboard.scenes) && executed.storyboard.scenes.length > 0 && (
            <div className="space-y-1">
              {executed.storyboard.scenes.slice(0, 4).map((sc: any, i: number) => (
                <div key={sc.id || i} className="text-[11.5px] text-[var(--cc-muted)]">
                  <span className="font-medium text-[var(--cc-text)]">{sc.title || `Scene ${i + 1}`}:</span>{' '}
                  {sc.narrationText || sc.purpose || sc.description || 'Shot sequence'}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3a. Unified ConversationArtifact Engine (expandable, persistent, lazy-loaded) */}
      {validatedArtifacts.length > 0 && (
        <ArtifactRenderer
          rawArtifacts={validatedArtifacts}
          aspectRatio={aspectRatio}
          durationSec={durationSec}
          onChangeAspectRatio={onChangeAspectRatio}
          createController={createController}
          editController={editController}
          reController={reController}
          selectionContext={selectionContext}
          onChangeSelectionContext={onChangeSelectionContext}
          onRequestPrompt={onRequestPrompt}
          onActionCompleted={onActionCompleted}
          isLatestMessage={isLatestMessage}
        />
      )}

      {/* 3b. Extensible Generative UI Artifacts (progress_tracker, style_artifact, domain_intelligence, notice, etc.) */}
      {(() => {
        const legacyFallback =
          rawGenerativeArtifacts === null && isReverseEngineering && resolvedArtifact
            ? (() => {
                const snap = extractSnapshotFromLegacyStyleArtifact(resolvedArtifact);
                return [
                  buildStyleArtifactCard(snap, 1),
                  buildDomainIntelligenceArtifact(snap, 1, isLatestReMessage),
                ];
              })()
            : null;
        const resolvedList = rawGenerativeArtifacts ?? legacyFallback;
        if (!resolvedList || resolvedList.length === 0) return null;
        return (
          <GenerativeArtifactRenderer
            rawArtifacts={resolvedList}
            handlers={generativeActionHandlers}
            reController={reController}
            isLatestReMessage={isLatestReMessage}
            activeSelections={activeSelections}
            onChangeArtifactSelection={onChangeArtifactSelection}
            onApprovalDecide={onApprovalDecide}
          />
        );
      })()}

      {/* 4. Actionable Inline Workflow Controls (suppressed when create_composer_proposal handles inline proposals) */}
      {proposedActions.length > 0 && !generativeTypes.has('create_composer_proposal') && (
        <div className="space-y-1.5">
          {proposedActions.slice(0, 4).map((act) => {
            const actState = doneMap[act.id];
            const isRunning = runningId === act.id;
            const alreadyDone = act.status === 'executed' || actState?.ok;
            const needsRightsCheck = act.intent === 'extract_style_from_references';
            const rightsChecked = Boolean(rightsConfirmedByAction[act.id]);
            const effectivePayload =
              needsRightsCheck && Array.isArray((act.payload as any)?.sources)
                ? {
                    ...act.payload,
                    sources: (act.payload as any).sources.map((s: any) => ({
                      ...s,
                      rightsConfirmed: rightsChecked,
                    })),
                  }
                : act.payload;

            return (
              <div
                key={act.id}
                data-testid={`composer-action-${act.intent}`}
                className="flex flex-col gap-2 rounded-lg border border-[var(--cc-border-strong)] bg-[var(--cc-card)] px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                      {isReverseEngineering ? (
                        <ScanSearch size={12} style={{ color: 'var(--cc-accent)' }} />
                      ) : isEdit ? (
                        <Scissors size={12} style={{ color: 'var(--cc-accent)' }} />
                      ) : (
                        <Play size={12} style={{ color: 'var(--cc-accent)' }} />
                      )}
                      <span className="truncate">{act.title}</span>
                      {act.estimatedCreditCost ? (
                        <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)]">
                          {act.estimatedCreditCost} credits
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-[var(--cc-muted)] leading-snug">{act.description}</div>
                    {actState && !actState.ok && (
                      <div className="text-[11px] text-rose-400 mt-0.5">{actState.text}</div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isRunning || (needsRightsCheck && !rightsChecked)}
                    onClick={() => runApiAction(act.id, act.title, act.method, act.endpoint, effectivePayload)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11.5px] font-medium border transition-colors shrink-0 disabled:opacity-45 cursor-pointer ${
                      alreadyDone
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                        : 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25'
                    }`}
                  >
                    {isRunning ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        <span>Running...</span>
                      </>
                    ) : alreadyDone ? (
                      <>
                        <CheckCircle2 size={12} />
                        <span>{act.status === 'executed' && !actState ? 'Re-run' : 'Done'}</span>
                      </>
                    ) : (
                      <>
                        <Check size={12} />
                        <span>{act.requiresConfirmation ? 'Approve & Run' : 'Run in Chat'}</span>
                      </>
                    )}
                  </button>
                </div>

                {needsRightsCheck && !alreadyDone && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer select-none pt-1 border-t border-[var(--cc-border)]/70">
                    <input
                      type="checkbox"
                      checked={rightsChecked}
                      onChange={(e) =>
                        setRightsConfirmedByAction((prev) => ({
                          ...prev,
                          [act.id]: e.target.checked,
                        }))
                      }
                      className="accent-[var(--cc-accent)] rounded-xs"
                    />
                    <ShieldCheck size={11} className="text-emerald-400 shrink-0" />
                    <span>Confirm usage rights to analyze these reference resources</span>
                  </label>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
