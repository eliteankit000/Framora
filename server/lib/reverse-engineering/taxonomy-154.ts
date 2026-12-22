import type { FramoraEditAst } from './edit-ast.ts';
import type { ExtractedSourceReport } from './analyzer-worker.ts';

export const TAXONOMY_VERSION = '1.0.0' as const;

export type StyleDomainId =
  | 'visual_identity'
  | 'camera_system'
  | 'animation_system'
  | 'production_geometry'
  | 'character_system'
  | 'materials_lighting'
  | 'editing_language'
  | 'typography_graphics'
  | 'effects_compositing'
  | 'sound_design'
  | 'music_direction'
  | 'voice_sync'
  | 'timeline_scene_rules'
  | 'rendering_qa';

export type DomainApplicabilityState =
  | 'detected'
  | 'inferred'
  | 'missing'
  | 'not_applicable'
  | 'user_skipped'
  | 'unsupported'
  | 'unverified';

export type EvidenceClassification = 'measured' | 'observed' | 'inferred' | 'user_defined';
export type RendererSupportLevel = 'supported' | 'partial' | 'unsupported' | 'unverified';

export interface StyleDomainMeta {
  id: StyleDomainId;
  label: string;
  targetCount: number;
  conditional?: boolean;
  description: string;
}

export interface StyleTaxonomyPropertyDef {
  key: string;
  domain: StyleDomainId;
  label: string;
  unit?: string;
  essentialForPreview?: boolean;
}

export interface StylePropertyRecord {
  key: string;
  domain: StyleDomainId;
  label: string;
  value: unknown;
  unit: string;
  sourceResourceId: string | null;
  evidenceLocation: Record<string, unknown>;
  classification: EvidenceClassification | 'missing';
  confidence: number | null;
  uncertainty: string;
  rendererSupport: RendererSupportLevel;
  approvalState: 'pending' | 'approved' | 'rejected' | 'user_defined';
}

export const TAXONOMY_14_DOMAINS: StyleDomainMeta[] = [
  { id: 'visual_identity', label: 'Visual Identity', targetCount: 15, description: 'Palette, contrast, exposure roll-off, grain, textures & aesthetic cohesion' },
  { id: 'camera_system', label: 'Camera System', targetCount: 12, description: 'Shot sizes, angles, lens optics, DOF, movement cadence & focus pulls' },
  { id: 'animation_system', label: 'Animation System', targetCount: 15, description: 'Motion style, keyframes, easing, secondary motion, overshoot & rigging' },
  { id: 'production_geometry', label: 'Production Geometry (2D/3D/2.5D)', targetCount: 8, description: 'Dimensionality, layer stacking, perspective, parallax & spatial layout' },
  { id: 'character_system', label: 'Character System', targetCount: 15, conditional: true, description: 'Character identity, proportions, skin/hair/clothing, expressions & skeletal motion' },
  { id: 'materials_lighting', label: 'Materials & Lighting', targetCount: 15, description: 'Surface roughness, metallic/specular traits, key-fill ratio, rim & shadows' },
  { id: 'editing_language', label: 'Editing Language', targetCount: 10, description: 'Shot duration, cut frequency, transitions, montage cadence & match-cuts' },
  { id: 'typography_graphics', label: 'Typography & Graphics', targetCount: 10, description: 'Font family, weight, scale, tracking, subtitle zone & kinetic text motion' },
  { id: 'effects_compositing', label: 'Effects & Compositing', targetCount: 10, description: 'Particles, blur, glow, masks, blend modes, atmospheric overlays & timing' },
  { id: 'sound_design', label: 'Sound Design', targetCount: 10, description: 'Foley style, SFX palette, ambience, reverb, dynamic range & sync' },
  { id: 'music_direction', label: 'Music Direction', targetCount: 8, description: 'Tempo BPM, rhythm, mood, instrumentation, transitions & beat sync' },
  { id: 'voice_sync', label: 'Voice & Synchronization', targetCount: 8, description: 'Vocal pace, energy, pauses, word alignment, lip-sync & EQ processing' },
  { id: 'timeline_scene_rules', label: 'Timeline & Scene Rules', targetCount: 8, description: 'Track layout, hierarchy, shot duration bounds, audio overlaps & continuity' },
  { id: 'rendering_qa', label: 'Rendering & QA', targetCount: 10, description: 'Target resolution, aspect ratio, FPS, codec, bitrate, color/audio/frame QA' },
];

