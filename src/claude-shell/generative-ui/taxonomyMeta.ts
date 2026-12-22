export interface FoundryDomainMetaItem {
  id: string;
  label: string;
  targetCount: number;
  description: string;
  hostSupport: 'supported' | 'partial' | 'unsupported';
  stageKeys: string[];
  needsInputHint: string;
}

export interface StyleArtifactSourceMeta {
  id: string;
  filename?: string;
  original_name?: string;
  user_label?: string;
  resource_type?: string;
  source_role?: string;
}

export const TAXONOMY_14_DOMAINS: FoundryDomainMetaItem[] = [
  {
    id: 'visual_identity',
    label: 'Visual Identity',
    targetCount: 15,
    description: 'Palette, contrast, exposure roll-off, grain, textures & cohesion',
    hostSupport: 'supported',
    stageKeys: ['extracting_media', 'analyzing_visual', 'aggregating_set', 'compiling_ast'],
    needsInputHint: 'Attach reference video clips or still keyframes to extract color palette & contrast curve.',
  },
  {
    id: 'camera_system',
    label: 'Camera System',
    targetCount: 12,
    description: 'Shot size, angle, lens optics, DOF, motion cadence & focus pulls',
    hostSupport: 'partial',
    stageKeys: ['analyzing_visual', 'aggregating_set'],
    needsInputHint: 'Supply camera movement clips or specify lens/motion rules (optical DOF uses partial heuristics).',
  },
  {
    id: 'animation_system',
    label: 'Animation System',
    targetCount: 15,
    description: 'Motion style, keyframes, easing, secondary motion & rigging',
    hostSupport: 'partial',
    stageKeys: ['analyzing_visual', 'compiling_ast'],
    needsInputHint: 'Attach animated clips or describe motion easing/overshoot curves in brief notes.',
  },
  {
    id: 'production_geometry',
    label: 'Production Geometry (2D/3D/2.5D)',
    targetCount: 8,
    description: 'Dimensionality, layer construction, depth, perspective & parallax',
    hostSupport: 'partial',
    stageKeys: ['validating', 'analyzing_visual', 'compiling_ast'],
    needsInputHint: 'Select 2D / 3D / 2.5D style type and supply layered backgrounds or spatial video refs.',
  },
  {
    id: 'character_system',
    label: 'Character System (Conditional)',
    targetCount: 15,
    description: 'Character identity, anatomy, skin/hair/clothing & expression rig',
    hostSupport: 'unsupported',
    stageKeys: ['analyzing_visual'],
    needsInputHint: 'Conditional: upload character turnaround sheets (3D skeletal rigs unsupported on bundled 2D renderer — Skip if non-character).',
  },
  {
    id: 'materials_lighting',
    label: 'Materials & Lighting',
    targetCount: 15,
    description: 'Surface roughness, metallic response, key/fill/rim & shadows',
    hostSupport: 'unsupported',
    stageKeys: ['analyzing_visual'],
    needsInputHint: 'Attach lit reference frames or lighting guide (3D PBR shaders unsupported on bundled 2D renderer — Skip if flat 2D).',
  },
  {
    id: 'editing_language',
    label: 'Editing Language',
    targetCount: 10,
    description: 'Shot duration, cut cadence, transitions, montage & match-cuts',
    hostSupport: 'supported',
    stageKeys: ['extracting_media', 'analyzing_visual', 'aggregating_set', 'compiling_ast'],
    needsInputHint: 'Attach multi-cut video clips (at least 2+ shots) to measure cuts/min & transition cadence.',
  },
  {
    id: 'typography_graphics',
    label: 'Typography & Graphics',
    targetCount: 10,
    description: 'Font family, scale, tracking, subtitle placement & motion',
    hostSupport: 'supported',
    stageKeys: ['analyzing_visual', 'compiling_ast'],
    needsInputHint: 'Attach captioned video, font files, or specify subtitle placement & kinetic font styling.',
  },
  {
    id: 'effects_compositing',
    label: 'Effects & Compositing',
    targetCount: 10,
    description: 'Particles, blur, glow, masks, blend modes & overlays',
    hostSupport: 'partial',
    stageKeys: ['analyzing_visual', 'rendering_preview'],
    needsInputHint: 'Attach graded overlay/vignette reference frames or describe composite effects.',
  },
  {
    id: 'sound_design',
    label: 'Sound Design',
    targetCount: 10,
    description: 'Foley, SFX palette, ambience, reverb, dynamic range & transient sync',
    hostSupport: 'partial',
    stageKeys: ['analyzing_audio', 'aggregating_set'],
    needsInputHint: 'Upload an audio track or video with an audio stream to measure loudness & SFX transients (or Skip if silent).',
  },
  {
    id: 'music_direction',
    label: 'Music Direction',
    targetCount: 8,
    description: 'Tempo BPM, rhythm, mood, instrumentation & beat sync',
    hostSupport: 'partial',
    stageKeys: ['analyzing_audio', 'compiling_ast'],
    needsInputHint: 'Attach music track or video with underscore to detect BPM, mood & ducking envelope (or Skip).',
  },
  {
    id: 'voice_sync',
    label: 'Voice & Synchronization',
    targetCount: 8,
    description: 'Vocal pace, pauses, word timing, lip-sync & voice EQ',
    hostSupport: 'partial',
    stageKeys: ['analyzing_audio', 'compiling_ast'],
    needsInputHint: 'Attach voiceover audio/script/SRT transcript to calibrate speaking WPM & word-level pacing (or Skip).',
  },
  {
    id: 'timeline_scene_rules',
    label: 'Timeline & Scene Rules',
    targetCount: 8,
    description: 'Track layout, hierarchy, duration bounds & audio overlaps',
    hostSupport: 'supported',
    stageKeys: ['aggregating_set', 'compiling_ast'],
    needsInputHint: 'Attach script/storyboard or full sequence to infer scene structure & duration limits.',
  },
  {
    id: 'rendering_qa',
    label: 'Rendering & QA',
    targetCount: 10,
    description: 'Resolution, aspect ratio, FPS, codec & frame/audio validation',
    hostSupport: 'supported',
    stageKeys: ['validating', 'rendering_preview', 'verifying_qa'],
    needsInputHint: 'Select sample aspect ratio (9:16, 16:9, 1:1, 4:5) & duration (10-30s) and run Test Verification.',
  },
];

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
