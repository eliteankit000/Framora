import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Film,
  Globe,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Play,
  ScanSearch,
  Scissors,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { TAXONOMY_14_DOMAINS, type FoundryDomainMetaItem } from './taxonomy-meta';
import type { StyleFoundryController } from './useStyleFoundryController';
import type { AspectRatio } from '../../types';

export interface StyleArtifactSourceMeta {
  id: string;
  filename?: string;
  original_name?: string;
  user_label?: string;
  resource_type?: string;
  source_role?: string;
}

export interface StyleArtifactPayload {
  styleId: string | null;
  styleName: string;
  styleDescription?: string | null;
  visibility?: string;
  visibilityIntent?: string;
  preferredTargetMode?: 'create' | 'edit' | null;
  projectId?: string | null;
  productionType?: string | null;
  styleCategory?: string | null;
  revisionNumber?: number;
  contentHash?: string | null;
  sources?: StyleArtifactSourceMeta[];
  activeJob?: {
    id?: string;
    status?: string;
    progress_pct?: number;
    current_stage?: string;
    error_message?: string;
  } | null;
  latestPreview?: any | null;
  progress?: any;
  coverage?: any;
  rendererReport?: any;
  analyzerCapabilities?: any[];
  spec14Domains?: Record<string, Record<string, any>> | null;
  domainStates?: Record<string, { domain?: string; state: string; skipReason?: string }> | null;
  approval?: any | null;
}

export interface StyleChatArtifactCardProps {
  artifact: StyleArtifactPayload;
  liveSources?: StyleArtifactSourceMeta[];
  onSkipToggleDomain?: (domain: string, nextState: 'user_skipped' | 'detected') => void;
  controller?: StyleFoundryController;
  defaultOpen?: boolean;
  isPrimaryArtifact?: boolean;
}

type DomainFilter = 'all' | 'extracted' | 'needs_data' | 'inferred' | 'skipped_or_missing';
type SampleAspect = '9:16' | '16:9' | '1:1' | '4:5';
type TestRunType =
  | 'style_showcase'
  | 'typography_test'
  | 'motion_test'
  | 'audio_test'
  | 'full_scene_test'
  | 'script_to_video_test';

const SAMPLE_RATIOS: SampleAspect[] = ['9:16', '16:9', '1:1', '4:5'];
const SUGGESTED_CATEGORIES = ['Cinematic', 'Documentary', 'Explainer', 'Typography', 'Mixed Media', 'Educational'];

function safeParseJson<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