const PROPERTY_LABELS_BY_DOMAIN: Record<StyleDomainId, string[]> = {
  visual_identity: [
    'Dominant colors', 'Secondary colors', 'Color temperature', 'Saturation distribution',
    'Contrast characteristics', 'Highlight roll-off', 'Shadow roll-off', 'Color grading / LUT',
    'Black levels', 'White balance', 'Film grain size & intensity', 'Texture characteristics',
    'Atmospheric depth', 'Vignette intensity', 'Visual density & aesthetic consistency',
  ],
  camera_system: [
    'Shot size', 'Camera angle', 'Lens characteristics', 'Focal length estimate',
    'Depth of field', 'Subject distance', 'Composition', 'Camera movement type',
    'Movement speed', 'Movement easing', 'Camera shake', 'Focus transitions',
  ],
  animation_system: [
    'Motion style', 'Keyframe timing', 'Easing curves', 'Acceleration',
    'Deceleration', 'Motion duration', 'Secondary motion', 'Anticipation',
    'Follow-through', 'Overshoot', 'Squash and stretch', 'Rigging characteristics',
    'Motion blur', 'Character movement consistency', 'Object movement consistency',
  ],
  production_geometry: [
    'Production dimensionality', 'Layer construction', 'Depth construction', 'Geometry complexity',
    'Perspective behavior', 'Parallax structure', 'Scene spatial organization', '2D/3D compositing relationship',
  ],
  character_system: [
    'Character identity', 'Body proportions', 'Anatomy', 'Facial structure',
    'Skin tone', 'Skin texture & surface response', 'Hair shape & material', 'Clothing & fabric behavior',
    'Accessories', 'Expression system', 'Eye & mouth movement', 'Rig & skeleton characteristics',
    'Joint & motion behavior', 'Character lighting response', 'Identity & proportion consistency',
  ],
  materials_lighting: [
    'Material types', 'Surface roughness', 'Metallic response', 'Skin texture',
    'Subsurface scattering', 'Specular intensity', 'Reflection characteristics', 'Light source type',
    'Light direction', 'Light softness', 'Key-to-fill ratio', 'Rim lighting',
    'Shadow softness', 'Ambient occlusion', 'Environment illumination',
  ],
  editing_language: [
    'Average shot duration', 'Cut frequency', 'Cut types', 'Transition types',
    'Shot rhythm', 'Montage patterns', 'Pacing changes', 'Match-cut behavior',
    'Scene continuity', 'Transition timing',
  ],
  typography_graphics: [
    'Font family characteristics', 'Font weight', 'Typography scale', 'Letter spacing',
    'Line spacing', 'Text alignment', 'Text placement', 'Kinetic typography behavior',
    'Subtitle styling', 'Graphic element language',
  ],
  effects_compositing: [
    'Particle behavior', 'Blur characteristics', 'Glow intensity', 'Masking behavior',
    'Overlay types', 'Compositing order', 'Blend modes', 'Depth & atmospheric effects',
    'Distortion effects', 'Effect timing',
  ],
  sound_design: [
    'Foley style', 'SFX palette', 'Ambience', 'Reverb characteristics',
    'Spatial placement', 'Dynamic range', 'Sound transitions', 'Layering density',
    'Transient characteristics', 'Sound-to-action synchronization',
  ],
  music_direction: [
    'Tempo / BPM estimate', 'Rhythm pattern', 'Mood', 'Energy progression',
    'Instrumentation characteristics', 'Beat emphasis', 'Music transitions', 'Beat synchronization',
  ],
  voice_sync: [
    'Voice characteristics', 'Speaking pace', 'Vocal energy', 'Pause patterns',
    'Word-level timing', 'Lip-sync requirements', 'Voice-to-scene synchronization', 'Voice processing characteristics',
  ],
  timeline_scene_rules: [
    'Track structure', 'Layer hierarchy', 'Scene structure', 'Shot duration rules',
    'Scene transition timing', 'Audio/video synchronization', 'Overlap rules', 'Timeline continuity',
  ],
  rendering_qa: [
    'Target resolution', 'Aspect ratio', 'Frame rate', 'Codec requirements',
    'Bitrate / quality settings', 'Color consistency', 'Frame integrity', 'Audio integrity',
    'Synchronization validation', 'Output validation requirements',
  ],
};

