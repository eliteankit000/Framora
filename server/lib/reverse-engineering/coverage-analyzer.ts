import {
  TAXONOMY_14_DOMAINS,
  type DomainStatesMap,
  type StyleDomainId,
  type StylePropertyRecord,
} from './taxonomy-154.ts';
import type { RendererCapabilityReport } from './renderer-mapper.ts';

export const COVERAGE_FORMULA_VERSION = '1.0' as const;

export interface DomainCoverageSummary {
  domain: StyleDomainId;
  label: string;
  state: string;
  applicableCount: number;
  measuredCount: number;
  observedCount: number;
  inferredCount: number;
  userDefinedCount: number;
  missingCount: number;
  unsupportedCount: number;
  coveragePct: number | null;
}

export interface CoverageGapRecommendation {
  domain: StyleDomainId;
  propertyKey: string;
  missingOrConflict: string;
  whyItMatters: string;
  recommendedInput: string;
  priority: 'essential' | 'optional';
}

export interface StyleFourAssessments {
  evidenceCoverage: { pct: number; formulaVersion: string; status: 'strong' | 'usable' | 'low' };
  rendererCompatibility: { supportedPct: number; unsupportedCount: number; status: 'compatible' | 'partial' | 'limited' };
  previewQa: { hasPreview: boolean; passed: boolean; staleForRevision: boolean };
  userApproval: { approved: boolean; revisionId: string | null; contentHash: string | null };
}

export interface StyleCoverageReport {
  formulaVersion: string;
  analyzedAt: string;
  overallApplicableCoveragePct: number;
  counts: {
    taxonomyTargets: number;
    applicableProperties: number;
    measured: number;
    observed: number;
    inferred: number;
    userDefined: number;
    missing: number;
    notApplicableOrSkipped: number;
    unsupported: number;
    unverified: number;
    conflicts: number;
  };
  domains: DomainCoverageSummary[];
  gaps: CoverageGapRecommendation[];
  previewGate: {
    canApproveForPreview: boolean;
    blockedReasons: string[];
    warnings: string[];
  };
  assessments: StyleFourAssessments;
}

/**
 * Computes versioned applicable style coverage (never dividing by hardcoded 154 when domains are skipped/N/A).
 * Inferred values carry 0.5 weight vs 1.0 for measured/observed/user-defined and are reported separately.
 */