function formatSec(sec: unknown): string {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '0:00';
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatEvidenceLocation(
  prop: any,
  sources: StyleArtifactSourceMeta[] = [],
): string {
  const loc = safeParseJson<Record<string, any>>(prop?.evidenceLocation, {});
  const resId = loc?.resourceId || prop?.sourceResourceId || null;
  const src = resId ? sources.find((s) => s.id === resId) : null;
  const srcLabel = src ? (src.user_label || src.filename || src.original_name || src.id) : (resId ? String(resId).slice(0, 12) : null);

  const parts: string[] = [];
  if (srcLabel) parts.push(srcLabel);
  if (loc?.startSec !== undefined || loc?.endSec !== undefined) {
    parts.push(`${formatSec(loc.startSec ?? 0)}–${formatSec(loc.endSec ?? loc.startSec ?? 0)}`);
  }
  if (Array.isArray(loc?.frames) && loc.frames.length > 0) {
    parts.push(`frames ${loc.frames.slice(0, 4).join(',')}`);
  }
  if (loc?.passageRange) {
    parts.push(String(loc.passageRange));
  }
  if (loc?.scope && parts.length === 1) {
    parts.push(String(loc.scope).replace(/_/g, ' '));
  }
  if (parts.length === 0) {
    return prop?.classification === 'missing' ? 'No evidence captured' : 'Derived from active style rule';
  }
  return parts.join(' · ');
}

function previewAspectClass(ratio?: string | null): string {
  if (ratio === '16:9') return 'w-full max-w-[340px] aspect-video';
  if (ratio === '1:1') return 'w-[220px] sm:w-[240px] aspect-square';
  if (ratio === '4:5') return 'w-[200px] sm:w-[220px] aspect-[4/5]';
  return 'w-[175px] sm:w-[195px] aspect-[9/16]';
}

function resolveHostSupport(
  meta: FoundryDomainMetaItem,
  rendererReport: any,
): 'supported' | 'partial' | 'unsupported' {
  if (rendererReport?.supportedDomains?.includes(meta.id)) return 'supported';
  if (rendererReport?.unsupportedDomains?.includes(meta.id)) return 'unsupported';
  if (rendererReport?.partialDomains?.includes(meta.id)) return 'partial';
  return meta.hostSupport;
}

export const StyleChatArtifactCard: React.FC<StyleChatArtifactCardProps> = ({
  artifact,
  liveSources = [],
  onSkipToggleDomain,
  controller,
  defaultOpen = true,
  isPrimaryArtifact = true,
}) => {
  const [artifactExpanded, setArtifactExpanded] = useState(defaultOpen);
  const [fullscreenModal, setFullscreenModal] = useState(false);
  const [filter, setFilter] = useState<DomainFilter>('all');
  const [expandedDomain, setExpandedDomain] = useState<string>('visual_identity');
  const [copiedSpec, setCopiedSpec] = useState(false);

  // Collapsible sub-studios inside the same Chat Artifact
  const [verifyOpen, setVerifyOpen] = useState(true);
  const [publishOpen, setPublishOpen] = useState(true);
  const [showStoryboardImg, setShowStoryboardImg] = useState(false);

  // Local controlled form state synced to active style
  const [nameInput, setNameInput] = useState(artifact.styleName || '');
  const [descInput, setDescInput] = useState(artifact.styleDescription || '');
  const [prodType, setProdType] = useState<'2d' | '3d' | '2.5d'>(
    (artifact.productionType as any) === '3d' || (artifact.productionType as any) === '2.5d'
      ? (artifact.productionType as '3d' | '2.5d')
      : '2d',
  );
  const [categoryInput, setCategoryInput] = useState(artifact.styleCategory || 'Cinematic');
  const [visibilityChoice, setVisibilityChoice] = useState<'private' | 'public_review'>(
    artifact.visibility === 'curated_public' || artifact.visibility === 'submitted_review' || artifact.visibilityIntent === 'public_review'
      ? 'public_review'
      : 'private',
  );
  const [publicRightsChecked, setPublicRightsChecked] = useState(false);
  const [targetModeChoice, setTargetModeChoice] = useState<'create' | 'edit'>(
    artifact.preferredTargetMode === 'edit' ? 'edit' : 'create',
  );
  const [sampleDurationSec, setSampleDurationSec] = useState<number>(
    Number(artifact.latestPreview?.target_duration_sec) >= 10
      ? Math.min(30, Math.max(10, Number(artifact.latestPreview.target_duration_sec)))
      : 10,
  );
  const [sampleAspectRatio, setSampleAspectRatio] = useState<SampleAspect>(
    SAMPLE_RATIOS.includes(artifact.latestPreview?.aspect_ratio)
      ? artifact.latestPreview.aspect_ratio
      : '9:16',
  );
  const [selectedTestType, setSelectedTestType] = useState<TestRunType>('style_showcase');
  const [statusNotice, setStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setNameInput(artifact.styleName || '');
    setDescInput(artifact.styleDescription || '');
    setProdType(
      artifact.productionType === '3d' || artifact.productionType === '2.5d'
        ? artifact.productionType
        : '2d',
    );
    setCategoryInput(artifact.styleCategory || 'Cinematic');
    setVisibilityChoice(
      artifact.visibility === 'curated_public' ||
        artifact.visibility === 'submitted_review' ||
        artifact.visibilityIntent === 'public_review'
        ? 'public_review'
        : 'private',
    );
    setTargetModeChoice(artifact.preferredTargetMode === 'edit' ? 'edit' : 'create');
    if (artifact.latestPreview?.aspect_ratio && SAMPLE_RATIOS.includes(artifact.latestPreview.aspect_ratio)) {
      setSampleAspectRatio(artifact.latestPreview.aspect_ratio);
    }
    if (Number(artifact.latestPreview?.target_duration_sec) >= 10) {
      setSampleDurationSec(Math.min(30, Math.max(10, Number(artifact.latestPreview.target_duration_sec))));
    }
  }, [
    artifact.styleId,
    artifact.styleName,
    artifact.styleDescription,
    artifact.productionType,
    artifact.styleCategory,
    artifact.visibility,
    artifact.visibilityIntent,
    artifact.preferredTargetMode,
    artifact.latestPreview?.aspect_ratio,
    artifact.latestPreview?.target_duration_sec,
  ]);

  const spec14 = artifact.spec14Domains || {};
  const domainStates = artifact.domainStates || {};
  const mergedSources = liveSources.length > 0 ? liveSources : (artifact.sources || []);
  const coverageGaps: any[] = artifact.coverage?.gaps || [];
  const activeJob = artifact.activeJob || controller?.job || null;
  const isJobRunning = Boolean(
    activeJob && !['completed', 'failed', 'cancelled'].includes(String(activeJob.status || '')),
  );
  const currentStage = String(activeJob?.current_stage || activeJob?.status || '');
  const latestPreview = artifact.latestPreview ?? controller?.progressData?.latestPreviewForRevision ?? controller?.styleDetail?.latestPreview ?? null;
  const approvedForRev = Boolean(
    artifact.approval ||
      artifact.coverage?.assessments?.userApproval?.approved ||
      controller?.progressData?.approval,
  );
  const testCatalog: any[] = artifact.rendererReport?.testLabCatalog || [];
  const qaChecks: Array<{ check: string; passed: boolean; detail: string }> = safeParseJson(
    latestPreview?.qa_checks_json,
    [],
  );

  const stats = useMemo(() => {
    let extracted = 0;
    let total = 0;
    let skipped = 0;
    let needed = 0;
    let extractableProps = 0;
    for (const meta of TAXONOMY_14_DOMAINS) {
      total += meta.targetCount;
      const domState = domainStates[meta.id]?.state || 'detected';
      const isSkipped = domState === 'user_skipped' || domState === 'not_applicable';
      if (isSkipped) skipped += 1;
      const hostSup = resolveHostSupport(meta, artifact.rendererReport);
      if (!isSkipped && hostSup !== 'unsupported') {
        extractableProps += meta.targetCount;
      }
      const list = Object.values(spec14[meta.id] || {}) as any[];
      const got = list.filter((p) => p.classification !== 'missing').length;
      extracted += got;
      if (!isSkipped && hostSup !== 'unsupported') {
        needed += Math.max(0, meta.targetCount - got);
      }
    }
    return { extracted, total, skipped, needed, extractableProps };
  }, [artifact.rendererReport, domainStates, spec14]);

  const handleCopyJson = () => {
    const payload = {
      styleId: artifact.styleId,
      styleName: nameInput || artifact.styleName,
      description: descInput || artifact.styleDescription || '',
      productionType: prodType,
      styleCategory: categoryInput,
      visibility: visibilityChoice,
      preferredTargetMode: targetModeChoice,
      revisionNumber: artifact.revisionNumber,
      contentHash: artifact.contentHash,
      domainStates,
      spec14Domains: spec14,
    };
    navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    setCopiedSpec(true);
    setTimeout(() => setCopiedSpec(false), 1800);
  };

  const handleSaveAndVisibility = async () => {
    if (!controller || !artifact.styleId) return;
    const trimmedName = nameInput.trim();
    if (trimmedName.length < 2) {
      setStatusNotice({ ok: false, text: 'Enter a style name (at least 2 characters).' });
      return;
    }
    setStatusNotice(null);
    await controller.handleSaveMetadata({
      name: trimmedName,
      productionType: prodType,
      styleCategory: categoryInput.trim() || 'Cinematic',
      description: descInput.trim(),
      preferredTargetMode: targetModeChoice,
      visibilityIntent: visibilityChoice,
    });
    if (visibilityChoice === 'public_review') {
      if (!publicRightsChecked) {
        setStatusNotice({
          ok: true,
          text: 'Saved metadata; check rights confirmation & pass a 10–30s sample QA to submit Public Catalog review.',
        });
        return;
      }
      if (!latestPreview?.qa_passed) {
        setStatusNotice({
          ok: true,
          text: 'Saved metadata; render a passing 10–30s QA sample preview above before submitting Public Catalog.',
        });
        return;
      }
      await controller.handleSubmitPublic(
        descInput.trim() || `Public catalog submission for ${trimmedName}`,
        true,
      );
      setStatusNotice({ ok: true, text: 'Saved & submitted for Public Catalog moderation review.' });
    } else {
      setStatusNotice({ ok: true, text: 'Saved privately to My Styles.' });
    }
  };

  const handleRenderSampleOrTest = async () => {
    if (!controller || !artifact.styleId) return;
    setStatusNotice(null);
    const opts = { aspectRatio: sampleAspectRatio as AspectRatio, durationSec: sampleDurationSec };
    if (approvedForRev && selectedTestType !== 'style_showcase') {
      await controller.handleRunTestLab(selectedTestType, opts);
    } else if (approvedForRev && selectedTestType === 'style_showcase') {
      await controller.handleRunTestLab('style_showcase', opts);
    } else {
      await controller.handleRenderPreview({ ...opts, testType: selectedTestType });
    }
  };

  const renderDomainsBody = (gridColumnsClass: string) => (
    <div
      data-testid={isPrimaryArtifact ? 'foundry-intelligence-view' : 'foundry-intelligence-snapshot'}
      className="space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[var(--cc-text)] flex items-center gap-1.5 flex-wrap">
            <ScanSearch size={13} style={{ color: 'var(--cc-accent)' }} />
            <span>14-Domain Style Intelligence</span>
            {isJobRunning && (
              <span className="inline-flex items-center gap-1 px-2 py-0.2 rounded-full font-mono text-[9.5px] bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]">
                <Loader2 size={9} className="animate-spin" />
                {currentStage.replace(/_/g, ' ')} ({activeJob?.progress_pct ?? 0}%)
              </span>
            )}
          </div>
          <p className="text-[10.5px] text-[var(--cc-muted)] leading-snug mt-0.5">
            Extracted: <span className="text-[var(--cc-text)] font-mono">{stats.extracted}</span> · Extractable on host:{' '}
            <span className="text-[var(--cc-text)] font-mono">{stats.extractableProps}/{stats.total}</span> · Data needed:{' '}
            <span className="text-amber-400 font-mono">{stats.needed}</span> props
          </p>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1 flex-wrap">
          {(
            [
              { id: 'all', label: 'All (14)' },
              { id: 'extracted', label: 'Extracted' },
              { id: 'needs_data', label: `Needs Data` },
              { id: 'inferred', label: 'Inferred' },
              { id: 'skipped_or_missing', label: 'Skipped / Empty' },
            ] as Array<{ id: DomainFilter; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={isPrimaryArtifact && f.id === 'needs_data' ? 'artifact-filter-needs-data' : undefined}
              onClick={() => setFilter(f.id)}
              className={`px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors cursor-pointer ${
                filter === f.id
                  ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/14 text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live 14 Domains List — always renders even while job is analyzing */}
      <div className="space-y-1.5 max-h-[380px] overflow-y-auto claude-scroll pr-1">
        {TAXONOMY_14_DOMAINS.map((meta) => {
          const domState = domainStates[meta.id]?.state || (isJobRunning ? 'analyzing' : 'detected');
          const isSkipped = domState === 'user_skipped' || domState === 'not_applicable';
          const hostSup = resolveHostSupport(meta, artifact.rendererReport);
          const propsList = Object.values(spec14[meta.id] || {}) as any[];
          const hasSpec = propsList.length > 0;
          const extractedCount = propsList.filter((p) => p.classification !== 'missing').length;
          const inferredCount = propsList.filter((p) => p.classification === 'inferred').length;
          const missingCount = isSkipped
            ? 0
            : hasSpec
              ? propsList.filter((p) => p.classification === 'missing').length
              : hostSup === 'unsupported'
                ? 0
                : meta.targetCount;
          const domainGap = coverageGaps.find((g) => g.domain === meta.id);
          const isExtractingNow = isJobRunning && meta.stageKeys.includes(currentStage);

          if (filter === 'extracted' && extractedCount === 0) return null;
          if (filter === 'needs_data' && (isSkipped || missingCount === 0)) return null;
          if (filter === 'inferred' && inferredCount === 0) return null;
          if (filter === 'skipped_or_missing' && !isSkipped && extractedCount === meta.targetCount) return null;

          const isOpen = expandedDomain === meta.id;

          return (
            <div
              key={meta.id}
              data-testid={isPrimaryArtifact ? `artifact-domain-${meta.id}` : undefined}
              className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] overflow-hidden"
            >
              <div className="px-2.5 py-2 flex items-center justify-between gap-2 bg-[var(--cc-sidebar)]/80">
                <button
                  type="button"
                  onClick={() => setExpandedDomain(isOpen ? '' : meta.id)}
                  className="flex-1 text-left min-w-0 flex items-center gap-1.5 cursor-pointer"
                >
                  {isOpen ? (
                    <ChevronDown size={12} className="text-[var(--cc-muted)] shrink-0" />
                  ) : (
                    <ChevronRight size={12} className="text-[var(--cc-muted)] shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[11.5px] text-[var(--cc-text)]">
                        {meta.label}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                        ({extractedCount}/{meta.targetCount})
                      </span>
                      {isExtractingNow && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full font-mono text-[9px] bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]">
                          <Loader2 size={8} className="animate-spin" /> Extracting
                        </span>
                      )}
                      <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] uppercase border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
                        {domState.replace(/_/g, ' ')}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full font-mono text-[9px] uppercase ${
                          hostSup === 'supported'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : hostSup === 'partial'
                              ? 'bg-sky-500/15 text-sky-400'
                              : 'bg-rose-500/15 text-rose-400'
                        }`}
                      >
                        {hostSup === 'unsupported' ? 'Unsupported (2D)' : `Extractable: ${hostSup}`}
                      </span>
                      {missingCount > 0 && !isSkipped && (
                        <span className="px-1.5 py-0.2 rounded-full font-mono text-[9px] bg-amber-500/15 text-amber-400">
                          Needs {missingCount}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[var(--cc-muted)] truncate">{meta.description}</div>
                  </div>
                </button>

                {onSkipToggleDomain && artifact.styleId && (
                  <button
                    type="button"
                    data-testid={isPrimaryArtifact ? `skip-domain-${meta.id}` : undefined}
                    onClick={() => onSkipToggleDomain(meta.id, isSkipped ? 'detected' : 'user_skipped')}
                    className="px-2 py-0.5 rounded-xs border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] cursor-pointer shrink-0"
                  >
                    {isSkipped ? 'Enable' : 'Skip'}
                  </button>
                )}
              </div>

              {isOpen && (
                <div className="border-t border-[var(--cc-border)]">
                  {!isSkipped && missingCount > 0 && (
                    <div className="mx-2 mt-2 p-2 rounded-sm border border-amber-500/30 bg-amber-500/8 text-[10.5px] space-y-0.5">
                      <div className="font-medium text-amber-300 flex items-center gap-1">
                        <AlertCircle size={11} />
                        <span>
                          Data Needed ({missingCount} unmeasured): {domainGap?.missingOrConflict || `${missingCount} property target(s) await resource evidence`}
                        </span>
                      </div>
                      <div className="text-[var(--cc-muted)]">
                        {domainGap?.recommendedInput || meta.needsInputHint}
                      </div>
                    </div>
                  )}

                  {hasSpec ? (
                    <div className={`p-2 grid ${gridColumnsClass} gap-1.5`}>
                      {propsList.map((prop) => {
                        const evidenceStr = formatEvidenceLocation(prop, mergedSources);
                        const confLabel =
                          prop.confidence !== null && prop.confidence !== undefined
                            ? `${Math.round(Number(prop.confidence) * 100)}%`
                            : 'unverified';
                        return (
                          <div
                            key={prop.key}
                            className="p-2 rounded-sm border border-[var(--cc-border)]/70 bg-[var(--cc-card)] text-[10.5px] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-medium text-[var(--cc-text)] truncate">{prop.label}</span>
                              <span
                                className={`px-1.5 py-0.2 rounded-full font-mono text-[9px] shrink-0 ${
                                  prop.classification === 'measured'
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : prop.classification === 'inferred'
                                      ? 'bg-amber-500/15 text-amber-400'
                                      : prop.classification === 'observed' || prop.classification === 'user_defined'
                                        ? 'bg-sky-500/15 text-sky-400'
                                        : 'bg-zinc-500/15 text-[var(--cc-muted)]'
                                }`}
                              >
                                {prop.classification}
                              </span>
                            </div>

                            <div className="font-mono text-[10.5px] text-[var(--cc-text)] break-words">
                              {prop.value === null || prop.value === undefined
                                ? '—'
                                : typeof prop.value === 'object'
                                  ? JSON.stringify(prop.value)
                                  : `${prop.value}${prop.unit ? ` ${prop.unit}` : ''}`}
                            </div>

                            <div
                              className="text-[9.5px] font-mono text-[var(--cc-muted)] truncate"
                              title={evidenceStr}
                            >
                              evidence: {evidenceStr}
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[9.5px] font-mono text-[var(--cc-muted)]">
                              <span>renderer: {prop.rendererSupport || 'unverified'}</span>
                              <span>conf: {confLabel}</span>
                            </div>

                            {prop.uncertainty && (
                              <div className="text-[9.5px] text-amber-400/90 leading-snug">
                                {prop.uncertainty}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-2.5 text-[10.5px] text-[var(--cc-muted)]">
                      {isJobRunning
                        ? `Waiting for pipeline stage (${meta.stageKeys.join(' / ')}) to emit verified telemetry...`
                        : 'Stage reference resources to extract real measurements for this domain.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      {/* Inline Claude Code-style Artifact Block in Chat */}
      <div
        data-testid={isPrimaryArtifact ? 'style-chat-artifact-card' : 'style-chat-artifact-snapshot'}
        className="rounded-lg border border-[var(--cc-border-strong)] bg-[var(--cc-card)] overflow-hidden shadow-xs"
      >
        {/* Claude Code Artifact Title Bar */}
        <div className="px-3 py-2 bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 border-b border-[var(--cc-border)]">
          <button
            type="button"
            onClick={() => setArtifactExpanded((p) => !p)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <div className="w-7 h-7 rounded-sm border border-[var(--cc-border-strong)] bg-[var(--cc-card)] flex items-center justify-center shrink-0">
              <FileCode2 size={14} style={{ color: 'var(--cc-accent)' }} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[12px] font-semibold text-[var(--cc-text)] truncate">
                  {nameInput || artifact.styleName || 'Video Style Specification'}
                </span>
                <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
                  Rev v{artifact.revisionNumber ?? 1}
                </span>
                <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] uppercase border border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-text)]">
                  {prodType}
                </span>
                <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-muted)]">
                  {visibilityChoice === 'public_review' ? 'Public Review' : 'Private'}
                </span>
              </div>
              <div className="text-[10.5px] font-mono text-[var(--cc-muted)] truncate">
                Style Artifact · {stats.extracted}/{stats.total} extracted · {stats.needed} needed
                {artifact.coverage?.overallApplicableCoveragePct !== undefined
                  ? ` · ${artifact.coverage.overallApplicableCoveragePct}% evidence`
                  : ''}
                {latestPreview?.qa_passed
                  ? ` · QA PASS (${latestPreview.aspect_ratio || '9:16'} ${Number(latestPreview.measured_duration_sec || latestPreview.target_duration_sec || 10).toFixed(0)}s)`
                  : ''}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleCopyJson}
              title="Copy structured 14-domain style spec JSON"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              {copiedSpec ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
              <span className="hidden sm:inline">{copiedSpec ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              onClick={() => setFullscreenModal(true)}
              title="Expand style artifact viewer"
              className="p-1.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              <Maximize2 size={11} />
            </button>

            <button
              type="button"
              aria-expanded={artifactExpanded}
              onClick={() => setArtifactExpanded((p) => !p)}
              title={artifactExpanded ? 'Collapse artifact details' : 'Expand artifact details'}
              className="p-1.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              {artifactExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          </div>
        </div>

        {/* Inline Expanded Artifact Body */}
        {artifactExpanded && (
          <div className="p-3 bg-[var(--cc-card)] space-y-3">
            {/* A. 14-Domain Style Intelligence & Data Needed */}
            {renderDomainsBody('grid-cols-1 md:grid-cols-2')}

            {/* B. Style Test Verification & 10-30s Multi-Aspect Sample Video */}
            {artifact.styleId && (
              <div
                data-testid={isPrimaryArtifact ? 'artifact-test-verification-panel' : undefined}
                className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setVerifyOpen((p) => !p)}
                  className="w-full px-3 py-2 bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-left cursor-pointer border-b border-[var(--cc-border)]/70"
                >
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--cc-text)]">
                    <ShieldCheck size={13} style={{ color: 'var(--cc-accent)' }} />
                    <span>Style Test Verification &amp; 10–30s Sample Video</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.2 rounded-full font-mono text-[9.5px] ${
                        latestPreview?.qa_passed
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {latestPreview?.qa_passed ? 'QA Verified' : 'Awaiting Sample QA'}
                    </span>
                    {verifyOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </div>
                </button>

                {verifyOpen && (
                  <div className="p-2.5 space-y-2.5 text-[11px]">
                    {/* Sample Ratio + Duration + Verification Test Selector */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono text-[var(--cc-muted)] uppercase">Aspect Ratio</div>
                        <div className="flex gap-1 flex-wrap">
                          {SAMPLE_RATIOS.map((r) => (
                            <button
                              key={r}
                              type="button"
                              data-testid={isPrimaryArtifact ? `sample-ratio-${r}` : undefined}
                              onClick={() => setSampleAspectRatio(r)}
                              className={`px-2 py-1 rounded-sm border font-mono text-[10px] cursor-pointer ${
                                sampleAspectRatio === r
                                  ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-semibold'
                                  : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                              }`}
                            >
                              {r}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono text-[var(--cc-muted)] uppercase">
                          <span>Sample Duration</span>
                          <span className="text-[var(--cc-text)] font-semibold">{sampleDurationSec}s</span>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={30}
                          step={1}
                          data-testid={isPrimaryArtifact ? 'sample-duration-input' : undefined}
                          value={sampleDurationSec}
                          onChange={(e) => setSampleDurationSec(Number(e.target.value))}
                          className="w-full accent-[var(--cc-accent)] cursor-pointer"
                        />
                        <div className="flex justify-between text-[9px] font-mono text-[var(--cc-muted)]">
                          <span>10s</span>
                          <span>20s</span>
                          <span>30s</span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-[10px] font-mono text-[var(--cc-muted)] uppercase">Verification Suite</div>
                        <select
                          value={selectedTestType}
                          onChange={(e) => setSelectedTestType(e.target.value as TestRunType)}
                          className="w-full px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] text-[var(--cc-text)]"
                        >
                          {(testCatalog.length > 0
                            ? testCatalog
                            : [
                                { testType: 'style_showcase', label: 'Style Showcase (Deterministic)' },
                                { testType: 'typography_test', label: 'Typography & Safe Zone' },
                                { testType: 'motion_test', label: 'Cut Rhythm & Motion' },
                                { testType: 'audio_test', label: 'Audio LUFS & Ducking' },
                                { testType: 'full_scene_test', label: 'Full Deterministic Sequence' },
                                { testType: 'script_to_video_test', label: 'Script-to-Video Alignment' },
                              ]
                          ).map((t: any) => (
                            <option key={t.testType} value={t.testType}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Approve + Render Sample/Test Buttons */}
                    {controller && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {!approvedForRev && (
                          <button
                            type="button"
                            data-testid={isPrimaryArtifact ? 'artifact-approve-revision-btn' : undefined}
                            disabled={controller.approvingRev}
                            onClick={() => void controller.handleApproveRevision()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[10.5px] font-medium hover:bg-[var(--cc-sidebar)] disabled:opacity-45 cursor-pointer"
                          >
                            {controller.approvingRev ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} className="text-emerald-400" />}
                            <span>Approve Revision v{artifact.revisionNumber ?? 1}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? 'artifact-render-sample-btn' : undefined}
                          disabled={controller.renderingPreview}
                          onClick={() => void handleRenderSampleOrTest()}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-control text-[10.5px] font-semibold text-white disabled:opacity-45 cursor-pointer"
                          style={{ backgroundColor: 'var(--cc-accent)' }}
                        >
                          {controller.renderingPreview ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                          <span>Render {sampleDurationSec}s {sampleAspectRatio} &amp; Verify QA</span>
                        </button>
                      </div>
                    )}

                    {/* Check-by-check QA Results + Playable Dynamic-Aspect Preview */}
                    {latestPreview && (
                      <div className="space-y-2 pt-1.5 border-t border-[var(--cc-border)]">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                            Latest Sample: {latestPreview.aspect_ratio || '9:16'} ·{' '}
                            {Number(latestPreview.measured_duration_sec || latestPreview.target_duration_sec || 10).toFixed(1)}s ·{' '}
                            {latestPreview.width || 720}×{latestPreview.height || 1280}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowStoryboardImg((p) => !p)}
                            className="px-2 py-0.5 rounded-control border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                          >
                            {showStoryboardImg ? 'Show Video' : 'Show Storyboard'}
                          </button>
                        </div>

                        <div className="flex flex-col md:flex-row gap-2.5 items-start">
                          <div className="flex justify-center bg-black/55 rounded-media p-2 border border-[var(--cc-border)] shrink-0">
                            {!showStoryboardImg ? (
                              <video
                                key={latestPreview.id}
                                data-testid={isPrimaryArtifact ? 'artifact-preview-video' : undefined}
                                controls
                                playsInline
                                preload="metadata"
                                poster={`/api/reverse-engineering/previews/${encodeURIComponent(latestPreview.id)}/media/poster`}
                                src={`/api/reverse-engineering/previews/${encodeURIComponent(latestPreview.id)}/media/video`}
                                className={`${previewAspectClass(latestPreview.aspect_ratio)} rounded-sm bg-black object-contain`}
                              />
                            ) : (
                              <img
                                src={`/api/reverse-engineering/previews/${encodeURIComponent(latestPreview.id)}/media/storyboard`}
                                alt="Verified Sample Storyboard"
                                className="w-[260px] rounded-sm object-contain bg-black"
                              />
                            )}
                          </div>

                          {qaChecks.length > 0 && (
                            <div
                              data-testid={isPrimaryArtifact ? 'artifact-qa-checks' : undefined}
                              className="flex-1 w-full space-y-1"
                            >
                              <div className="text-[10px] font-mono uppercase text-[var(--cc-muted)]">
                                Verification QA Checks
                              </div>
                              {qaChecks.map((chk, idx) => (
                                <div
                                  key={idx}
                                  className="px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-[10px] font-mono"
                                >
                                  <span className="truncate text-[var(--cc-text)]">{chk.check}</span>
                                  <span className={chk.passed ? 'text-emerald-400 shrink-0' : 'text-rose-400 shrink-0'}>
                                    {chk.passed ? 'PASS' : 'FAIL'} · {chk.detail}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* C. Name, Description, Video Style Type, Public/Private & Run in Create/Edit Mode */}
            {artifact.styleId && (
              <div
                data-testid={isPrimaryArtifact ? 'artifact-save-launch-panel' : undefined}
                className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setPublishOpen((p) => !p)}
                  className="w-full px-3 py-2 bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-left cursor-pointer border-b border-[var(--cc-border)]/70"
                >
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--cc-text)]">
                    <Sparkles size={13} style={{ color: 'var(--cc-accent)' }} />
                    <span>Name, Visibility (Private / Public) &amp; Launch Video Mode</span>
                  </div>
                  {publishOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>

                {publishOpen && (
                  <div className="p-2.5 space-y-2.5 text-[11px]">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                          Style Name
                        </label>
                        <input
                          type="text"
                          data-testid={isPrimaryArtifact ? 'artifact-style-name-input' : undefined}
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          placeholder="Name your video style..."
                          className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11.5px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                          Video Style Type &amp; Category
                        </label>
                        <div className="flex items-center gap-1.5">
                          <div className="flex rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-0.5 shrink-0">
                            {(['2d', '3d', '2.5d'] as const).map((pt) => (
                              <button
                                key={pt}
                                type="button"
                                onClick={() => setProdType(pt)}
                                className={`px-2 py-1 rounded-sm text-[10px] font-mono uppercase cursor-pointer ${
                                  prodType === pt
                                    ? 'bg-[var(--cc-accent)]/20 text-[var(--cc-text)] font-semibold'
                                    : 'text-[var(--cc-muted)]'
                                }`}
                              >
                                {pt}
                              </button>
                            ))}
                          </div>
                          <input
                            type="text"
                            value={categoryInput}
                            onChange={(e) => setCategoryInput(e.target.value)}
                            list={isPrimaryArtifact ? 're-style-category-list' : undefined}
                            placeholder="Category..."
                            className="flex-1 min-w-0 px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                          />
                          {isPrimaryArtifact && (
                            <datalist id="re-style-category-list">
                              {SUGGESTED_CATEGORIES.map((c) => (
                                <option key={c} value={c} />
                              ))}
                            </datalist>
                          )}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                        Description &amp; Creative Notes
                      </label>
                      <input
                        type="text"
                        data-testid={isPrimaryArtifact ? 'artifact-style-desc-input' : undefined}
                        value={descInput}
                        onChange={(e) => setDescInput(e.target.value)}
                        placeholder="Describe color, cut cadence, caption placement, or target production use..."
                        className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                      />
                    </div>

                    {/* Private vs Public Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--cc-border)]/70">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono uppercase text-[var(--cc-muted)]">Visibility:</span>
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? 'artifact-visibility-private' : undefined}
                          onClick={() => setVisibilityChoice('private')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border text-[10.5px] cursor-pointer ${
                            visibilityChoice === 'private'
                              ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-medium'
                              : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                          }`}
                        >
                          <Lock size={10} />
                          <span>Private</span>
                        </button>
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? 'artifact-visibility-public' : undefined}
                          onClick={() => setVisibilityChoice('public_review')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-sm border text-[10.5px] cursor-pointer ${
                            visibilityChoice === 'public_review'
                              ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-medium'
                              : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                          }`}
                        >
                          <Globe size={10} />
                          <span>Public Catalog</span>
                        </button>
                      </div>

                      {controller && (
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? 'artifact-save-style-btn' : undefined}
                          disabled={controller.savingMetadata || controller.submittingPublic}
                          onClick={() => void handleSaveAndVisibility()}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] hover:bg-[var(--cc-sidebar)] text-[11px] font-semibold text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                        >
                          {(controller.savingMetadata || controller.submittingPublic) ? (
                            <Loader2 size={11} className="animate-spin" />
                          ) : (
                            <CheckCircle2 size={11} className="text-emerald-400" />
                          )}
                          <span>{visibilityChoice === 'public_review' ? 'Save & Submit Public' : 'Save Private Style'}</span>
                        </button>
                      )}
                    </div>

                    {visibilityChoice === 'public_review' && (
                      <label className="flex items-start gap-2 text-[10.5px] text-[var(--cc-muted)] cursor-pointer p-2 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                        <input
                          type="checkbox"
                          checked={publicRightsChecked}
                          onChange={(e) => setPublicRightsChecked(e.target.checked)}
                          className="mt-0.5 accent-[var(--cc-accent)]"
                        />
                        <span>
                          Certify rights ownership and submit passing 10–30s original-demo preview for admin catalog verification (B-01 governed).
                        </span>
                      </label>
                    )}

                    {/* Target Execution Workflow: Create Mode vs Edit Mode */}
                    {controller && (
                      <div className="pt-2 border-t border-[var(--cc-border)] space-y-1.5">
                        <div className="text-[10px] font-mono uppercase text-[var(--cc-muted)]">
                          Select Video Production Mode Using This Style
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            data-testid={isPrimaryArtifact ? 'artifact-launch-create-btn' : undefined}
                            disabled={controller.applyingMode !== null}
                            onClick={() => {
                              setTargetModeChoice('create');
                              void controller.handleApplyAndPinStyle(artifact.styleId!, 'create');
                            }}
                            className="p-2.5 rounded-md border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-accent)] text-left transition-colors disabled:opacity-45 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-1.5 font-semibold text-[11px] text-[var(--cc-text)]">
                              <span className="inline-flex items-center gap-1.5">
                                <Sparkles size={12} style={{ color: 'var(--cc-accent)' }} />
                                Create Mode
                              </span>
                              {controller.applyingMode === 'create' && <Loader2 size={11} className="animate-spin" />}
                            </div>
                            <div className="text-[10px] text-[var(--cc-muted)] mt-0.5">
                              Generate full video with script &amp; voiceover in this extracted style.
                            </div>
                          </button>

                          <button
                            type="button"
                            data-testid={isPrimaryArtifact ? 'artifact-launch-edit-btn' : undefined}
                            disabled={controller.applyingMode !== null}
                            onClick={() => {
                              setTargetModeChoice('edit');
                              void controller.handleApplyAndPinStyle(artifact.styleId!, 'edit');
                            }}
                            className="p-2.5 rounded-md border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-accent)] text-left transition-colors disabled:opacity-45 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-1.5 font-semibold text-[11px] text-[var(--cc-text)]">
                              <span className="inline-flex items-center gap-1.5">
                                <Scissors size={12} style={{ color: 'var(--cc-accent)' }} />
                                Edit Mode
                              </span>
                              {controller.applyingMode === 'edit' && <Loader2 size={11} className="animate-spin" />}
                            </div>
                            <div className="text-[10px] text-[var(--cc-muted)] mt-0.5">
                              Apply this style onto your raw footage and edit that video cleanly.
                            </div>
                          </button>
                        </div>
                      </div>
                    )}

                    {statusNotice && (
                      <div
                        className={`text-[10.5px] px-2.5 py-1.5 rounded-sm border ${
                          statusNotice.ok
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        }`}
                      >
                        {statusNotice.text}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expanded Modal View Inside Chat */}
      {fullscreenModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Style Intelligence Artifact"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
          onClick={() => setFullscreenModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[88vh] rounded-xl border border-[var(--cc-border-strong)] bg-[var(--cc-card)] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 bg-[var(--cc-sidebar)] border-b border-[var(--cc-border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Film size={14} style={{ color: 'var(--cc-accent)' }} />
                <span className="font-semibold text-[13px] text-[var(--cc-text)] truncate">
                  {nameInput || artifact.styleName || 'Video Style Specification'} — 14-Domain Artifact
                </span>
                <span className="font-mono text-[10.5px] text-[var(--cc-muted)]">
                  Rev v{artifact.revisionNumber ?? 1}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  {copiedSpec ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                  <span>{copiedSpec ? 'Copied JSON' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreenModal(false)}
                  aria-label="Close expanded artifact"
                  className="p-1.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                >
                  <Minimize2 size={13} />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto claude-scroll p-4">
              {renderDomainsBody('grid-cols-1 md:grid-cols-2 lg:grid-cols-3')}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
