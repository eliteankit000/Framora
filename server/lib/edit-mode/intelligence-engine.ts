import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { buildChildProcessEnv, FFMPEG, HAS_FFMPEG } from '../media.ts';
import { resolveAssetToLocalPath } from './footage-intelligence.ts';

export type ReframeMode = 'letterbox' | 'smart_crop_center' | 'subject_left' | 'subject_right';
export type EffectPreset = 'none' | 'cinematic_warm' | 'cool_contrast' | 'soft_glow' | 'film_grain';
export type DuckingProfile = 'subtle' | 'balanced' | 'aggressive';

export const SUPPORTED_REFRAME_MODES: ReadonlyArray<{ id: ReframeMode; label: string; description: string }> = [
  { id: 'letterbox', label: 'Fit / Letterbox', description: 'Preserve full frame width/height with padded bars if aspect ratios differ.' },
  { id: 'smart_crop_center', label: 'Smart Crop (Center)', description: 'Full-bleed aspect fill keeping center primary subject framed cleanly.' },
  { id: 'subject_left', label: 'Subject Left', description: 'Full-bleed crop biased toward left-third subject placement.' },
  { id: 'subject_right', label: 'Subject Right', description: 'Full-bleed crop biased toward right-third subject placement.' },
];

export const SUPPORTED_EFFECT_PRESETS: ReadonlyArray<{ id: EffectPreset; label: string; description: string }> = [
  { id: 'none', label: 'Natural Clean', description: 'Zero stylized FX overlay beyond baseline color grade.' },
  { id: 'cinematic_warm', label: 'Cinematic Warm', description: 'Warm skin-tone balance + gentle edge vignette.' },
  { id: 'cool_contrast', label: 'Cool Crisp', description: 'Clean editorial cool tint + punchy midtone contrast.' },
  { id: 'soft_glow', label: 'Soft Atmosphere', description: 'Mild optical softening filter preserving dialogue clarity.' },
  { id: 'film_grain', label: 'Organic Grain', description: 'Fine 16mm-style temporal luminance texture.' },
];

export function resolveDuckingProfileDb(profile?: string | null): number {
  if (profile === 'subtle') return -10;
  if (profile === 'aggressive') return -22;
  return -16;
}

function normalizeWords(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const w of setA) {
    if (setB.has(w)) inter++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? inter / union : 0;
}

export interface RankedTakeGroup {
  groupId: string;
  topicLabel: string;
  recommendedSegmentId: string;
  takes: Array<{
    segmentId: string;
    assetId: string;
    mediaName: string;
    startSec: number;
    endSec: number;
    durationSec: number;
    score: number;
    clarityScore: number;
    spokenCompleteness: number;
    fillerCount: number;
    isCurrentBestTake: boolean;
    transcriptSnippet: string;
    reason: string;
  }>;
}

/**
 * Evaluates multiple takes on technical clarity, speech completeness, filler word density,
 * and energy/stability scores to recommend the strongest take with explicit evidence.
 */