export function computeStyleCoverageReport(params: {
  propertyRecords: StylePropertyRecord[];
  domainStates: DomainStatesMap;
  rendererReport: RendererCapabilityReport;
  conflicts?: any[];
  previewStatus?: { hasPreview: boolean; passed: boolean; staleForRevision: boolean };
  approvalStatus?: { approved: boolean; revisionId: string | null; contentHash: string | null };
}): StyleCoverageReport {
  const byDomain = new Map<StyleDomainId, StylePropertyRecord[]>();
  for (const d of TAXONOMY_14_DOMAINS) byDomain.set(d.id, []);
  for (const r of params.propertyRecords) {
    const arr = byDomain.get(r.domain);
    if (arr) arr.push(r);
  }

  let applicableTotal = 0;
  let weightedCovered = 0;
  let measured = 0;
  let observed = 0;
  let inferred = 0;
  let userDefined = 0;
  let missing = 0;
  let notApplicableOrSkipped = 0;
  let unsupported = 0;
  let unverified = 0;

  let supportedInApplicable = 0;

  const domainSummaries: DomainCoverageSummary[] = [];
  const gaps: CoverageGapRecommendation[] = [];

  for (const meta of TAXONOMY_14_DOMAINS) {
    const state = params.domainStates[meta.id]?.state ?? 'detected';
    const props = byDomain.get(meta.id) || [];

    if (state === 'not_applicable' || state === 'user_skipped') {
      notApplicableOrSkipped += props.length;
      domainSummaries.push({
        domain: meta.id,
        label: meta.label,
        state,
        applicableCount: 0,
        measuredCount: 0,
        observedCount: 0,
        inferredCount: 0,
        userDefinedCount: 0,
        missingCount: 0,
        unsupportedCount: 0,
        coveragePct: null,
      });
      continue;
    }

    let dMeasured = 0;
    let dObserved = 0;
    let dInferred = 0;
    let dUser = 0;
    let dMissing = 0;
    let dUnsupported = 0;
    let dWeight = 0;

    for (const p of props) {
      applicableTotal++;
      if (p.rendererSupport === 'supported') supportedInApplicable++;
      if (p.rendererSupport === 'unsupported') {
        unsupported++;
        dUnsupported++;
      }
      if (p.rendererSupport === 'unverified') unverified++;

      if (p.classification === 'measured') {
        measured++;
        dMeasured++;
        dWeight += 1.0;
      } else if (p.classification === 'observed') {
        observed++;
        dObserved++;
        dWeight += 1.0;
      } else if (p.classification === 'user_defined') {
        userDefined++;
        dUser++;
        dWeight += 1.0;
      } else if (p.classification === 'inferred') {
        inferred++;
        dInferred++;
        dWeight += 0.5;
      } else {
        missing++;
        dMissing++;
      }
    }

    weightedCovered += dWeight;
    const domPct = props.length > 0 ? Math.round((dWeight / props.length) * 100) : 0;

    if (dMissing === props.length && props.length > 0) {
      gaps.push({
        domain: meta.id,
        propertyKey: `${meta.id}.*`,
        missingOrConflict: `No direct evidence extracted for ${meta.label}`,
        whyItMatters: `Renderer uses fallback defaults for ${meta.label.toLowerCase()} unless specified or skipped`,
        recommendedInput: meta.id.includes('audio') || meta.id === 'music_direction' || meta.id === 'voice_sync'
          ? 'Attach an audio/video file with an audible track or skip this domain if silent'
          : 'Upload reference clip/image or provide rule instructions (or skip domain if irrelevant)',
        priority: meta.id === 'visual_identity' || meta.id === 'editing_language' ? 'essential' : 'optional',
      });
    }

    domainSummaries.push({
      domain: meta.id,
      label: meta.label,
      state,
      applicableCount: props.length,
      measuredCount: dMeasured,
      observedCount: dObserved,
      inferredCount: dInferred,
      userDefinedCount: dUser,
      missingCount: dMissing,
      unsupportedCount: dUnsupported,
      coveragePct: domPct,
    });
  }

  const overallPct = applicableTotal > 0 ? Math.round((weightedCovered / applicableTotal) * 100) : 0;
  const supportedPct = applicableTotal > 0 ? Math.round((supportedInApplicable / applicableTotal) * 100) : 100;
  const conflictCount = Array.isArray(params.conflicts) ? params.conflicts.length : 0;

  const blockedReasons: string[] = [];
  if (!params.rendererReport.ffmpegAvailable) {
    blockedReasons.push('FFmpeg media renderer unavailable on worker host');
  }
  if (applicableTotal === 0 || (measured + observed + userDefined + inferred) === 0) {
    blockedReasons.push('No applicable properties extracted yet; upload resources or enter style rules first');
  }

  const warnings: string[] = [];
  if (conflictCount > 0) {
    warnings.push(`${conflictCount} multi-source convention conflict(s) flagged for review`);
  }
  if (unsupported > 0) {
    warnings.push(`${unsupported} property target(s) are unsupported in the bundled 2D renderer (${params.rendererReport.rendererVersion})`);
  }
  if (inferred > 0) {
    warnings.push(`${inferred} property value(s) are inferred estimates and carry uncertainty notes`);
  }

  const previewInfo = params.previewStatus || { hasPreview: false, passed: false, staleForRevision: false };
  const approvalInfo = params.approvalStatus || { approved: false, revisionId: null, contentHash: null };

  return {
    formulaVersion: COVERAGE_FORMULA_VERSION,
    analyzedAt: new Date().toISOString(),
    overallApplicableCoveragePct: overallPct,
    counts: {
      taxonomyTargets: params.propertyRecords.length,
      applicableProperties: applicableTotal,
      measured,
      observed,
      inferred,
      userDefined,
      missing,
      notApplicableOrSkipped,
      unsupported,
      unverified,
      conflicts: conflictCount,
    },
    domains: domainSummaries,
    gaps,
    previewGate: {
      canApproveForPreview: blockedReasons.length === 0,
      blockedReasons,
      warnings,
    },
    assessments: {
      evidenceCoverage: {
        pct: overallPct,
        formulaVersion: COVERAGE_FORMULA_VERSION,
        status: overallPct >= 65 ? 'strong' : overallPct >= 30 ? 'usable' : 'low',
      },
      rendererCompatibility: {
        supportedPct,
        unsupportedCount: unsupported,
        status: supportedPct >= 50 ? 'compatible' : supportedPct > 0 ? 'partial' : 'limited',
      },
      previewQa: previewInfo,
      userApproval: approvalInfo,
    },
  };
}
