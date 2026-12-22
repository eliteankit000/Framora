import type { DomainStatesMap } from './taxonomy-154.ts';

export type MilestoneStatus = 'completed' | 'active' | 'pending' | 'skipped' | 'invalidated';

export interface StyleMilestoneStep {
  pct: number;
  key: string;
  label: string;
  status: MilestoneStatus;
  detail?: string;
}

export interface StyleProgressSummary {
  overallPct: number;
  completedCount: number;
  totalApplicableCount: number;
  invalidatedCount: number;
  milestones: StyleMilestoneStep[];
}

/**
 * Evaluates evidence-backed 0% -> 100% progress in strict 5% increments (Spec §14).
 * Progress reflects actual completed database records — never simulated timers.
 * Skipped / N/A domains become `skipped`; upstream resource changes invalidate stale preview/QA steps.
 */
export function evaluateStyleMilestones(params: {
  styleCreated: boolean;
  hasValidSources: boolean;
  hasProbedMedia: boolean;
  hasScriptsOrTextAnalyzed: boolean;
  domainsConfirmed: boolean;
  domainStates: DomainStatesMap;
  hasSpecAssembled: boolean;
  hasRendererMapped: boolean;
  hasDemoPlanPrepared: boolean;
  hasRenderedPreviewForCurrentRev: boolean;
  hasPassedVisualQaForCurrentRev: boolean;
  hasPassedAudioQaForCurrentRev: boolean;
  hasRevisionsOrRefinements: boolean;
  hasFinalValidation: boolean;
  hasSavedApprovedRevision: boolean;
  previewStaleFromUpstreamChange?: boolean;
}): StyleProgressSummary {
  const isSkipped = (d: keyof DomainStatesMap) => {
    const s = params.domainStates[d]?.state;
    return s === 'not_applicable' || s === 'user_skipped';
  };
  const domainDone = (d: keyof DomainStatesMap) =>
    params.hasSpecAssembled && !isSkipped(d) && (params.domainStates[d]?.state === 'detected' || params.domainStates[d]?.state === 'inferred');

  const stale = Boolean(params.previewStaleFromUpstreamChange);

  const defs: Array<{ pct: number; key: string; label: string; na?: boolean; done: boolean; invalidated?: boolean }> = [
    { pct: 0, key: 'created', label: 'Style project created', done: params.styleCreated },
    { pct: 5, key: 'inputs_validated', label: 'Inputs validated', done: params.hasValidSources },
    { pct: 10, key: 'metadata_inspected', label: 'Resource metadata/media inspected', done: params.hasProbedMedia },
    { pct: 15, key: 'scripts_analyzed', label: 'References, scripts & narration analyzed', na: !params.hasScriptsOrTextAnalyzed && params.hasSpecAssembled, done: params.hasScriptsOrTextAnalyzed },
    { pct: 20, key: 'domains_confirmed', label: 'Requirements & applicable domains confirmed', done: params.domainsConfirmed },
    { pct: 25, key: 'visual_identity', label: 'Visual identity analyzed', na: isSkipped('visual_identity'), done: domainDone('visual_identity') },
    { pct: 30, key: 'camera_composition', label: 'Camera / composition analyzed', na: isSkipped('camera_system'), done: domainDone('camera_system') },
    { pct: 35, key: 'motion_animation', label: 'Motion / animation analyzed', na: isSkipped('animation_system'), done: domainDone('animation_system') },
    { pct: 40, key: 'editing_transitions', label: 'Editing / transitions analyzed', na: isSkipped('editing_language'), done: domainDone('editing_language') },
    { pct: 45, key: 'typography_graphics', label: 'Typography / graphics analyzed', na: isSkipped('typography_graphics'), done: domainDone('typography_graphics') },
    { pct: 50, key: 'audio_music', label: 'Audio / music analyzed', na: isSkipped('sound_design') && isSkipped('music_direction'), done: domainDone('sound_design') || domainDone('music_direction') },
    { pct: 55, key: 'narrative_sync', label: 'Narrative / synchronization analyzed', na: isSkipped('voice_sync') && isSkipped('timeline_scene_rules'), done: domainDone('voice_sync') || domainDone('timeline_scene_rules') },
    { pct: 60, key: 'unified_spec', label: 'Unified specification assembled', done: params.hasSpecAssembled },
    { pct: 65, key: 'renderer_mapped', label: 'Renderer compatibility assessed', done: params.hasRendererMapped },
    { pct: 70, key: 'demo_planned', label: 'Demo assets and scene plan prepared', done: params.hasDemoPlanPrepared },
    { pct: 75, key: 'first_preview', label: 'First preview rendered', done: !stale && params.hasRenderedPreviewForCurrentRev, invalidated: stale },
    { pct: 80, key: 'visual_qa', label: 'Visual QA completed', done: !stale && params.hasPassedVisualQaForCurrentRev, invalidated: stale },
    { pct: 85, key: 'audio_qa', label: 'Audio / sync QA completed', na: isSkipped('sound_design') && isSkipped('music_direction') && isSkipped('voice_sync'), done: !stale && params.hasPassedAudioQaForCurrentRev, invalidated: stale },
    { pct: 90, key: 'revisions_done', label: 'User revisions completed', done: params.hasRevisionsOrRefinements },
    { pct: 95, key: 'final_validated', label: 'Final validation completed', done: !stale && params.hasFinalValidation, invalidated: stale },
    { pct: 100, key: 'approved_saved', label: 'Approved style revision saved', done: !stale && params.hasSavedApprovedRevision, invalidated: stale },
  ];

  let highestCompletedPct = 0;
  let completedCount = 0;
  let totalApplicable = 0;
  let invalidatedCount = 0;
  let assignedActive = false;

  const milestones: StyleMilestoneStep[] = defs.map((d) => {
    if (d.na) {
      return { pct: d.pct, key: d.key, label: d.label, status: 'skipped', detail: 'Not applicable / skipped' };
    }
    totalApplicable++;
    if (d.invalidated) {
      invalidatedCount++;
      return { pct: d.pct, key: d.key, label: d.label, status: 'invalidated', detail: 'Invalidated by newer resources or edits' };
    }
    if (d.done) {
      completedCount++;
      if (d.pct > highestCompletedPct) highestCompletedPct = d.pct;
      return { pct: d.pct, key: d.key, label: d.label, status: 'completed' };
    }
    if (!assignedActive) {
      assignedActive = true;
      return { pct: d.pct, key: d.key, label: d.label, status: 'active' };
    }
    return { pct: d.pct, key: d.key, label: d.label, status: 'pending' };
  });

  // Compute true nearest-5% overall progress based on completed applicable steps
  const pct = totalApplicable > 0 ? Math.min(100, Math.round(((completedCount / totalApplicable) * 100) / 5) * 5) : 0;

  return {
    overallPct: params.hasSavedApprovedRevision && !stale ? 100 : pct,
    completedCount,
    totalApplicableCount: totalApplicable,
    invalidatedCount,
    milestones,
  };
}