export function compareBestTakes(params: {
  mediaRows: Array<Record<string, any>>;
  segments: Array<Record<string, any>>;
  transcripts: Array<Record<string, any>>;
}): RankedTakeGroup[] {
  const mediaNameById = new Map<string, string>();
  const mediaRoleById = new Map<string, string>();
  for (const m of params.mediaRows) {
    mediaNameById.set(String(m.id), String(m.original_name || m.asset_id || 'Clip'));
    mediaRoleById.set(String(m.id), String(m.media_role || 'raw_footage'));
  }

  const parsedTranscripts = params.transcripts.map((t) => {
    const wordsRaw = typeof t.words_json === 'string' ? JSON.parse(t.words_json || '[]') : (t.words_json || []);
    const segsRaw = typeof t.segments_json === 'string' ? JSON.parse(t.segments_json || '[]') : (t.segments_json || []);
    const fillersRaw = typeof t.fillers_json === 'string' ? JSON.parse(t.fillers_json || '[]') : (t.fillers_json || []);
    return {
      assetId: String(t.asset_id || ''),
      words: Array.isArray(wordsRaw) ? wordsRaw : [],
      segments: Array.isArray(segsRaw) ? segsRaw : [],
      fillers: Array.isArray(fillersRaw) ? fillersRaw : [],
    };
  });

  const scored = params.segments
    .filter((s) => {
      const role = mediaRoleById.get(String(s.media_id)) || 'raw_footage';
      return (
        s.segment_kind !== 'silence' &&
        ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(role) &&
        Number(s.end_sec ?? 0) - Number(s.start_sec ?? 0) >= 0.8
      );
    })
    .map((s) => {
      const startSec = Number(s.start_sec ?? 0);
      const endSec = Number(s.end_sec ?? startSec + 2);
      const dur = Math.max(0.5, endSec - startSec);
      const stability = Math.max(0, Math.min(1, Number(s.stability_score ?? s.quality_score ?? 0.65)));
      const sharpness = Math.max(0, Math.min(1, Number(s.sharpness_score ?? s.quality_score ?? 0.65)));
      const energy = Math.max(0, Math.min(1, Number(s.energy_score ?? 0.65)));
      const clarityScore = Number(((stability * 0.45 + sharpness * 0.55)).toFixed(3));

      const tr = parsedTranscripts.find((t) => t.assetId === String(s.asset_id));
      const overlappingTextSegs = tr
        ? tr.segments.filter((ts: any) => Number(ts.endSec ?? 0) > startSec && Number(ts.startSec ?? 0) < endSec)
        : [];
      const snippet = overlappingTextSegs.map((ts: any) => String(ts.text || '')).join(' ').trim();
      const fillerCount = tr
        ? tr.fillers.filter((fl: any) => Number(fl.endSec ?? 0) > startSec && Number(fl.startSec ?? 0) < endSec).length
        : 0;
      const fillerRatePer10s = (fillerCount / dur) * 10;
      const hasSentenceEnd = /[.!?]$/.test(snippet);
      const spokenCompleteness = snippet
        ? Number((Math.min(1, normalizeWords(snippet).length / 4) * (hasSentenceEnd ? 1 : 0.82)).toFixed(3))
        : 0.6;

      const fillerPenalty = Math.min(0.3, fillerRatePer10s * 0.08);
      const score = Number(
        Math.max(
          0,
          Math.min(1, clarityScore * 0.42 + energy * 0.25 + spokenCompleteness * 0.33 - fillerPenalty),
        ).toFixed(3),
      );

      const parts: string[] = [];
      parts.push(`clarity ${Math.round(clarityScore * 100)}%`);
      parts.push(`energy ${Math.round(energy * 100)}%`);
      if (fillerCount === 0 && tr) parts.push('clean speech (0 fillers)');
      else if (fillerCount > 0) parts.push(`${fillerCount} filler(s)`);
      if (hasSentenceEnd) parts.push('complete sentence');

      return {
        segmentId: String(s.id),
        mediaId: String(s.media_id),
        assetId: String(s.asset_id),
        mediaName: mediaNameById.get(String(s.media_id)) || 'Raw Take',
        startSec,
        endSec,
        durationSec: Number(dur.toFixed(3)),
        score,
        clarityScore,
        spokenCompleteness,
        fillerCount,
        isCurrentBestTake: Boolean(s.is_best_take),
        transcriptSnippet: snippet.slice(0, 180) || String(s.visual_summary || '').slice(0, 180),
        reason: parts.join(' · '),
        tokens: normalizeWords(`${snippet} ${s.visual_summary || ''}`),
      };
    });

  // Group into multi-take clusters by spoken topic similarity or shared media asset
  const groups: Array<{ anchor: (typeof scored)[number]; items: typeof scored }> = [];
  for (const item of scored) {
    let matched = groups.find(
      (g) =>
        jaccardSimilarity(g.anchor.tokens, item.tokens) >= 0.45 ||
        (g.anchor.mediaId === item.mediaId && g.items.length < 4),
    );
    if (!matched) {
      matched = { anchor: item, items: [] };
      groups.push(matched);
    }
    matched.items.push(item);
  }

  return groups
    .filter((g) => g.items.length >= 2)
    .slice(0, 8)
    .map((g, idx) => {
      const sorted = [...g.items].sort((a, b) => b.score - a.score || a.fillerCount - b.fillerCount);
      const top = sorted[0];
      return {
        groupId: `take_grp_${idx + 1}`,
        topicLabel:
          top.transcriptSnippet.slice(0, 72) ||
          `${top.mediaName} (${sorted.length} candidate takes)`,
        recommendedSegmentId: top.segmentId,
        takes: sorted.map(({ tokens: _tk, mediaId: _mid, ...clean }) => clean),
      };
    });
}

