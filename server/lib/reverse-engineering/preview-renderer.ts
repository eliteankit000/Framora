import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { STORAGE_DIR } from '../../db.ts';
import {
  ENGINE,
  compileTimeline,
  encodeVideo,
  masterVideo,
  mixAudio,
  renderShotFrames,
  renderStoryboardSheet,
  runQualityChecks,
  type Episode,
} from '../engine.ts';
import { ffmpeg } from '../media.ts';
import { sha256Hex } from '../canonical-hash.ts';
import { compileEditAstForPreview, type FramoraEditAst, type RePreviewAspectRatio } from './edit-ast.ts';
import type { TestLabTestType } from './renderer-mapper.ts';

export const FRAMORA_ORIGINAL_DEMO_PACK = {
  packId: 'framora-demo-vertical-v1',
  title: 'FRAMORA Original Demo • Reverse-Engineered Style Preview',
  attribution: '100% Original FRAMORA procedural demo frames & synthesized audio bed — zero third-party pixels reused.',
  beats: [
    'FRAMORA Original Demo: Opening Hook Timing',
    'Reverse-Engineered Beat Cut Rhythm',
    'Extracted Palette & Contrast Grade',
    'Pacing Window & Motion Cadence',
    'Caption Zone Safe-Area Framing',
    'Normalized Audio & Final Master Out',
  ],
};

export interface RenderedStylePreviewResult {
  demoPackId: string;
  testType: TestLabTestType;
  aspectRatio: RePreviewAspectRatio;
  targetDurationSec: number;
  measuredDurationSec: number;
  width: number;
  height: number;
  rendererVersion: string;
  videoStorageKey: string;
  storyboardStorageKey: string;
  posterStorageKey: string;
  outputSha256: string;
  qaReport: Awaited<ReturnType<typeof runQualityChecks>>;
  qaChecks: Array<{ check: string; passed: boolean; detail: string }>;
  qaPassed: boolean;
}

/**
 * Renders a bounded 10-30s preview in any supported aspect ratio ('9:16' | '16:9' | '1:1' | '4:5')
 * using FRAMORA's deterministic engine (`engine.ts`) and FRAMORA original demo content only —
 * never copying reference video frames or external copyrighted media.
 */