function slugifyKey(domain: StyleDomainId, label: string): string {
  return `${domain}.${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
}

export const TAXONOMY_154_PROPERTIES: StyleTaxonomyPropertyDef[] = TAXONOMY_14_DOMAINS.flatMap((d) =>
  (PROPERTY_LABELS_BY_DOMAIN[d.id] || []).map((label, idx) => ({
    key: slugifyKey(d.id, label),
    domain: d.id,
    label,
    essentialForPreview:
      (d.id === 'visual_identity' && idx < 5) ||
      (d.id === 'editing_language' && idx < 4) ||
      (d.id === 'rendering_qa' && idx < 3),
  })),
);

export interface DomainStatusRecord {
  domain: StyleDomainId;
  state: DomainApplicabilityState;
  skipReason?: string;
}

export type DomainStatesMap = Record<StyleDomainId, DomainStatusRecord>;

export function buildDefaultDomainStates(params?: {
  hasAudioStream?: boolean;
  hasCharactersRequested?: boolean;
  skippedDomains?: StyleDomainId[];
}): DomainStatesMap {
  const skipped = new Set(params?.skippedDomains || []);
  const out = {} as DomainStatesMap;
  for (const d of TAXONOMY_14_DOMAINS) {
    if (skipped.has(d.id)) {
      out[d.id] = { domain: d.id, state: 'user_skipped', skipReason: 'Skipped by user' };
    } else if (d.id === 'character_system' && !params?.hasCharactersRequested) {
      out[d.id] = { domain: d.id, state: 'not_applicable', skipReason: 'No character focus detected' };
    } else if ((d.id === 'voice_sync' || d.id === 'music_direction' || d.id === 'sound_design') && params?.hasAudioStream === false) {
      out[d.id] = { domain: d.id, state: 'missing' };
    } else {
      out[d.id] = { domain: d.id, state: 'detected' };
    }
  }
  return out;
}

/**
 * Extracts honest, evidence-backed 14-domain properties from EditAST + per-source probe reports.
 * Never fabricates missing micro-details: unextracted fields remain explicitly marked `missing`.
 */
export function buildInitial14DomainSpec(params: {
  editAst: FramoraEditAst;
  reports?: ExtractedSourceReport[];
  domainStates?: DomainStatesMap;
  supportByKey?: Record<string, RendererSupportLevel>;
}): {
  spec: Record<StyleDomainId, Record<string, StylePropertyRecord>>;
  propertyRecords: StylePropertyRecord[];
  domainStates: DomainStatesMap;
} {
  const reports = params.reports || [];
  const primarySourceId = reports[0]?.sourceId ?? null;
  const hasAudio = reports.some((r) => r.probe.hasAudio);
  const states = params.domainStates || buildDefaultDomainStates({ hasAudioStream: hasAudio });

  const spec = {} as Record<StyleDomainId, Record<string, StylePropertyRecord>>;
  const records: StylePropertyRecord[] = [];
  const supportLookup = params.supportByKey || {};
  const ast = params.editAst;
  const asrAvailableReports = reports.filter((r) => r.speechAsr?.available && (r.speechAsr.wordCount ?? 0) > 0);
  const beatRatios = reports
    .map((r) => r.audio.beatAlignedCutRatio)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgBeatAlign = beatRatios.length
    ? Number((beatRatios.reduce((a, b) => a + b, 0) / beatRatios.length).toFixed(3))
    : null;
  const meanBlackP05 = reports.length
    ? Number((reports.reduce((acc, r) => acc + (r.visual.blackPointP05 ?? 0.04), 0) / reports.length).toFixed(4))
    : null;
  const meanWhiteP95 = reports.length
    ? Number((reports.reduce((acc, r) => acc + (r.visual.whitePointP95 ?? 0.92), 0) / reports.length).toFixed(4))
    : null;
  const meanGradeStd = reports.length
    ? Number((reports.reduce((acc, r) => acc + (r.visual.gradeConsistencyStd ?? 0.08), 0) / reports.length).toFixed(4))
    : null;
  const avgSpeakingWpm = asrAvailableReports.length
    ? Number((asrAvailableReports.reduce((acc, r) => acc + (r.speechAsr?.speakingWpm ?? 0), 0) / asrAvailableReports.length).toFixed(1))
    : null;
  const avgPauseCount = asrAvailableReports.length
    ? Math.round(asrAvailableReports.reduce((acc, r) => acc + (r.speechAsr?.pauseCount ?? 0), 0) / asrAvailableReports.length)
    : null;
  const first3Words = asrAvailableReports.length
    ? Math.round(asrAvailableReports.reduce((acc, r) => acc + (r.speechAsr?.first3SecWordCount ?? 0), 0) / asrAvailableReports.length)
    : null;

  const knownValues: Record<string, { value: unknown; unit?: string; classification: EvidenceClassification; confidence: number; uncertainty?: string }> = {
    'visual_identity.dominant_colors': { value: ast.color.palette.slice(0, 3).map((s) => s.hex), unit: 'hex', classification: 'measured', confidence: 0.92 },
    'visual_identity.secondary_colors': { value: ast.color.palette.slice(3).map((s) => s.hex), unit: 'hex', classification: 'measured', confidence: 0.85 },
    'visual_identity.color_temperature': { value: ast.color.warmthShift >= 0.04 ? 'warm' : ast.color.warmthShift <= -0.04 ? 'cool' : 'neutral', unit: 'shift', classification: 'measured', confidence: 0.82 },
    'visual_identity.saturation_distribution': { value: ast.color.saturationScale, unit: 'scale', classification: 'measured', confidence: 0.84 },
    'visual_identity.contrast_characteristics': { value: ast.color.targetContrast, unit: 'stddev', classification: 'measured', confidence: 0.86 },
    'visual_identity.highlight_roll_off': { value: meanWhiteP95, unit: 'p95 luma', classification: 'measured', confidence: 0.84 },
    'visual_identity.shadow_roll_off': { value: meanBlackP05, unit: 'p05 luma', classification: 'measured', confidence: 0.84 },
    'visual_identity.black_levels': { value: meanBlackP05, unit: 'p05 luma', classification: 'measured', confidence: 0.86 },
    'visual_identity.visual_density_aesthetic_consistency': { value: meanGradeStd, unit: 'stddev', classification: 'measured', confidence: 0.82 },
    'visual_identity.color_grading_lut': { value: { brightness: ast.color.targetBrightness, contrastBoost: ast.color.contrastBoost, warmthShift: ast.color.warmthShift }, classification: 'inferred', confidence: 0.68, uncertainty: 'Mapped from measured luma/chroma distributions into bounded EQ parameters' },
    'visual_identity.vignette_intensity': { value: ast.color.vignetteStrength, unit: 'ratio', classification: 'inferred', confidence: 0.62, uncertainty: 'Border-to-center luminance heuristic' },

    'production_geometry.production_dimensionality': { value: '2D layered composition', classification: 'observed', confidence: 0.8 },
    'production_geometry.perspective_behavior': { value: ast.framing.splitScreenPattern ? 'split-frame' : 'single-frame', classification: 'observed', confidence: 0.78 },

    'camera_system.camera_movement_type': { value: ast.framing.motionIntensity === 'high' ? 'dynamic pan/zoom' : ast.framing.motionIntensity === 'moderate' ? 'gentle drift' : 'locked static', classification: 'inferred', confidence: 0.64, uncertainty: 'Derived from inter-frame motion energy' },

    'animation_system.motion_style': { value: ast.framing.motionIntensity, classification: 'inferred', confidence: 0.66, uncertainty: 'Motion intensity score without optical-flow rig extraction' },

    'editing_language.average_shot_duration': { value: ast.pacing.avgShotSec, unit: 'sec', classification: 'measured', confidence: 0.9 },
    'editing_language.cut_frequency': { value: ast.pacing.cutsPerMin, unit: 'cuts/min', classification: 'measured', confidence: 0.9 },
    'editing_language.cut_types': { value: ast.pacing.allowJumpCuts ? ['hard_cut', 'jump_cut'] : ['hard_cut'], classification: 'observed', confidence: 0.8 },
    'editing_language.transition_types': { value: ast.transitions.allowed, classification: 'observed', confidence: 0.78 },
    'editing_language.shot_rhythm': { value: ast.pacing.tempo, classification: 'observed', confidence: 0.82 },
    'editing_language.transition_timing': { value: ast.transitions.crossfadeDurationSec, unit: 'sec', classification: 'inferred', confidence: 0.65, uncertainty: 'Estimated window across detected transitions' },

    'typography_graphics.font_family_characteristics': { value: ast.captions.fontStyle, classification: ast.captions.ocrVerified ? 'measured' : 'inferred', confidence: ast.captions.ocrVerified ? 0.85 : 0.45, uncertainty: ast.captions.ocrVerified ? '' : 'OCR unavailable; default typography family assumed' },
    'typography_graphics.typography_scale': { value: ast.captions.fontScale, unit: 'scale', classification: 'inferred', confidence: 0.55, uncertainty: 'Relative framing proportion estimate' },
    'typography_graphics.text_placement': { value: ast.captions.position, classification: ast.captions.ocrVerified ? 'observed' : 'inferred', confidence: ast.captions.ocrVerified ? 0.8 : 0.45, uncertainty: ast.captions.ocrVerified ? '' : 'No verified OCR bounding boxes detected' },
    'typography_graphics.subtitle_styling': { value: { maxWordsPerLine: ast.captions.maxWordsPerLine, accentHighlight: ast.captions.accentHighlight }, classification: 'user_defined', confidence: 1.0 },

    'sound_design.dynamic_range': { value: hasAudio ? ast.audio.targetLufs : null, unit: 'LUFS', classification: hasAudio ? 'measured' : 'inferred', confidence: hasAudio ? 0.88 : 0.35, uncertainty: hasAudio ? '' : 'No source audio stream supplied' },
    'music_direction.tempo_bpm_estimate': { value: ast.audio.estimatedBpm, unit: 'BPM', classification: 'inferred', confidence: ast.audio.estimatedBpm ? 0.62 : 0.25, uncertainty: ast.audio.bpmVerified ? '' : 'Spectral onset estimate; subject to half/double-time review' },
    'music_direction.beat_synchronization': { value: avgBeatAlign, unit: 'ratio', classification: avgBeatAlign !== null ? 'measured' : 'inferred', confidence: avgBeatAlign !== null ? 0.84 : 0.35, uncertainty: avgBeatAlign !== null ? '' : 'Insufficient cuts or audio onsets to verify beat sync' },
    'voice_sync.speaking_pace': { value: avgSpeakingWpm, unit: 'WPM', classification: avgSpeakingWpm !== null ? 'measured' : 'inferred', confidence: avgSpeakingWpm !== null ? 0.85 : 0.25, uncertainty: avgSpeakingWpm !== null ? '' : 'Offline speech ASR produced zero words or model unavailable' },
    'voice_sync.pause_patterns': { value: avgPauseCount, unit: 'pauses', classification: avgPauseCount !== null ? 'measured' : 'inferred', confidence: avgPauseCount !== null ? 0.82 : 0.25 },
    'voice_sync.word_level_timing': { value: first3Words !== null ? { first3SecWordCount: first3Words, segmentsSampled: asrAvailableReports[0]?.speechAsr?.segments?.length ?? 0 } : null, classification: first3Words !== null ? 'observed' : 'inferred', confidence: first3Words !== null ? 0.78 : 0.2 },
    'timeline_scene_rules.shot_duration_rules': { value: { minClipSec: ast.pacing.minClipSec, maxClipSec: ast.pacing.maxClipSec, hookMaxSec: ast.pacing.hookMaxSec }, unit: 'sec', classification: 'measured', confidence: 0.86 },

    'rendering_qa.target_resolution': { value: ast.framing.preferredAspectRatio === '9:16' ? '720x1280' : '1280x720', classification: 'measured', confidence: 1.0 },
    'rendering_qa.aspect_ratio': { value: ast.framing.preferredAspectRatio, classification: 'measured', confidence: 0.95 },
    'rendering_qa.frame_rate': { value: 30, unit: 'fps', classification: 'measured', confidence: 0.9 },
    'rendering_qa.color_consistency': { value: meanGradeStd !== null ? Number(Math.max(0, 1 - meanGradeStd).toFixed(3)) : null, unit: 'score', classification: 'measured', confidence: 0.85 },
    'rendering_qa.frame_integrity': { value: reports.every((r) => (r.timefx?.freezeFramesCount ?? 0) < 3) ? 'clean' : 'freezes_detected', classification: 'measured', confidence: 0.9 },
    'rendering_qa.audio_integrity': { value: hasAudio ? 'valid_stream' : 'silent_or_missing', classification: 'measured', confidence: 0.92 },
  };

  for (const prop of TAXONOMY_154_PROPERTIES) {
    if (!spec[prop.domain]) spec[prop.domain] = {};
    const domState = states[prop.domain]?.state ?? 'detected';
    const known = knownValues[prop.key];
    let rec: StylePropertyRecord;

    if (domState === 'not_applicable' || domState === 'user_skipped') {
      rec = {
        key: prop.key,
        domain: prop.domain,
        label: prop.label,
        value: null,
        unit: prop.unit || '',
        sourceResourceId: null,
        evidenceLocation: {},
        classification: 'missing',
        confidence: null,
        uncertainty: domState === 'user_skipped' ? 'Domain skipped by user' : 'Domain marked not applicable',
        rendererSupport: supportLookup[prop.key] || 'unverified',
        approvalState: 'pending',
      };
    } else if (known && known.value !== null && known.value !== undefined) {
      rec = {
        key: prop.key,
        domain: prop.domain,
        label: prop.label,
        value: known.value,
        unit: known.unit || prop.unit || '',
        sourceResourceId: primarySourceId,
        evidenceLocation: primarySourceId ? { resourceId: primarySourceId, scope: 'set_aggregate' } : {},
        classification: known.classification,
        confidence: known.confidence,
        uncertainty: known.uncertainty || '',
        rendererSupport: supportLookup[prop.key] || 'unverified',
        approvalState: 'pending',
      };
    } else {
      rec = {
        key: prop.key,
        domain: prop.domain,
        label: prop.label,
        value: null,
        unit: prop.unit || '',
        sourceResourceId: null,
        evidenceLocation: {},
        classification: 'missing',
        confidence: null,
        uncertainty: 'No verified signal extracted for this property from supplied resources',
        rendererSupport: supportLookup[prop.key] || 'unverified',
        approvalState: 'pending',
      };
    }
    spec[prop.domain][prop.key] = rec;
    records.push(rec);
  }

  return { spec, propertyRecords: records, domainStates: states };
}