export interface UnusedClipRecommendation {
  segmentId: string;
  assetId: string;
  mediaName: string;
  mediaRole: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  score: number;
  suggestedRole: 'b_roll_cutaway' | 'hook_replacement' | 'strong_statement';
  summary: string;
  reason: string;
}

export interface PacingIssueDiagnostic {
  shotId: string | null;
  kind: 'long_static_shot' | 'choppy_cuts' | 'repeated_composition' | 'weak_opening';
  severity: 'info' | 'warning';
  message: string;
  recommendation: string;
}

/**
 * Surfaces unreferenced high-quality segments and editorial pacing diagnostics (EDITMODE §19.3, §19.8)
 * without auto-mutating the user's timeline.
 */
export function auditPacingAndUnusedFootage(params: {
  mediaRows: Array<Record<string, any>>;
  segments: Array<Record<string, any>>;
  shots: Array<Record<string, any>>;
}): {
  unusedRecommendations: UnusedClipRecommendation[];
  pacingIssues: PacingIssueDiagnostic[];
} {
  const mediaMap = new Map<string, Record<string, any>>();
  for (const m of params.mediaRows) mediaMap.set(String(m.id), m);

  const usedSpans = params.shots.map((s) => ({
    assetId: String(s.assetId || ''),
    inSec: Number(s.inSec ?? 0),
    outSec: Number(s.outSec ?? 0),
    brollAssetId: s.brollOverlayAssetId ? String(s.brollOverlayAssetId) : null,
  }));

  const isRangeUsed = (assetId: string, start: number, end: number) =>
    usedSpans.some(
      (u) =>
        (u.assetId === assetId && u.outSec > start + 0.3 && u.inSec < end - 0.3) ||
        u.brollAssetId === assetId,
    );

  const unusedRecommendations: UnusedClipRecommendation[] = [];
  for (const seg of params.segments) {
    if (seg.segment_kind === 'silence') continue;
    const assetId = String(seg.asset_id || '');
    const startSec = Number(seg.start_sec ?? 0);
    const endSec = Number(seg.end_sec ?? startSec + 2);
    if (endSec - startSec < 1.0) continue;
    if (isRangeUsed(assetId, startSec, endSec)) continue;

    const quality = Number(seg.quality_score ?? 0.6);
    const energy = Number(seg.energy_score ?? 0.6);
    const composite = Number((quality * 0.55 + energy * 0.45).toFixed(3));
    if (composite < 0.6) continue;

    const m = mediaMap.get(String(seg.media_id));
    const role = String(m?.media_role || 'raw_footage');
    const suggestedRole: UnusedClipRecommendation['suggestedRole'] =
      role === 'b_roll'
        ? 'b_roll_cutaway'
        : energy >= 0.78
          ? 'hook_replacement'
          : 'strong_statement';

    unusedRecommendations.push({
      segmentId: String(seg.id),
      assetId,
      mediaName: String(m?.original_name || assetId).slice(0, 140),
      mediaRole: role,
      startSec,
      endSec,
      durationSec: Number((endSec - startSec).toFixed(3)),
      score: composite,
      suggestedRole,
      summary: String(seg.visual_summary || seg.segment_kind || 'High-clarity unused segment').slice(0, 180),
      reason: `Unused ${role.replace(/_/g, ' ')} segment scoring ${Math.round(composite * 100)}% (quality ${Math.round(quality * 100)}%, energy ${Math.round(energy * 100)}%)`,
    });
  }
  unusedRecommendations.sort((a, b) => b.score - a.score);

  const pacingIssues: PacingIssueDiagnostic[] = [];
  for (let i = 0; i < params.shots.length; i++) {
    const sh = params.shots[i];
    const dur = Math.max(0.1, Number(sh.durationSec ?? ((Number(sh.outSec ?? 2) - Number(sh.inSec ?? 0)) / Number(sh.speedFactor ?? 1))));
    const sid = String(sh.id || sh.clipId || `shot_${i + 1}`);
    if (dur > 8.0 && !sh.brollOverlayAssetId) {
      pacingIssues.push({
        shotId: sid,
        kind: 'long_static_shot',
        severity: 'warning',
        message: `Shot #${i + 1} spans ${dur.toFixed(1)}s without a B-roll cutaway or speed trim.`,
        recommendation: 'Insert B-roll overlay or tighten pause segments to keep retention crisp.',
      });
    } else if (dur < 0.9 && params.shots.length >= 3) {
      pacingIssues.push({
        shotId: sid,
        kind: 'choppy_cuts',
        severity: 'info',
        message: `Shot #${i + 1} is only ${dur.toFixed(2)}s long, which may feel overly abrupt.`,
        recommendation: 'Extend out-point slightly or add crossfade smoothing.',
      });
    }
    if (i > 0) {
      const prev = params.shots[i - 1];
      if (
        String(prev.assetId) === String(sh.assetId) &&
        !prev.brollOverlayAssetId &&
        !sh.brollOverlayAssetId &&
        (prev.cameraMotion || 'static') === (sh.cameraMotion || 'static')
      ) {
        pacingIssues.push({
          shotId: sid,
          kind: 'repeated_composition',
          severity: 'info',
          message: `Shots #${i} and #${i + 1} cut back-to-back on the same source framing without motion contrast.`,
          recommendation: 'Add a subtle zoom_in push or overlay a B-roll cutaway on the second beat.',
        });
      }
    }
  }

  if (params.shots.length > 0 && unusedRecommendations.some((u) => u.suggestedRole === 'hook_replacement')) {
    const first = params.shots[0];
    const segMatch = params.segments.find(
      (sg) =>
        String(sg.asset_id) === String(first.assetId) &&
        Math.abs(Number(sg.start_sec ?? 0) - Number(first.inSec ?? 0)) < 1.5,
    );
    if (segMatch && Number(segMatch.energy_score ?? 1) < 0.55) {
      pacingIssues.push({
        shotId: String(first.id || first.clipId || 'shot_1'),
        kind: 'weak_opening',
        severity: 'warning',
        message: 'Opening shot has low energy while higher-energy unused footage is available.',
        recommendation: 'Preview top Hook Replacement candidate from Unused Footage recommendations.',
      });
    }
  }

  return {
    unusedRecommendations: unusedRecommendations.slice(0, 8),
    pacingIssues: pacingIssues.slice(0, 10),
  };
}