export async function renderStyleSamplePreview(params: {
  styleProfileId: string;
  styleName: string;
  revisionId: string;
  revisionNumber: number;
  projectId: string;
  editAst: FramoraEditAst;
  testType?: TestLabTestType;
  aspectRatio?: RePreviewAspectRatio;
  durationSec?: number;
}): Promise<RenderedStylePreviewResult> {
  const aspectRatio: RePreviewAspectRatio = params.aspectRatio ?? '9:16';
  const targetDurationSec = Math.max(10, Math.min(30, Math.round(Number(params.durationSec ?? 10) || 10)));
  const testType: TestLabTestType = params.testType ?? 'style_showcase';
  const compiled = compileEditAstForPreview(params.editAst, { aspectRatio, durationSec: targetDurationSec });
  const aspectSlug = compiled.aspectRatio.replace(':', 'x');
  const previewDirRel = path.join('re-previews', params.styleProfileId, params.revisionId);
  const previewDirAbs = path.join(STORAGE_DIR, previewDirRel);
  const workDir = path.join(STORAGE_DIR, 'cache', 're-preview', `${params.revisionId}-${aspectSlug}-${targetDurationSec}-${Date.now()}`);
  const framesDir = path.join(workDir, 'frames');
  const cacheDir = path.join(STORAGE_DIR, 'cache', 're-shot-cache');

  await fsp.mkdir(previewDirAbs, { recursive: true });
  await fsp.mkdir(framesDir, { recursive: true });

  try {
    const shots = compiled.shotDurationsSec.map((dur, idx) => {
      const beatNames = ['Hook', 'Tension', 'Insight', 'Proof', 'Turn', 'Payoff', 'CTA'];
      const shotTypes = ['title-card', 'kinetic-text', 'list-beat', 'quote-card', 'diagram', 'transition', 'cta-card'];
      const beat = idx === compiled.shotDurationsSec.length - 1 ? 'CTA' : beatNames[idx % beatNames.length];
      const shotType = idx === 0 ? 'title-card' : idx === compiled.shotDurationsSec.length - 1 ? 'cta-card' : shotTypes[1 + (idx % 5)];
      const text = FRAMORA_ORIGINAL_DEMO_PACK.beats[idx % FRAMORA_ORIGINAL_DEMO_PACK.beats.length];
      const fingerprint = sha256Hex(
        JSON.stringify({
          astHash: compiled.astHash,
          aspectRatio: compiled.aspectRatio,
          width: compiled.width,
          height: compiled.height,
          idx,
          beat,
          shotType,
          text,
          palette: compiled.palette,
          dur,
        }),
      ).slice(0, 24);
      return { index: idx, beat, shotType, text, duration: dur, fingerprint };
    });

    const episode: Episode = {
      engine: ENGINE.engineId,
      projectId: params.projectId,
      title: `${params.styleName} — ${compiled.previewDurationSec}s ${compiled.aspectRatio} Demo Preview`,
      language: 'en',
      format: compiled.format,
      aspectRatio: compiled.aspectRatio,
      width: compiled.width,
      height: compiled.height,
      fps: 30,
      style: {
        id: params.styleProfileId,
        name: params.styleName,
        version: params.revisionNumber,
        palette: compiled.palette,
      },
      referenceProfile: {
        id: params.styleProfileId,
        name: params.styleName,
        palette: [compiled.palette.bg, compiled.palette.surface, compiled.palette.accent],
        pacing: params.editAst.pacing.tempo,
      },
      audio: {
        voiceoverAssetId: null,
        duration: compiled.previewDurationSec,
        timingSource: 'estimated',
      },
      shots,
      script: FRAMORA_ORIGINAL_DEMO_PACK.beats.slice(0, compiled.shotCount).join('. '),
    };

    const timeline = compileTimeline(episode, shots);
    await renderShotFrames(timeline, episode, framesDir, cacheDir);

    const storyboardFilename = `storyboard-${testType}-${compiled.previewDurationSec}s-${aspectSlug}.png`;
    const storyboardAbs = path.join(previewDirAbs, storyboardFilename);
    await renderStoryboardSheet(
      framesDir,
      storyboardAbs,
      `${params.styleName} • ${compiled.previewDurationSec}s ${compiled.aspectRatio} Demo`,
    );

    const rawVideo = path.join(workDir, 'encoded.mp4');
    await encodeVideo(framesDir, timeline, null, rawVideo);

    const mixedVideo = path.join(workDir, 'mixed.mp4');
    await mixAudio(rawVideo, null, mixedVideo, compiled.previewDurationSec);

    // Apply strictly bounded allowlisted AST visual color/vignette finish before final mastering
    const eqVideo = path.join(workDir, 'graded.mp4');
    const vfParts = [
      `eq=brightness=${compiled.ffmpegColorEq.brightness}:contrast=${compiled.ffmpegColorEq.contrast}:saturation=${compiled.ffmpegColorEq.saturation}`,
    ];
    if (compiled.ffmpegColorEq.vignetteAngleRad > 0.02) {
      vfParts.push(`vignette=angle=${compiled.ffmpegColorEq.vignetteAngleRad}`);
    }
    vfParts.push('format=yuv420p');

    const gradeRes = await ffmpeg(
      [
        '-y',
        '-i', mixedVideo,
        '-vf', vfParts.join(','),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '22',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'copy',
        '-t', String(compiled.previewDurationSec),
        eqVideo,
      ],
      { timeoutMs: 120_000 },
    );
    const gradedInput = gradeRes.code === 0 && fs.existsSync(eqVideo) ? eqVideo : mixedVideo;

    const videoFilename = `preview-${testType}-${compiled.previewDurationSec}s-${aspectSlug}.mp4`;
    const finalAbs = path.join(previewDirAbs, videoFilename);
    await masterVideo(gradedInput, finalAbs);

    // Export poster PNG from shot 0
    const posterFilename = `poster-${aspectSlug}.png`;
    const posterAbs = path.join(previewDirAbs, posterFilename);
    const shot0 = path.join(framesDir, 'shot_000.png');
    if (fs.existsSync(shot0)) {
      await fsp.copyFile(shot0, posterAbs);
    }

    const qaReport = await runQualityChecks(finalAbs, {
      width: compiled.width,
      height: compiled.height,
      minDuration: Math.max(9.5, compiled.previewDurationSec - 0.6),
    });
    const finalBuf = await fsp.readFile(finalAbs);
    const outputSha256 = sha256Hex(finalBuf);

    const durationWithinTarget = Math.abs((qaReport.file.durationSec || 0) - compiled.previewDurationSec) <= 0.8;
    const isExpectedResolution = qaReport.file.width === compiled.width && qaReport.file.height === compiled.height;
    const qaPassed = Boolean(qaReport.pass && durationWithinTarget && isExpectedResolution);

    const qaChecks = [
      {
        check: 'output_container_integrity',
        passed: Boolean(qaReport.pass),
        detail: qaReport.pass ? 'MP4 container, video stream, and audio stream verified' : 'QA container check failed',
      },
      {
        check: `aspect_resolution_${aspectSlug}`,
        passed: isExpectedResolution,
        detail: `${qaReport.file.width}x${qaReport.file.height} target ${compiled.width}x${compiled.height} (${compiled.aspectRatio})`,
      },
      {
        check: `duration_target_${compiled.previewDurationSec}s`,
        passed: durationWithinTarget,
        detail: `Measured ${(qaReport.file.durationSec || 0).toFixed(2)}s (target ${compiled.previewDurationSec}.0s)`,
      },
    ];

    return {
      demoPackId: FRAMORA_ORIGINAL_DEMO_PACK.packId,
      testType,
      aspectRatio: compiled.aspectRatio,
      targetDurationSec: compiled.previewDurationSec,
      measuredDurationSec: qaReport.file.durationSec,
      width: qaReport.file.width,
      height: qaReport.file.height,
      rendererVersion: ENGINE.engineId,
      videoStorageKey: `${previewDirRel.replace(/\\/g, '/')}/${videoFilename}`,
      storyboardStorageKey: `${previewDirRel.replace(/\\/g, '/')}/${storyboardFilename}`,
      posterStorageKey: fs.existsSync(posterAbs) ? `${previewDirRel.replace(/\\/g, '/')}/${posterFilename}` : '',
      outputSha256,
      qaReport,
      qaChecks,
      qaPassed,
    };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function renderTenSecondVerticalDemoPreview(params: {
  styleProfileId: string;
  styleName: string;
  revisionId: string;
  revisionNumber: number;
  projectId: string;
  editAst: FramoraEditAst;
  testType?: TestLabTestType;
}): Promise<RenderedStylePreviewResult> {
  return renderStyleSamplePreview({
    ...params,
    aspectRatio: '9:16',
    durationSec: 10,
  });
}
