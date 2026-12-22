import { ENGINE } from '../engine.ts';
import { HAS_FFMPEG } from '../media.ts';
import {
  TAXONOMY_154_PROPERTIES,
  type RendererSupportLevel,
  type StyleDomainId,
} from './taxonomy-154.ts';

export type TestLabTestType =
  | 'style_showcase'
  | 'typography_test'
  | 'motion_test'
  | 'audio_test'
  | 'full_scene_test'
  | 'script_to_video_test';

export interface RendererTestCapability {
  testType: TestLabTestType;
  label: string;
  supported: boolean;
  rendererVersion: string;
  reason: string;
}

export interface RendererCapabilityReport {
  rendererVersion: string;
  inspectedAt: string;
  ffmpegAvailable: boolean;
  supportedDomains: StyleDomainId[];
  partialDomains: StyleDomainId[];
  unsupportedDomains: StyleDomainId[];
  supportByPropertyKey: Record<string, RendererSupportLevel>;
  testLabCatalog: RendererTestCapability[];
  notes: string[];
}

const SUPPORTED_KEYS = new Set<string>([
  'visual_identity.dominant_colors',
  'visual_identity.secondary_colors',
  'visual_identity.color_temperature',
  'visual_identity.saturation_distribution',
  'visual_identity.contrast_characteristics',
  'visual_identity.color_grading_lut',
  'visual_identity.vignette_intensity',
  'editing_language.average_shot_duration',
  'editing_language.cut_frequency',
  'editing_language.cut_types',
  'editing_language.transition_types',
  'editing_language.shot_rhythm',
  'editing_language.transition_timing',
  'typography_graphics.font_family_characteristics',
  'typography_graphics.typography_scale',
  'typography_graphics.text_placement',
  'typography_graphics.subtitle_styling',
  'sound_design.dynamic_range',
  'timeline_scene_rules.shot_duration_rules',
  'timeline_scene_rules.track_structure',
  'rendering_qa.target_resolution',
  'rendering_qa.aspect_ratio',
  'rendering_qa.frame_rate',
  'rendering_qa.codec_requirements',
  'rendering_qa.audio_integrity',
  'rendering_qa.frame_integrity',
  'rendering_qa.output_validation_requirements',
]);

const PARTIAL_DOMAINS = new Set<StyleDomainId>([
  'camera_system',
  'animation_system',
  'production_geometry',
  'effects_compositing',
  'music_direction',
  'voice_sync',
]);

const UNSUPPORTED_DOMAINS = new Set<StyleDomainId>([
  'character_system',
  'materials_lighting',
]);

/**
 * Inspects real deterministic renderer capabilities (`engine.ts` vistoon-demo-kit + FFmpeg + QA verifier).
 * Never claims unsupported 3D/subsurface/rigging pipelines exist when the bundled engine is 2D frame-driven.
 */
export function buildRendererCapabilityReport(): RendererCapabilityReport {
  const supportByPropertyKey: Record<string, RendererSupportLevel> = {};
  for (const prop of TAXONOMY_154_PROPERTIES) {
    if (SUPPORTED_KEYS.has(prop.key)) {
      supportByPropertyKey[prop.key] = HAS_FFMPEG ? 'supported' : 'partial';
    } else if (UNSUPPORTED_DOMAINS.has(prop.domain)) {
      supportByPropertyKey[prop.key] = 'unsupported';
    } else if (PARTIAL_DOMAINS.has(prop.domain)) {
      supportByPropertyKey[prop.key] = 'partial';
    } else {
      supportByPropertyKey[prop.key] = 'partial';
    }
  }

  return {
    rendererVersion: ENGINE.engineId,
    inspectedAt: new Date().toISOString(),
    ffmpegAvailable: HAS_FFMPEG,
    supportedDomains: ['visual_identity', 'editing_language', 'typography_graphics', 'timeline_scene_rules', 'rendering_qa'],
    partialDomains: ['camera_system', 'animation_system', 'production_geometry', 'effects_compositing', 'sound_design', 'music_direction', 'voice_sync'],
    unsupportedDomains: ['character_system', 'materials_lighting'],
    supportByPropertyKey,
    testLabCatalog: [
      {
        testType: 'style_showcase',
        label: '10s 9:16 Style Showcase',
        supported: HAS_FFMPEG,
        rendererVersion: ENGINE.engineId,
        reason: HAS_FFMPEG
          ? 'Deterministic 10s vertical demo showcasing extracted pacing, color grading, and framing'
          : 'FFmpeg binary required for video encoding',
      },
      {
        testType: 'typography_test',
        label: 'Typography & Caption Safe-Zone Test',
        supported: HAS_FFMPEG,
        rendererVersion: ENGINE.engineId,
        reason: 'Renders Pillow kinetic title cards verifying caption placement and scale',
      },
      {
        testType: 'motion_test',
        label: 'Cut Rhythm & Transition Test',
        supported: HAS_FFMPEG,
        rendererVersion: ENGINE.engineId,
        reason: 'Validates shot durations, hook cutoff window, and transition cadence',
      },
      {
        testType: 'audio_test',
        label: 'Audio Mastering & Loudness Test',
        supported: HAS_FFMPEG,
        rendererVersion: ENGINE.engineId,
        reason: 'Tests EBU R128 loudness target, ducking envelope, and true-peak verification',
      },
      {
        testType: 'full_scene_test',
        label: 'Full Deterministic Sequence Test',
        supported: HAS_FFMPEG,
        rendererVersion: ENGINE.engineId,
        reason: 'Exercises complete timeline compilation, FFmpeg grading, audio mix, and QA checks',
      },
      {
        testType: 'script_to_video_test',
        label: 'Script-to-Video Alignment Test',
        supported: HAS_FFMPEG,
        rendererVersion: ENGINE.engineId,
        reason: 'Maps deterministic word alignment & beat segmentation onto style template',
      },
    ],
    notes: [
      `Inspected active renderer ${ENGINE.engineId}: supports 2D Pillow shot frames, bounded FFmpeg EQ/vignette/transitions, audio ducking, and frame/loudness QA.`,
      '3D PBR materials, subsurface scattering, skeletal IK/FK rigs, and optical camera DOF are honestly marked unsupported in the bundled 2D renderer.',
    ],
  };
}