export interface AudioBeatAnalysisResult {
  available: boolean;
  bpm: number | null;
  confidence: number;
  beatsSec: number[];
  sourceAssetId?: string | null;
  sourceName?: string | null;
  reason?: string;
}

/**
 * Pure PCM Float32 (mono 8kHz) onset peak detector for real beat analysis & tempo estimation.
 * Returns available: false when insufficient transient peaks exist (never invents fake beats).
 */
export function detectAudioBeatsFromBuffer(
  samples: Float32Array,
  sampleRate = 8000,
): AudioBeatAnalysisResult {
  const windowSamples = Math.max(160, Math.round(sampleRate * 0.05)); // 50ms windows
  const numWindows = Math.floor(samples.length / windowSamples);
  if (numWindows < 12) {
    return { available: false, bpm: null, confidence: 0, beatsSec: [], reason: 'Audio clip too short for reliable tempo estimation.' };
  }

  const energies = new Float64Array(numWindows);
  for (let w = 0; w < numWindows; w++) {
    let sumSq = 0;
    const base = w * windowSamples;
    for (let j = 0; j < windowSamples; j++) {
      const v = samples[base + j];
      sumSq += v * v;
    }
    energies[w] = Math.sqrt(sumSq / windowSamples);
  }

  // Positive spectral-energy onset flux
  const onset = new Float64Array(numWindows);
  let meanOnset = 0;
  for (let w = 1; w < numWindows; w++) {
    onset[w] = Math.max(0, energies[w] - energies[w - 1]);
    meanOnset += onset[w];
  }
  meanOnset /= Math.max(1, numWindows - 1);

  if (meanOnset < 1e-5) {
    return { available: false, bpm: null, confidence: 0, beatsSec: [], reason: 'Audio waveform is essentially silent; no rhythmic transients found.' };
  }

  const minPeakDistWindows = Math.max(5, Math.round(0.28 / (windowSamples / sampleRate))); // max ~214 BPM
  const peaks: number[] = [];
  let lastPeakIdx = -minPeakDistWindows;
  for (let w = 1; w < numWindows - 1; w++) {
    const localStart = Math.max(0, w - 8);
    const localEnd = Math.min(numWindows - 1, w + 8);
    let localSum = 0;
    for (let k = localStart; k <= localEnd; k++) localSum += onset[k];
    const localAvg = localSum / (localEnd - localStart + 1);
    const threshold = Math.max(meanOnset * 1.35, localAvg * 1.45);
    if (
      onset[w] > threshold &&
      onset[w] >= onset[w - 1] &&
      onset[w] >= onset[w + 1] &&
      w - lastPeakIdx >= minPeakDistWindows
    ) {
      peaks.push(w);
      lastPeakIdx = w;
    }
  }

  if (peaks.length < 3) {
    return { available: false, bpm: null, confidence: 0, beatsSec: [], reason: 'Fewer than 3 clear rhythmic peaks detected in audio.' };
  }

  const windowDur = windowSamples / sampleRate;
  const beatsSec = peaks.map((idx) => Number((idx * windowDur).toFixed(3)));
  const ibis: number[] = [];
  for (let i = 1; i < beatsSec.length; i++) {
    const d = beatsSec[i] - beatsSec[i - 1];
    if (d >= 0.28 && d <= 1.25) ibis.push(d);
  }
  if (ibis.length === 0) {
    return { available: false, bpm: null, confidence: 0, beatsSec: [], reason: 'Detected peaks did not establish a steady tempo interval.' };
  }

  const sortedIbis = [...ibis].sort((a, b) => a - b);
  const medianIbi = sortedIbis[Math.floor(sortedIbis.length / 2)];
  const rawBpm = 60 / medianIbi;
  const clampedBpm = Math.round(Math.max(55, Math.min(190, rawBpm)));

  const consistentCount = ibis.filter((d) => Math.abs(d - medianIbi) <= medianIbi * 0.2).length;
  const confidence = Number((consistentCount / ibis.length).toFixed(2));

  return {
    available: true,
    bpm: clampedBpm,
    confidence,
    beatsSec: beatsSec.slice(0, 120),
  };
}

/**
 * Runs FFmpeg outside DB transactions to decode mono 8kHz float32 PCM from the audio track
 * and detect real rhythmic peaks without relying on third-party binaries or invented beats.
 */
export async function analyzeAudioBeatsOutsideTx(params: {
  asset: { id: string; storage_key: string | null; original_name: string };
}): Promise<AudioBeatAnalysisResult> {
  if (!HAS_FFMPEG) {
    return {
      available: false,
      bpm: null,
      confidence: 0,
      beatsSec: [],
      sourceAssetId: params.asset.id,
      sourceName: params.asset.original_name,
      reason: 'FFmpeg binary unavailable on host for genuine beat envelope extraction.',
    };
  }

  if (!params.asset.storage_key) {
    return {
      available: false,
      bpm: null,
      confidence: 0,
      beatsSec: [],
      sourceAssetId: params.asset.id,
      sourceName: params.asset.original_name,
      reason: 'Source audio asset has no storage key.',
    };
  }

  let loc: { absPath: string; isTemp: boolean } | null = null;
  try {
    loc = await resolveAssetToLocalPath({
      id: params.asset.id,
      storage_key: params.asset.storage_key,
      original_name: params.asset.original_name,
    });
    if (!fs.existsSync(loc.absPath)) {
      return {
        available: false,
        bpm: null,
        confidence: 0,
        beatsSec: [],
        sourceAssetId: params.asset.id,
        sourceName: params.asset.original_name,
        reason: 'Source audio asset could not be resolved locally.',
      };
    }

    const pcmBuf = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(
        FFMPEG,
        [
          '-v', 'error',
          '-t', '90',
          '-i', loc!.absPath,
          '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le',
          'pipe:1',
        ],
        {
          env: buildChildProcessEnv(process.env),
          shell: false,
          windowsHide: true,
        },
      );
      const chunks: Buffer[] = [];
      let errStr = '';
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        reject(new Error('Audio beat extraction timed out'));
      }, 25_000);
      child.stdout.on('data', (d: Buffer) => chunks.push(d));
      child.stderr.on('data', (d: Buffer) => { errStr += d.toString(); });
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 && chunks.length === 0) {
          reject(new Error(errStr || `FFmpeg exited with code ${code}`));
        } else {
          resolve(Buffer.concat(chunks));
        }
      });
    });

    const usableLen = pcmBuf.length - (pcmBuf.length % 4);
    if (usableLen < 1600) {
      return {
        available: false,
        bpm: null,
        confidence: 0,
        beatsSec: [],
        sourceAssetId: params.asset.id,
        sourceName: params.asset.original_name,
        reason: 'Decoded audio stream contained insufficient samples.',
      };
    }
    const view = new Float32Array(pcmBuf.buffer, pcmBuf.byteOffset, usableLen / 4);
    const detected = detectAudioBeatsFromBuffer(view, 8000);
    return {
      ...detected,
      sourceAssetId: params.asset.id,
      sourceName: params.asset.original_name,
    };
  } catch (err: any) {
    return {
      available: false,
      bpm: null,
      confidence: 0,
      beatsSec: [],
      sourceAssetId: params.asset.id,
      sourceName: params.asset.original_name,
      reason: String(err?.message || 'Unable to decode audio for beat extraction').slice(0, 200),
    };
  } finally {
    if (loc?.isTemp) {
      try { fs.unlinkSync(loc.absPath); } catch {}
    }
  }
}

/**
 * Snaps cut boundaries of editable storyboard shots onto the closest detected musical beats
 * within `toleranceSec` while enforcing safe minimum shot durations (>= 0.8s) and locks.
 */
export function snapShotsToBeats<T extends { id: string; inSec: number; outSec: number; speedFactor?: number; durationSec?: number; locked?: boolean }>(params: {
  shots: T[];
  beatsSec: number[];
  toleranceSec?: number;
}): { shots: T[]; snappedCount: number; alignedDeltaSec: number } {
  const beats = [...params.beatsSec].sort((a, b) => a - b);
  if (beats.length === 0 || params.shots.length === 0) {
    return { shots: params.shots.map((s) => ({ ...s })), snappedCount: 0, alignedDeltaSec: 0 };
  }

  const tol = Math.max(0.1, Math.min(0.6, Number(params.toleranceSec ?? 0.35)));
  let timelineCursor = 0;
  let snappedCount = 0;
  let alignedDeltaSec = 0;
  const outShots: T[] = [];

  for (let i = 0; i < params.shots.length; i++) {
    const sh = { ...params.shots[i] };
    const speed = Math.max(0.5, Math.min(2.0, Number(sh.speedFactor ?? 1)));
    const curDur = Math.max(0.8, Number(sh.durationSec ?? ((sh.outSec - sh.inSec) / speed)));
    const curEnd = timelineCursor + curDur;

    if (!sh.locked && i < params.shots.length - 1) {
      let bestBeat: number | null = null;
      let bestDiff = Infinity;
      for (const b of beats) {
        const diff = Math.abs(b - curEnd);
        if (diff <= tol && diff < bestDiff) {
          bestDiff = diff;
          bestBeat = b;
        }
      }
      if (bestBeat !== null && bestDiff > 0.02) {
        const targetDur = bestBeat - timelineCursor;
        if (targetDur >= 0.8 && targetDur <= 30) {
          sh.outSec = Number((sh.inSec + targetDur * speed).toFixed(3));
          sh.durationSec = Number(targetDur.toFixed(3));
          snappedCount++;
          alignedDeltaSec = Number((alignedDeltaSec + bestDiff).toFixed(3));
        }
      }
    }

    const effDur = Number(((sh.outSec - sh.inSec) / speed).toFixed(3));
    sh.durationSec = Math.max(0.5, effDur);
    timelineCursor += sh.durationSec;
    outShots.push(sh);
  }

  return { shots: outShots, snappedCount, alignedDeltaSec };
}
