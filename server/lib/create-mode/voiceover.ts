import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { now, STORAGE_DIR, trackUsageTx, uid, withTransaction, type TxClient } from '../../db.ts';
import { sha256Canonical, sha256Hex } from '../canonical-hash.ts';
import { HAS_FFMPEG, ffmpeg, probeMedia } from '../media.ts';
import { resolveContainedStoragePath } from '../media-probe-worker.ts';
import { getStorageProvider } from '../storage/index.ts';
import { countText } from '../text.ts';
import { executeBoundedAgentTx } from './agents.ts';

export type DeliveryEmotion =
  | 'neutral'
  | 'calm'
  | 'excited'
  | 'suspenseful'
  | 'sad'
  | 'confident'
  | 'curious'
  | 'serious'
  | 'humorous'
  | 'energetic'
  | 'dramatic'
  | 'custom';

export const DELIVERY_EMOTIONS: ReadonlyArray<{ id: DeliveryEmotion; label: string }> = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'calm', label: 'Calm' },
  { id: 'excited', label: 'Excited' },
  { id: 'suspenseful', label: 'Suspenseful' },
  { id: 'sad', label: 'Sad' },
  { id: 'confident', label: 'Confident' },
  { id: 'curious', label: 'Curious' },
  { id: 'serious', label: 'Serious' },
  { id: 'humorous', label: 'Humorous' },
  { id: 'energetic', label: 'Energetic' },
  { id: 'dramatic', label: 'Dramatic' },
  { id: 'custom', label: 'Custom Instruction' },
];

export interface VoiceModelCapability {
  modelId: string;
  label: string;
  description: string;
  languages: string[];
  maxCharsPerRequest: number;
  supportsSpeed: boolean;
  supportsStability: boolean;
  supportsSimilarity: boolean;
  supportsStyle: boolean;
  supportsSpeakerBoost: boolean;
  supportsPronunciationDict: boolean;
  supportsPauseTags: boolean;
  supportsAudioTags: boolean;
  supportsParagraphDelivery: boolean;
  supportsSentenceDelivery: boolean;
}

/**
 * Explicit voice-model capability registry so the UI hides unsupported settings instead of faking them.
 */
export const ELEVENLABS_MODEL_CAPABILITIES: Record<string, VoiceModelCapability> = {
  eleven_multilingual_v2: {
    modelId: 'eleven_multilingual_v2',
    label: 'Multilingual v2 (Expressive Narration)',
    description: 'High stability and rich multilingual expressive narration for long & short videos.',
    languages: ['en', 'hi', 'es', 'fr', 'de', 'ja', 'pt'],
    maxCharsPerRequest: 10000,
    supportsSpeed: true,
    supportsStability: true,
    supportsSimilarity: true,
    supportsStyle: true,
    supportsSpeakerBoost: true,
    supportsPronunciationDict: true,
    supportsPauseTags: true,
    supportsAudioTags: false,
    supportsParagraphDelivery: true,
    supportsSentenceDelivery: false,
  },
  eleven_turbo_v2_5: {
    modelId: 'eleven_turbo_v2_5',
    label: 'Turbo v2.5 (Low-Latency)',
    description: 'Fast balanced speech generation with pronunciation dictionaries and speaker boost.',
    languages: ['en', 'hi', 'es', 'fr', 'de'],
    maxCharsPerRequest: 10000,
    supportsSpeed: true,
    supportsStability: true,
    supportsSimilarity: true,
    supportsStyle: false,
    supportsSpeakerBoost: true,
    supportsPronunciationDict: true,
    supportsPauseTags: true,
    supportsAudioTags: false,
    supportsParagraphDelivery: true,
    supportsSentenceDelivery: false,
  },
  eleven_flash_v2_5: {
    modelId: 'eleven_flash_v2_5',
    label: 'Flash v2.5 (Fast Preview)',
    description: 'Ultra-low latency draft & audition voice model.',
    languages: ['en', 'hi'],
    maxCharsPerRequest: 10000,
    supportsSpeed: true,
    supportsStability: true,
    supportsSimilarity: false,
    supportsStyle: false,
    supportsSpeakerBoost: false,
    supportsPronunciationDict: false,
    supportsPauseTags: true,
    supportsAudioTags: false,
    supportsParagraphDelivery: true,
    supportsSentenceDelivery: false,
  },
  eleven_v3: {
    modelId: 'eleven_v3',
    label: 'Eleven v3 (Dialogue & Audio Tags)',
    description: 'Sentence-level expressive control and inline emotional audio tags.',
    languages: ['en', 'hi', 'es'],
    maxCharsPerRequest: 5000,
    supportsSpeed: true,
    supportsStability: true,
    supportsSimilarity: true,
    supportsStyle: true,
    supportsSpeakerBoost: true,
    supportsPronunciationDict: true,
    supportsPauseTags: true,
    supportsAudioTags: true,
    supportsParagraphDelivery: true,
    supportsSentenceDelivery: true,
  },
};

export interface WordTimingEntry {
  word: string;
  startSec: number;
  endSec: number;
  uncertain?: boolean;
  source?: 'elevenlabs_timestamps' | 'ffmpeg_vad_estimated' | 'proportional_estimated' | 'manual_override';
}

export interface VoiceoverSegmentState {
  segmentId: string;
  order: number;
  text: string;
  delivery: DeliveryEmotion;
  deliveryInstruction?: string;
  pauseAfterSec: number;
  estimatedDurationSec: number;
  measuredDurationSec: number;
  assetId: string | null;
  storageKey: string | null;
  status: 'pending' | 'ready' | 'approved' | 'invalidated' | 'blocked';
  alignmentSource?: 'elevenlabs_timestamps' | 'ffmpeg_vad_estimated' | 'proportional_estimated' | 'manual_override';
  wordTimings: WordTimingEntry[];
  qaWarnings: string[];
}

export interface VoiceCatalogItem {
  voiceId: string;
  name: string;
  language: string;
  accent: string;
  presentation: string;
  age: string;
  useCase: string;
  category: string;
  description: string;
  previewUrl: string | null;
  cloningPermitted: boolean;
}

export async function listElevenLabsVoices(options?: {
  apiKey?: string;
  fetchFn?: typeof fetch;
  filters?: {
    language?: string;
    accent?: string;
    presentation?: string;
    age?: string;
    useCase?: string;
    category?: string;
  };
}): Promise<{
  configured: boolean;
  voices: VoiceCatalogItem[];
  message?: string;
}> {
  const key = options?.apiKey ?? process.env.ELEVENLABS_API_KEY ?? '';
  if (!key) {
    return {
      configured: false,
      voices: [],
      message:
        'ELEVENLABS_API_KEY is not configured. Live voice discovery is blocked until credentials are provided (or upload your own verified voice recording).',
    };
  }

  const fetchImpl = options?.fetchFn || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetchImpl('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': key },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    throw new Error(`ElevenLabs voice catalog HTTP ${res.status}`);
  }
  const json: any = await res.json();
  let voices: VoiceCatalogItem[] = Array.isArray(json.voices)
    ? json.voices.map((v: any) => ({
        voiceId: String(v.voice_id),
        name: String(v.name || 'Unnamed Voice'),
        language: String(v.labels?.language || 'en'),
        accent: String(v.labels?.accent || 'neutral'),
        presentation: String(v.labels?.gender || v.labels?.descriptive || 'general'),
        age: String(v.labels?.age || 'middle_aged'),
        useCase: String(v.labels?.use_case || 'narration'),
        category: String(v.category || 'premade'),
        description: String(v.labels?.description || v.description || ''),
        previewUrl: v.preview_url || null,
        cloningPermitted: v.category !== 'cloned' || Boolean(v.fine_tuning?.is_allowed_to_fine_tune),
      }))
    : [];

  const f = options?.filters;
  if (f?.language) {
    const l = f.language.toLowerCase();
    voices = voices.filter((v) => v.language.toLowerCase().includes(l));
  }
  if (f?.accent) {
    const a = f.accent.toLowerCase();
    voices = voices.filter((v) => v.accent.toLowerCase().includes(a));
  }
  if (f?.presentation) {
    const p = f.presentation.toLowerCase();
    voices = voices.filter((v) => v.presentation.toLowerCase().includes(p));
  }
  if (f?.age) {
    const ag = f.age.toLowerCase();
    voices = voices.filter((v) => v.age.toLowerCase().includes(ag));
  }
  if (f?.useCase) {
    const u = f.useCase.toLowerCase();
    voices = voices.filter((v) => v.useCase.toLowerCase().includes(u));
  }
  if (f?.category) {
    const c = f.category.toLowerCase();
    voices = voices.filter((v) => v.category.toLowerCase().includes(c));
  }

  return { configured: true, voices };
}

export function buildDeterministicWordAlignment(
  text: string,
  durationSec: number,
  offsetSec = 0,
): WordTimingEntry[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || durationSec <= 0) return [];
  const step = durationSec / words.length;
  return words.map((word, idx) => ({
    word,
    startSec: Number((offsetSec + idx * step).toFixed(3)),
    endSec: Number((offsetSec + (idx + 1) * step).toFixed(3)),
    uncertain: true,
    source: 'proportional_estimated',
  }));
}

export function buildVadWordAlignment(
  text: string,
  speechIntervals: Array<{ startSec: number; endSec: number }>,
  totalDurationSec: number,
): { words: WordTimingEntry[]; source: 'ffmpeg_vad_estimated' | 'proportional_estimated' } {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || totalDurationSec <= 0) {
    return { words: [], source: 'proportional_estimated' };
  }
  const usable = speechIntervals.filter((iv) => iv.endSec - iv.startSec > 0.08);
  const totalSpeech = usable.reduce((sum, iv) => sum + (iv.endSec - iv.startSec), 0);
  if (usable.length === 0 || totalSpeech <= 0.15) {
    return {
      words: buildDeterministicWordAlignment(text, totalDurationSec, 0),
      source: 'proportional_estimated',
    };
  }

  const weights = tokens.map((w) => Math.max(1, w.replace(/[^\p{L}\p{N}]/gu, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  // Allocate active speech budgets proportionally across intervals
  const out: WordTimingEntry[] = [];
  let tokenIdx = 0;
  let weightSoFar = 0;

  let speechPrefix = 0;
  const intervalRanges = usable.map((iv) => {
    const dur = iv.endSec - iv.startSec;
    const entry = { ...iv, cumStart: speechPrefix, cumEnd: speechPrefix + dur };
    speechPrefix += dur;
    return entry;
  });

  const mapSpeechOffset = (offset: number): number => {
    for (const r of intervalRanges) {
      if (offset <= r.cumEnd + 0.0001) {
        return r.startSec + Math.max(0, Math.min(r.endSec - r.startSec, offset - r.cumStart));
      }
    }
    return intervalRanges[intervalRanges.length - 1].endSec;
  };

  while (tokenIdx < tokens.length) {
    const w = weights[tokenIdx];
    const startSpeech = (weightSoFar / totalWeight) * totalSpeech;
    const endSpeech = ((weightSoFar + w) / totalWeight) * totalSpeech;
    const s = mapSpeechOffset(startSpeech);
    const e = Math.max(s + 0.05, mapSpeechOffset(endSpeech));
    out.push({
      word: tokens[tokenIdx],
      startSec: Number(s.toFixed(3)),
      endSec: Number(e.toFixed(3)),
      uncertain: true,
      source: 'ffmpeg_vad_estimated',
    });
    weightSoFar += w;
    tokenIdx++;
  }

  return { words: out, source: 'ffmpeg_vad_estimated' };
}

export function applyPronunciationDictionary(
  text: string,
  dict: Array<{ term: string; spokenAs: string }>,
): string {
  let out = text;
  for (const entry of dict) {
    if (!entry.term.trim()) continue;
    const escaped = entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), entry.spokenAs);
  }
  return out;
}

export function formatElevenLabsSpokenText(params: {
  text: string;
  dict: Array<{ term: string; spokenAs: string }>;
  delivery?: DeliveryEmotion;
  deliveryInstruction?: string;
  cap: VoiceModelCapability;
}): string {
  let text = applyPronunciationDictionary(params.text, params.dict);
  if (params.cap.supportsAudioTags) {
    const tag = params.deliveryInstruction?.trim()
      ? params.deliveryInstruction.trim().slice(0, 48)
      : params.delivery && params.delivery !== 'neutral'
        ? params.delivery
        : '';
    if (tag && !text.startsWith('[')) {
      text = `[${tag}] ${text}`;
    }
  }
  return text.slice(0, params.cap.maxCharsPerRequest);
}

export function detectPronunciationRisks(
  text: string,
  dict: Array<{ term: string; spokenAs: string }> = [],
): string[] {
  const warnings: string[] = [];
  const covered = new Set(dict.map((d) => d.term.trim().toLowerCase()).filter(Boolean));
  const acronyms = [...new Set((text.match(/\b[A-Z]{2,8}\b/g) || []).filter((w) => !covered.has(w.toLowerCase())))];
  if (acronyms.length > 0) {
    warnings.push(
      `Acronyms without pronunciation rule (${acronyms.slice(0, 4).join(', ')}): add to Pronunciation Dictionary if spoken letter-by-letter.`,
    );
  }
  if (/https?:\/\/|@[\w.-]+|[A-Za-z0-9]+_[A-Za-z0-9]+/.test(text)) {
    warnings.push('Contains URL, handle, or underscored identifier that may read awkwardly aloud.');
  }
  return warnings;
}

export async function runFfmpegSpeechVadIntervalsOutsideTx(
  absPath: string,
  totalDurationSec: number,
): Promise<Array<{ startSec: number; endSec: number }>> {
  if (!HAS_FFMPEG || totalDurationSec <= 0 || !fs.existsSync(absPath)) return [];
  try {
    const sil = await ffmpeg(
      ['-i', absPath, '-af', 'silencedetect=noise=-38dB:d=0.22', '-f', 'null', '-'],
      { timeoutMs: 12000 },
    );
    const silences: Array<{ start: number; end: number }> = [];
    let pendingStart: number | null = null;
    for (const line of sil.stderr.split(/\r?\n/)) {
      const mStart = line.match(/silence_start:\s*([0-9.]+)/);
      if (mStart) pendingStart = Number.parseFloat(mStart[1]);
      const mEnd = line.match(/silence_end:\s*([0-9.]+)/);
      if (mEnd) {
        const end = Number.parseFloat(mEnd[1]);
        silences.push({ start: pendingStart ?? 0, end });
        pendingStart = null;
      }
    }
    if (pendingStart !== null) {
      silences.push({ start: pendingStart, end: totalDurationSec });
    }
    if (silences.length === 0) {
      return [{ startSec: 0, endSec: totalDurationSec }];
    }
    const speech: Array<{ startSec: number; endSec: number }> = [];
    let cursor = 0;
    for (const s of silences.sort((a, b) => a.start - b.start)) {
      if (s.start - cursor > 0.08) {
        speech.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(s.start.toFixed(3)) });
      }
      cursor = Math.max(cursor, s.end);
    }
    if (totalDurationSec - cursor > 0.08) {
      speech.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(totalDurationSec.toFixed(3)) });
    }
    return speech;
  } catch {
    return [];
  }
}

export async function runAudioQaCheck(
  absPath: string,
  expectedText: string,
  dict: Array<{ term: string; spokenAs: string }> = [],
) {
  if (!fs.existsSync(absPath)) {
    return {
      status: 'BLOCKED' as const,
      durationSec: 0,
      sampleRateHz: null as number | null,
      warnings: ['Audio binary not found in storage'],
      clippingDetected: false,
      distortionDetected: false,
      silenceAnomaly: true,
    };
  }

  const probe = HAS_FFMPEG
    ? await probeMedia(absPath)
    : { duration: 0, hasVideo: false, hasAudio: false, width: 0, height: 0, raw: '' };
  const warnings: string[] = [];
  let clippingDetected = false;
  let distortionDetected = false;
  let silenceAnomaly = false;
  let sampleRateHz: number | null = null;

  if (!HAS_FFMPEG) {
    warnings.push('FFmpeg binary missing; duration & waveform QA cannot verify file.');
    return {
      status: 'BLOCKED' as const,
      durationSec: 0,
      sampleRateHz,
      warnings,
      clippingDetected,
      distortionDetected,
      silenceAnomaly,
    };
  }

  if (!probe.hasAudio || probe.duration <= 0) {
    warnings.push('Audio file contains no valid audio stream or has zero duration.');
    return {
      status: 'BLOCKED' as const,
      durationSec: probe.duration,
      sampleRateHz,
      warnings,
      clippingDetected,
      distortionDetected,
      silenceAnomaly: true,
    };
  }

  const srMatch = probe.raw?.match(/Audio:[^\n]*?(\d{4,6})\s*Hz/);
  if (srMatch) {
    sampleRateHz = Number.parseInt(srMatch[1], 10);
    if (sampleRateHz < 22050) {
      warnings.push(`Low sample rate (${sampleRateHz} Hz); 44100/48000 Hz recommended for clean mastering.`);
    }
  }

  try {
    const vol = await ffmpeg(['-i', absPath, '-af', 'volumedetect', '-f', 'null', '-'], { timeoutMs: 12000 });
    const maxVolMatch = vol.stderr.match(/max_volume:\s*([-0-9.]+)\s*dB/);
    const meanVolMatch = vol.stderr.match(/mean_volume:\s*([-0-9.]+)\s*dB/);
    if (maxVolMatch && Number.parseFloat(maxVolMatch[1]) >= -0.1) {
      clippingDetected = true;
      warnings.push(`Peak amplitude (${maxVolMatch[1]} dB) indicates potential digital clipping.`);
    }
    if (meanVolMatch && Number.parseFloat(meanVolMatch[1]) > -5.5) {
      distortionDetected = true;
      warnings.push(`Average RMS loudness (${meanVolMatch[1]} dB) is over-compressed and risks distortion.`);
    }
    const sil = await ffmpeg(['-i', absPath, '-af', 'silencedetect=noise=-45dB:d=1.5', '-f', 'null', '-'], {
      timeoutMs: 12000,
    });
    const silenceMatches = [...sil.stderr.matchAll(/silence_duration:\s*([0-9.]+)/g)].map((m) =>
      Number.parseFloat(m[1]),
    );
    if (silenceMatches.some((d) => d > 2.5)) {
      silenceAnomaly = true;
      warnings.push('Long unintended silence interval (>2.5s) detected.');
    }
  } catch {
    warnings.push('Waveform loudness inspection skipped due to filter error.');
  }

  const words = countText(expectedText).words;
  if (words >= 8 && probe.duration > 0) {
    const impliedWpm = (words / probe.duration) * 60;
    if (probe.duration < 1.2 || impliedWpm > 340) {
      warnings.push(`Transcript mismatch: ${words} words vs ${probe.duration.toFixed(1)}s audio (~${Math.round(impliedWpm)} WPM).`);
    }
  }

  for (const pw of detectPronunciationRisks(expectedText, dict)) {
    warnings.push(pw);
  }

  const status: 'PASS' | 'WARNING' | 'NEEDS_REVISION' =
    clippingDetected || distortionDetected || silenceAnomaly || warnings.length > 0 ? 'WARNING' : 'PASS';
  return { status, durationSec: probe.duration, sampleRateHz, warnings, clippingDetected, distortionDetected, silenceAnomaly };
}

function buildAlignmentSummaryFromSegments(
  segments: VoiceoverSegmentState[],
  manualOverrides?: Record<string, WordTimingEntry[]>,
) {
  let cursor = 0;
  const allTimings: Array<Record<string, unknown>> = [];
  for (const s of segments) {
    const segWords = manualOverrides?.[s.segmentId]?.length
      ? manualOverrides[s.segmentId].map((w) => ({ ...w, source: 'manual_override' as const, uncertain: false }))
      : s.wordTimings;
    if (manualOverrides?.[s.segmentId]?.length) {
      s.wordTimings = segWords;
      s.alignmentSource = 'manual_override';
    }
    for (const w of segWords) {
      allTimings.push({
        ...w,
        segmentId: s.segmentId,
        absoluteStartSec: Number((cursor + w.startSec).toFixed(3)),
        absoluteEndSec: Number((cursor + w.endSec).toFixed(3)),
      });
    }
    cursor += (s.measuredDurationSec || s.estimatedDurationSec) + s.pauseAfterSec;
  }
  const totalWithPauses = Number(cursor.toFixed(3));
  const measuredAudioOnly = Number(segments.reduce((acc, s) => acc + s.measuredDurationSec, 0).toFixed(3));
  const alignmentSource =
    segments.find((s) => s.alignmentSource)?.alignmentSource ||
    (allTimings.some((w) => w.uncertain) ? 'ffmpeg_vad_estimated' : 'elevenlabs_timestamps');
  return { allTimings, totalWithPauses, measuredAudioOnly, alignmentSource };
}

function parseElevenLabsCharacterAlignment(ttsJson: any): WordTimingEntry[] {
  const out: WordTimingEntry[] = [];
  if (ttsJson?.alignment?.characters && Array.isArray(ttsJson.alignment.character_start_times_seconds)) {
    const chars: string[] = ttsJson.alignment.characters;
    const starts: number[] = ttsJson.alignment.character_start_times_seconds;
    const ends: number[] = ttsJson.alignment.character_end_times_seconds || starts;
    let curWord = '';
    let wStart = 0;
    let wEnd = 0;
    for (let ci = 0; ci < chars.length; ci++) {
      const ch = chars[ci];
      if (/\s/.test(ch)) {
        if (curWord) {
          out.push({
            word: curWord,
            startSec: wStart,
            endSec: wEnd,
            uncertain: false,
            source: 'elevenlabs_timestamps',
          });
          curWord = '';
        }
      } else {
        if (!curWord) wStart = starts[ci] ?? 0;
        curWord += ch;
        wEnd = ends[ci] ?? wStart;
      }
    }
    if (curWord) {
      out.push({
        word: curWord,
        startSec: wStart,
        endSec: wEnd,
        uncertain: false,
        source: 'elevenlabs_timestamps',
      });
    }
  }
  return out;
}

export async function resolveOrStageAssetFileOutsideTx(
  storageKey: string,
): Promise<{ absPath: string; isTemp: boolean } | null> {
  const contained = resolveContainedStoragePath(storageKey, STORAGE_DIR);
  if (contained && fs.existsSync(contained)) {
    return { absPath: contained, isTemp: false };
  }
  if (!storageKey || storageKey.includes('\0') || storageKey.includes('..') || path.isAbsolute(storageKey)) {
    return null;
  }
  try {
    const provider = getStorageProvider('api');
    const buf = await provider.getObject(storageKey);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-vo-'));
    const ext = path.extname(storageKey) || '.bin';
    const tmpPath = path.join(tmpDir, `asset${ext}`);
    fs.writeFileSync(tmpPath, buf);
    return { absPath: tmpPath, isTemp: true };
  } catch {
    return null;
  }
}

export async function createVoiceoverSessionTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    scriptId: string;
    scriptRevisionId: string;
    provider?: 'elevenlabs' | 'uploaded' | 'custom';
    voiceId?: string;
    voiceName?: string;
    modelId?: string;
    settings?: Record<string, unknown>;
    globalDelivery?: DeliveryEmotion;
    pronunciationDict?: Array<{ term: string; spokenAs: string }>;
    cloningPermissionConfirmed?: boolean;
    cloneFromSessionId?: string;
  },
) {
  const rev = await tx.get<any>(
    `SELECT * FROM cm_script_revisions WHERE id = ? AND script_id = ? AND project_id = ? AND user_id = ?`,
    [params.scriptRevisionId, params.scriptId, params.projectId, params.userId],
  );
  if (!rev) throw Object.assign(new Error('Script revision not found'), { status: 404 });
  if (!rev.is_approved) {
    throw Object.assign(
      new Error('Voiceover session requires an explicitly approved script revision hash.'),
      { status: 409 },
    );
  }

  let clonedSource: any = null;
  if (params.cloneFromSessionId) {
    clonedSource = await tx.get<any>(
      `SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`,
      [params.cloneFromSessionId, params.userId],
    );
    if (!clonedSource) throw Object.assign(new Error('Source voiceover session to clone not found'), { status: 404 });
  }

  const provider = params.provider || (clonedSource?.provider as any) || 'elevenlabs';
  if (provider === 'custom' && !params.cloningPermissionConfirmed) {
    throw Object.assign(
      new Error('Custom or cloned voice sources require explicit voice-rights and cloning authorization.'),
      { status: 400 },
    );
  }

  const modelId = params.modelId || clonedSource?.model_id || 'eleven_multilingual_v2';
  const cap = ELEVENLABS_MODEL_CAPABILITIES[modelId] || ELEVENLABS_MODEL_CAPABILITIES.eleven_multilingual_v2;
  const rawSettings =
    params.settings ??
    (clonedSource
      ? typeof clonedSource.settings_json === 'string'
        ? JSON.parse(clonedSource.settings_json || '{}')
        : clonedSource.settings_json || {}
      : {});
  const filteredSettings: Record<string, unknown> = {};
  if (cap.supportsSpeed && typeof rawSettings.speed === 'number') filteredSettings.speed = rawSettings.speed;
  if (cap.supportsStability && typeof rawSettings.stability === 'number') filteredSettings.stability = rawSettings.stability;
  if (cap.supportsSimilarity && typeof rawSettings.similarityBoost === 'number') {
    filteredSettings.similarityBoost = rawSettings.similarityBoost;
  }
  if (cap.supportsStyle && typeof rawSettings.style === 'number') filteredSettings.style = rawSettings.style;
  if (cap.supportsSpeakerBoost && typeof rawSettings.speakerBoost === 'boolean') {
    filteredSettings.speakerBoost = rawSettings.speakerBoost;
  }

  const globalDelivery =
    params.globalDelivery || (clonedSource?.global_delivery as DeliveryEmotion) || 'neutral';
  const dict =
    params.pronunciationDict ??
    (clonedSource
      ? typeof clonedSource.pronunciation_dict_json === 'string'
        ? JSON.parse(clonedSource.pronunciation_dict_json || '[]')
        : clonedSource.pronunciation_dict_json || []
      : []);

  const scriptSegments: Array<any> =
    typeof rev.segments_json === 'string' ? JSON.parse(rev.segments_json) : (rev.segments_json ?? []);
  const voSegments: VoiceoverSegmentState[] = scriptSegments.map((seg, i) => ({
    segmentId: seg.id,
    order: seg.order || i + 1,
    text: seg.text,
    delivery: (seg.deliverySuggestion as DeliveryEmotion) || globalDelivery,
    pauseAfterSec: seg.type === 'hook' ? 0.35 : 0.25,
    estimatedDurationSec: seg.estimatedDurationSec || 5,
    measuredDurationSec: 0,
    assetId: null,
    storageKey: null,
    status: 'pending',
    wordTimings: [],
    qaWarnings: [],
  }));

  const voiceId = params.voiceId || clonedSource?.voice_id || '';
  const voiceName = params.voiceName || clonedSource?.voice_name || '';

  const sessionId = uid('vos');
  const contentHash = sha256Canonical({
    scriptRevisionId: rev.id,
    scriptContentHash: rev.content_hash,
    voiceId,
    modelId,
    filteredSettings,
    dict,
    voSegments,
  });
  const timestamp = now();

  const initialHistory = [
    {
      revisionNumber: 1,
      createdAt: timestamp,
      summary: clonedSource ? `Cloned from voice session ${clonedSource.id}` : 'Session created',
      contentHash,
      voiceId,
      modelId,
      measuredDurationSec: 0,
      combinedAssetId: null,
      segments: voSegments,
    },
  ];

  await tx.run(
    `INSERT INTO cm_voiceover_sessions
     (id, user_id, project_id, script_id, script_revision_id, script_content_hash, provider, voice_id, voice_name, model_id, settings_json, global_delivery, pronunciation_dict_json, segments_json, alignment_json, qa_report_json, qa_status, measured_duration_sec, content_hash, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}'::jsonb, ?, 'NEEDS_REVISION', 0, ?, 'draft', ?, ?)`,
    [
      sessionId,
      params.userId,
      params.projectId,
      params.scriptId,
      rev.id,
      rev.content_hash,
      provider,
      voiceId,
      voiceName,
      modelId,
      JSON.stringify({ ...filteredSettings, cloningPermissionConfirmed: Boolean(params.cloningPermissionConfirmed) }),
      globalDelivery,
      JSON.stringify(dict),
      JSON.stringify(voSegments),
      JSON.stringify({ qaStatus: 'NEEDS_REVISION', history: initialHistory, warnings: [] }),
      contentHash,
      timestamp,
      timestamp,
    ],
  );

  await executeBoundedAgentTx({
    tx,
    userId: params.userId,
    projectId: params.projectId,
    orchestratorRunId: sessionId,
    agentName: 'VoiceDirector',
    input: {
      modelId,
      globalDelivery,
      segmentCount: voSegments.length,
      provider,
    },
    executor: async () => ({
      output: {
        modelId,
        globalDelivery,
        supportedSettingsCount: Object.keys(filteredSettings).length,
        segmentCount: voSegments.length,
      },
      tokensUsed: 15,
      modelId: 'deterministic-voice-director-v1',
    }),
  }).catch(() => {});

  return { sessionId, contentHash, modelCapabilities: cap, segments: voSegments };
}

export async function updateVoiceoverSessionTx(
  tx: TxClient,
  params: {
    userId: string;
    sessionId: string;
    voiceId?: string;
    voiceName?: string;
    modelId?: string;
    provider?: 'elevenlabs' | 'uploaded' | 'custom';
    cloningPermissionConfirmed?: boolean;
    settings?: Record<string, unknown>;
    globalDelivery?: DeliveryEmotion;
    pronunciationDict?: Array<{ term: string; spokenAs: string }>;
    segmentUpdates?: Array<{
      segmentId: string;
      delivery?: DeliveryEmotion;
      deliveryInstruction?: string;
      pauseAfterSec?: number;
    }>;
    wordTimingOverrides?: Record<string, WordTimingEntry[]>;
    restoreRevisionNumber?: number;
  },
) {
  const sess = await tx.get<any>(`SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [
    params.sessionId,
    params.userId,
  ]);
  if (!sess) throw Object.assign(new Error('Voiceover session not found'), { status: 404 });
  if (sess.status === 'invalidated') {
    throw Object.assign(
      new Error('Voiceover session was invalidated by a script update. Create a new session for the approved script.'),
      { status: 409 },
    );
  }

  const qaPrev =
    typeof sess.qa_report_json === 'string' ? JSON.parse(sess.qa_report_json || '{}') : sess.qa_report_json || {};
  const history: any[] = Array.isArray(qaPrev.history) ? qaPrev.history : [];

  let segments: VoiceoverSegmentState[] =
    typeof sess.segments_json === 'string' ? JSON.parse(sess.segments_json || '[]') : sess.segments_json || [];
  let nextModelId = params.modelId || sess.model_id || 'eleven_multilingual_v2';
  let nextVoiceId = params.voiceId !== undefined ? params.voiceId : sess.voice_id;
  const nextVoiceName = params.voiceName !== undefined ? params.voiceName : sess.voice_name;
  const nextProvider = params.provider || sess.provider || 'elevenlabs';
  const nextDelivery = params.globalDelivery || sess.global_delivery || 'neutral';
  const prevSettings =
    typeof sess.settings_json === 'string' ? JSON.parse(sess.settings_json || '{}') : sess.settings_json || {};
  const nextConsent =
    params.cloningPermissionConfirmed !== undefined
      ? params.cloningPermissionConfirmed
      : Boolean(prevSettings.cloningPermissionConfirmed);

  if (nextProvider === 'custom' && !nextConsent) {
    throw Object.assign(
      new Error('Custom or cloned voice sources require explicit voice-rights and cloning authorization.'),
      { status: 400 },
    );
  }

  let nextCombinedAssetId: string | null = sess.combined_asset_id ?? null;
  if (typeof params.restoreRevisionNumber === 'number') {
    const targetSnap = history.find((h) => Number(h.revisionNumber) === params.restoreRevisionNumber);
    if (!targetSnap) {
      throw Object.assign(new Error(`Voiceover revision #${params.restoreRevisionNumber} not found`), { status: 404 });
    }
    segments = Array.isArray(targetSnap.segments) ? targetSnap.segments : segments;
    nextVoiceId = targetSnap.voiceId ?? nextVoiceId;
    nextModelId = targetSnap.modelId ?? nextModelId;
    nextCombinedAssetId = targetSnap.combinedAssetId ?? null;
  }

  const cap = ELEVENLABS_MODEL_CAPABILITIES[nextModelId] || ELEVENLABS_MODEL_CAPABILITIES.eleven_multilingual_v2;
  const mergedRaw = { ...prevSettings, ...(params.settings ?? {}) };
  const filteredSettings: Record<string, unknown> = { cloningPermissionConfirmed: nextConsent };
  if (cap.supportsSpeed && typeof mergedRaw.speed === 'number') filteredSettings.speed = mergedRaw.speed;
  if (cap.supportsStability && typeof mergedRaw.stability === 'number') filteredSettings.stability = mergedRaw.stability;
  if (cap.supportsSimilarity && typeof mergedRaw.similarityBoost === 'number') {
    filteredSettings.similarityBoost = mergedRaw.similarityBoost;
  }
  if (cap.supportsStyle && typeof mergedRaw.style === 'number') filteredSettings.style = mergedRaw.style;
  if (cap.supportsSpeakerBoost && typeof mergedRaw.speakerBoost === 'boolean') {
    filteredSettings.speakerBoost = mergedRaw.speakerBoost;
  }

  const nextDict =
    params.pronunciationDict ??
    (typeof sess.pronunciation_dict_json === 'string'
      ? JSON.parse(sess.pronunciation_dict_json || '[]')
      : sess.pronunciation_dict_json || []);

  if (Array.isArray(params.segmentUpdates)) {
    const updMap = new Map(params.segmentUpdates.map((u) => [u.segmentId, u]));
    segments = segments.map((s) => {
      const u = updMap.get(s.segmentId);
      if (!u) return s;
      return {
        ...s,
        delivery: u.delivery ?? s.delivery,
        deliveryInstruction: u.deliveryInstruction !== undefined ? u.deliveryInstruction : s.deliveryInstruction,
        pauseAfterSec: typeof u.pauseAfterSec === 'number' ? Math.max(0, Math.min(4, u.pauseAfterSec)) : s.pauseAfterSec,
      };
    });
  }

  const aligned = buildAlignmentSummaryFromSegments(segments, params.wordTimingOverrides);
  const readyCount = segments.filter((s) => s.assetId && s.status === 'ready').length;
  const blockedCount = segments.filter((s) => s.status === 'blocked').length;
  const missingSegs = segments.filter((s) => !s.assetId || s.status !== 'ready');
  const nextQaStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =
    blockedCount > 0
      ? 'BLOCKED'
      : missingSegs.length > 0
        ? 'NEEDS_REVISION'
        : segments.some((s) => s.qaWarnings.length > 0)
          ? 'WARNING'
          : 'PASS';
  const nextStatus = readyCount === 0 ? 'draft' : missingSegs.length > 0 ? 'generating' : 'ready';
  const contentHash = sha256Canonical({
    scriptContentHash: sess.script_content_hash,
    voiceId: nextVoiceId,
    modelId: nextModelId,
    filteredSettings,
    nextDict,
    segments,
  });
  const ts = now();
  const nextHistory = [
    ...history.slice(-14),
    {
      revisionNumber: history.length + 1,
      createdAt: ts,
      summary:
        typeof params.restoreRevisionNumber === 'number'
          ? `Restored revision #${params.restoreRevisionNumber}`
          : 'Updated voiceover settings / timing',
      contentHash,
      voiceId: nextVoiceId,
      modelId: nextModelId,
      measuredDurationSec: aligned.totalWithPauses,
      combinedAssetId: nextCombinedAssetId,
      segments,
    },
  ];

  await tx.run(
    `UPDATE cm_voiceover_sessions
     SET provider = ?, voice_id = ?, voice_name = ?, model_id = ?, settings_json = ?, global_delivery = ?, pronunciation_dict_json = ?,
         segments_json = ?, alignment_json = ?, qa_report_json = ?, qa_status = ?, measured_duration_sec = ?, combined_asset_id = ?,
         content_hash = ?, status = ?, approved_at = NULL, updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [
      nextProvider,
      nextVoiceId,
      nextVoiceName,
      nextModelId,
      JSON.stringify(filteredSettings),
      nextDelivery,
      JSON.stringify(nextDict),
      JSON.stringify(segments),
      JSON.stringify({
        totalMeasuredDurationSec: aligned.totalWithPauses,
        audioOnlyDurationSec: aligned.measuredAudioOnly,
        alignmentSource: aligned.alignmentSource,
        words: aligned.allTimings,
      }),
      JSON.stringify({
        ...qaPrev,
        qaStatus: nextQaStatus,
        missingSegments: missingSegs.map((m) => m.segmentId),
        warnings: segments.flatMap((s) => s.qaWarnings),
        history: nextHistory,
      }),
      nextQaStatus,
      aligned.totalWithPauses,
      nextCombinedAssetId,
      contentHash,
      nextStatus,
      ts,
      sess.id,
      params.userId,
    ],
  );

  return {
    sessionId: sess.id,
    contentHash,
    status: nextStatus,
    qaStatus: nextQaStatus,
    measuredDurationSec: aligned.totalWithPauses,
    modelCapabilities: cap,
    segments,
    history: nextHistory,
  };
}

export async function getDailyTtsUsageTx(
  tx: TxClient,
  userId: string,
): Promise<{ charsUsedToday: number; dailyLimitChars: number; remainingChars: number }> {
  const row = await tx.get<{ total_chars: number | string }>(
    `SELECT COALESCE(SUM(quantity), 0) AS total_chars
     FROM usage_records
     WHERE user_id = ? AND kind = 'tts_chars' AND created_at >= NOW() - INTERVAL '24 hours'`,
    [userId],
  );
  const charsUsedToday = Math.max(0, Math.round(Number(row?.total_chars ?? 0)));
  const dailyLimitChars = Math.max(1, Number.parseInt(process.env.CREATE_MODE_MAX_DAILY_TTS_CHARS || '120000', 10));
  return {
    charsUsedToday,
    dailyLimitChars,
    remainingChars: Math.max(0, dailyLimitChars - charsUsedToday),
  };
}

export async function auditionElevenLabsVoiceOutsideTx(params: {
  userId: string;
  projectId?: string | null;
  voiceId: string;
  modelId?: string;
  sampleText: string;
  totalScriptWordCount?: number;
  expectedWpm?: number;
  settings?: Record<string, unknown>;
  elevenlabsApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const key = params.elevenlabsApiKey ?? process.env.ELEVENLABS_API_KEY ?? '';
  if (!key) {
    return {
      blocked: true as const,
      code: 'ELEVENLABS_UNCONFIGURED',
      reason: 'ELEVENLABS_API_KEY not configured; audition preview requires live credentials.',
    };
  }
  const modelId = params.modelId || 'eleven_flash_v2_5';
  const cap = ELEVENLABS_MODEL_CAPABILITIES[modelId] || ELEVENLABS_MODEL_CAPABILITIES.eleven_flash_v2_5;
  const trimmedSample = params.sampleText.trim().slice(0, 260) || 'Testing natural narration pacing and vocal clarity.';
  const sampleWords = Math.max(1, countText(trimmedSample).words);

  const userRecord = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_check_tts_audition_quota' },
    async (tx) => {
      const exists = await tx.get<{ id: string }>(`SELECT id FROM users WHERE id = ?`, [params.userId]);
      if (!exists) return { exists: false, quota: null };
      const quota = await getDailyTtsUsageTx(tx, params.userId);
      return { exists: true, quota };
    },
  );
  if (userRecord.exists && userRecord.quota && userRecord.quota.charsUsedToday + trimmedSample.length > userRecord.quota.dailyLimitChars) {
    return {
      blocked: true as const,
      code: 'TTS_QUOTA_EXCEEDED',
      reason: `Daily ElevenLabs voice synthesis character quota (${userRecord.quota.dailyLimitChars}) reached for today.`,
    };
  }

  const fetchImpl = params.fetchFn || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let ttsRes: Response;
  try {
    ttsRes = await fetchImpl(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(params.voiceId)}/with-timestamps`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'xi-api-key': key,
        },
        signal: controller.signal,
        body: JSON.stringify({
          text: trimmedSample,
          model_id: modelId,
          voice_settings: {
            stability: typeof params.settings?.stability === 'number' ? params.settings.stability : 0.5,
            similarity_boost:
              cap.supportsSimilarity && typeof params.settings?.similarityBoost === 'number'
                ? params.settings.similarityBoost
                : 0.75,
            style: cap.supportsStyle && typeof params.settings?.style === 'number' ? params.settings.style : 0,
            use_speaker_boost: cap.supportsSpeakerBoost ? Boolean(params.settings?.speakerBoost ?? true) : false,
          },
        }),
      },
    );
  } finally {
    clearTimeout(timer);
  }

  if (!ttsRes.ok) {
    throw new Error(`ElevenLabs audition HTTP ${ttsRes.status}`);
  }
  const ttsJson: any = await ttsRes.json();
  const audioBuf = Buffer.from(ttsJson.audio_base64 || '', 'base64');
  if (audioBuf.length === 0) throw new Error('ElevenLabs returned empty audition audio');

  // Measure real sample duration from character timestamps or probe fallback cleanly
  const alignedWords = parseElevenLabsCharacterAlignment(ttsJson);
  let measuredSampleSec =
    alignedWords.length > 0 ? Math.max(0.2, alignedWords[alignedWords.length - 1].endSec) : 0;

  let assetId: string | null = null;
  let audioUrl: string | null = null;

  if (params.projectId) {
    assetId = uid('ast');
    const relKey = path.join('storage', 'assets', params.userId, `${assetId}.mp3`);
    const containedAbs = resolveContainedStoragePath(relKey, STORAGE_DIR);
    if (!containedAbs) throw new Error('Invalid audition asset path');
    fs.mkdirSync(path.dirname(containedAbs), { recursive: true });
    fs.writeFileSync(containedAbs, audioBuf);
    try {
      await getStorageProvider('api').putObject(relKey.replace(/\\/g, '/'), audioBuf, 'audio/mpeg');
    } catch {
      // local storage already holds the contained binary in dev/test
    }
    if (measuredSampleSec <= 0 && HAS_FFMPEG) {
      const probed = await probeMedia(containedAbs).catch(() => null);
      if (probed?.duration) measuredSampleSec = probed.duration;
    }
    await withTransaction(
      { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_audition_asset' },
      (tx) =>
        tx.run(
          `INSERT INTO project_assets (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, duration, checksum, storage_key, status, scan_status, created_at)
           VALUES (?, ?, ?, 'voiceover', ?, 'voice-audition-sample.mp3', 'audio/mpeg', 'audio/mpeg', ?, ?, ?, ?, 'ready', 'clean', ?)`,
          [
            assetId,
            params.projectId,
            params.userId,
            `${assetId}.mp3`,
            audioBuf.length,
            measuredSampleSec,
            sha256Hex(audioBuf),
            relKey,
            now(),
          ],
        ),
    );
    audioUrl = `/api/assets/${encodeURIComponent(assetId)}/file`;
  } else {
    audioUrl = `data:audio/mpeg;base64,${audioBuf.toString('base64')}`;
  }

  if (measuredSampleSec <= 0) {
    measuredSampleSec = Number(((sampleWords / Math.max(60, params.expectedWpm || 140)) * 60).toFixed(2));
  }
  const effectiveWpm = Number(((sampleWords / Math.max(0.25, measuredSampleSec)) * 60).toFixed(1));
  const scriptWords = Math.max(sampleWords, Number(params.totalScriptWordCount ?? sampleWords));
  const calibratedScriptDurationSec = Number(((measuredSampleSec / sampleWords) * scriptWords).toFixed(1));

  if (userRecord.exists) {
    await withTransaction(
      { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_record_tts_audition' },
      (tx) =>
        trackUsageTx(tx, params.userId, 'tts_chars', trimmedSample.length, 'chars', 0, {
          voiceId: params.voiceId,
          modelId,
          audition: true,
        }),
    );
  }

  return {
    blocked: false as const,
    voiceId: params.voiceId,
    assetId,
    audioUrl,
    sampleText: trimmedSample,
    measuredSampleSec: Number(measuredSampleSec.toFixed(2)),
    measuredWpm: effectiveWpm,
    calibratedScriptDurationSec,
    note: `Audition sample measured ${measuredSampleSec.toFixed(1)}s (${effectiveWpm} WPM). Projected full script: ~${calibratedScriptDurationSec}s prior to full synthesis.`,
  };
}

export interface PreparedSegmentSynthesis {
  userId: string;
  session: any;
  segments: VoiceoverSegmentState[];
  targetIdx: number;
  seg: VoiceoverSegmentState;
  dict: Array<{ term: string; spokenAs: string }>;
  spokenText: string;
  cap: VoiceModelCapability;
  settingsObj: Record<string, unknown>;
  uploadedAsset: { id: string; storage_key: string } | null;
}

export async function prepareVoiceoverSegmentSynthesisTx(
  tx: TxClient,
  params: {
    userId: string;
    sessionId: string;
    segmentId: string;
    delivery?: DeliveryEmotion;
    deliveryInstruction?: string;
    pauseAfterSec?: number;
    uploadedAssetId?: string;
  },
): Promise<PreparedSegmentSynthesis> {
  const sess = await tx.get<any>(`SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [
    params.sessionId,
    params.userId,
  ]);
  if (!sess) throw Object.assign(new Error('Voiceover session not found'), { status: 404 });
  if (sess.status === 'invalidated') {
    throw Object.assign(
      new Error('Voiceover session was invalidated by a script update. Create or resync with the approved script revision.'),
      { status: 409 },
    );
  }

  const segments: VoiceoverSegmentState[] =
    typeof sess.segments_json === 'string' ? JSON.parse(sess.segments_json) : sess.segments_json ?? [];
  const targetIdx = segments.findIndex((s) => s.segmentId === params.segmentId);
  if (targetIdx === -1) throw Object.assign(new Error('Voiceover segment not found'), { status: 404 });

  const seg = { ...segments[targetIdx] };
  if (params.delivery) seg.delivery = params.delivery;
  if (params.deliveryInstruction !== undefined) seg.deliveryInstruction = params.deliveryInstruction;
  if (typeof params.pauseAfterSec === 'number') seg.pauseAfterSec = Math.max(0, Math.min(4, params.pauseAfterSec));

  const dict =
    typeof sess.pronunciation_dict_json === 'string'
      ? JSON.parse(sess.pronunciation_dict_json || '[]')
      : sess.pronunciation_dict_json ?? [];
  const cap =
    ELEVENLABS_MODEL_CAPABILITIES[sess.model_id || 'eleven_multilingual_v2'] ||
    ELEVENLABS_MODEL_CAPABILITIES.eleven_multilingual_v2;
  const spokenText = formatElevenLabsSpokenText({
    text: seg.text,
    dict,
    delivery: seg.delivery,
    deliveryInstruction: seg.deliveryInstruction,
    cap,
  });
  const settingsObj =
    typeof sess.settings_json === 'string' ? JSON.parse(sess.settings_json || '{}') : sess.settings_json || {};

  if (!params.uploadedAssetId) {
    if (sess.provider === 'custom' && !settingsObj.cloningPermissionConfirmed) {
      throw Object.assign(
        new Error('Custom voice cloning authorization must be confirmed before synthesis.'),
        { status: 400 },
      );
    }
    const ttsQuota = await getDailyTtsUsageTx(tx, params.userId);
    if (ttsQuota.charsUsedToday + spokenText.length > ttsQuota.dailyLimitChars) {
      throw Object.assign(
        new Error(`Daily ElevenLabs voice synthesis character quota (${ttsQuota.dailyLimitChars} chars) reached.`),
        { status: 429, code: 'TTS_QUOTA_EXCEEDED' },
      );
    }
  }

  let uploadedAsset: { id: string; storage_key: string } | null = null;
  if (params.uploadedAssetId) {
    const uploaded = await tx.get<any>(
      `SELECT id, storage_key FROM project_assets WHERE id = ? AND user_id = ? AND kind = 'voiceover' AND scan_status = 'clean'`,
      [params.uploadedAssetId, params.userId],
    );
    if (!uploaded) {
      throw Object.assign(new Error('Uploaded voiceover asset not found or not scanned clean'), { status: 404 });
    }
    uploadedAsset = { id: String(uploaded.id), storage_key: String(uploaded.storage_key) };
  }

  return {
    userId: params.userId,
    session: sess,
    segments,
    targetIdx,
    seg,
    dict,
    spokenText,
    cap,
    settingsObj,
    uploadedAsset,
  };
}

export interface ExternalSegmentSynthesisResult {
  blocked: boolean;
  reason?: string;
  assetId: string | null;
  storageKey: string | null;
  generatedAssetRecord?: {
    id: string;
    size: number;
    checksum: string;
    durationSec: number;
    originalName: string;
  } | null;
  measuredDurationSec: number;
  wordTimings: WordTimingEntry[];
  alignmentSource: 'elevenlabs_timestamps' | 'ffmpeg_vad_estimated' | 'proportional_estimated';
  qaStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED';
  qaWarnings: string[];
}

export async function executeVoiceoverSegmentSynthesisExternal(params: {
  prepared: PreparedSegmentSynthesis;
  elevenlabsApiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<ExternalSegmentSynthesisResult> {
  const { prepared } = params;
  const { session, seg, dict, spokenText, cap, settingsObj, uploadedAsset } = prepared;

  let relKey = '';
  let assetId = '';
  let absPath = '';
  let generatedRecord: ExternalSegmentSynthesisResult['generatedAssetRecord'] = null;
  let elevenLabsWords: WordTimingEntry[] = [];
  let cleanupTempDir: string | null = null;

  try {
    if (uploadedAsset) {
      assetId = uploadedAsset.id;
      relKey = uploadedAsset.storage_key;
      const resolved = await resolveOrStageAssetFileOutsideTx(relKey);
      if (!resolved) {
        return {
          blocked: false,
          assetId,
          storageKey: relKey,
          generatedAssetRecord: null,
          measuredDurationSec: 0,
          wordTimings: [],
          alignmentSource: 'proportional_estimated',
          qaStatus: 'BLOCKED',
          qaWarnings: ['Uploaded voiceover file could not be resolved inside secure storage root.'],
        };
      }
      absPath = resolved.absPath;
      if (resolved.isTemp) cleanupTempDir = path.dirname(resolved.absPath);
    } else {
      const key = params.elevenlabsApiKey ?? process.env.ELEVENLABS_API_KEY ?? '';
      if (!key) {
        return {
          blocked: true,
          reason:
            'ELEVENLABS_API_KEY not configured; upload a voiceover recording or configure ElevenLabs credentials.',
          assetId: null,
          storageKey: null,
          generatedAssetRecord: null,
          measuredDurationSec: 0,
          wordTimings: [],
          alignmentSource: 'proportional_estimated',
          qaStatus: 'BLOCKED',
          qaWarnings: [
            'ELEVENLABS_API_KEY not configured; upload a voiceover recording or configure ElevenLabs credentials.',
          ],
        };
      }

      if (!session.voice_id) {
        throw Object.assign(new Error('Select an authorized ElevenLabs voiceId first'), { status: 400 });
      }

      const fetchImpl = params.fetchFn || fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      let ttsRes: Response;
      try {
        ttsRes = await fetchImpl(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(session.voice_id)}/with-timestamps`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'xi-api-key': key,
            },
            signal: controller.signal,
            body: JSON.stringify({
              text: spokenText,
              model_id: session.model_id || 'eleven_multilingual_v2',
              voice_settings: {
                stability: cap.supportsStability && typeof settingsObj.stability === 'number' ? settingsObj.stability : 0.5,
                similarity_boost:
                  cap.supportsSimilarity && typeof settingsObj.similarityBoost === 'number'
                    ? settingsObj.similarityBoost
                    : 0.75,
                style: cap.supportsStyle && typeof settingsObj.style === 'number' ? settingsObj.style : 0,
                use_speaker_boost: cap.supportsSpeakerBoost ? Boolean(settingsObj.speakerBoost ?? true) : false,
              },
            }),
          },
        );
      } finally {
        clearTimeout(timer);
      }

      if (!ttsRes.ok) {
        throw new Error(`ElevenLabs synthesis HTTP ${ttsRes.status}`);
      }
      const ttsJson: any = await ttsRes.json();
      const audioBuf = Buffer.from(ttsJson.audio_base64 || '', 'base64');
      if (audioBuf.length === 0) throw new Error('ElevenLabs returned empty audio buffer');

      assetId = uid('ast');
      relKey = path.join('storage', 'assets', prepared.userId, `${assetId}.mp3`);
      const contained = resolveContainedStoragePath(relKey, STORAGE_DIR);
      if (!contained) throw new Error('Generated voiceover asset path failed containment validation');
      absPath = contained;
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, audioBuf);
      try {
        await getStorageProvider('api').putObject(relKey.replace(/\\/g, '/'), audioBuf, 'audio/mpeg');
      } catch {
        // Local storage already persisted contained binary
      }
      generatedRecord = {
        id: assetId,
        size: audioBuf.length,
        checksum: sha256Hex(audioBuf),
        durationSec: 0,
        originalName: `vo-seg-${seg.order}.mp3`,
      };
      elevenLabsWords = parseElevenLabsCharacterAlignment(ttsJson);
    }

    const audioQa = await runAudioQaCheck(absPath, spokenText, dict);
    if (generatedRecord) generatedRecord.durationSec = Number(audioQa.durationSec.toFixed(3));

    let wordTimings: WordTimingEntry[] = elevenLabsWords;
    let alignmentSource: ExternalSegmentSynthesisResult['alignmentSource'] = 'elevenlabs_timestamps';
    if (wordTimings.length === 0) {
      const intervals = await runFfmpegSpeechVadIntervalsOutsideTx(absPath, audioQa.durationSec);
      const vadRes = buildVadWordAlignment(spokenText, intervals, audioQa.durationSec);
      wordTimings = vadRes.words;
      alignmentSource = vadRes.source;
    }

    return {
      blocked: false,
      assetId,
      storageKey: relKey,
      generatedAssetRecord: generatedRecord,
      measuredDurationSec: Number(audioQa.durationSec.toFixed(3)),
      wordTimings,
      alignmentSource,
      qaStatus: audioQa.status,
      qaWarnings: audioQa.warnings,
    };
  } finally {
    if (cleanupTempDir) {
      try {
        fs.rmSync(cleanupTempDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

export interface StitchedCombinedResult {
  assetId: string;
  storageKey: string;
  size: number;
  checksum: string;
  durationSec: number;
}

/**
 * Stitches all ready segments (with exact per-segment pause durations) outside DB transactions via FFmpeg.
 */
export async function stitchVoiceoverSegmentsExternal(params: {
  userId: string;
  segments: VoiceoverSegmentState[];
}): Promise<StitchedCombinedResult | null> {
  if (!HAS_FFMPEG) return null;
  const readySegs = params.segments.filter((s) => s.status === 'ready' && s.storageKey);
  if (readySegs.length === 0) return null;

  const stagedPaths: string[] = [];
  const tempDirs: string[] = [];
  try {
    const resolvedFiles: Array<{ seg: VoiceoverSegmentState; absPath: string }> = [];
    for (const s of readySegs) {
      const r = await resolveOrStageAssetFileOutsideTx(s.storageKey!);
      if (!r || !fs.existsSync(r.absPath)) continue;
      if (r.isTemp) tempDirs.push(path.dirname(r.absPath));
      resolvedFiles.push({ seg: s, absPath: r.absPath });
    }
    if (resolvedFiles.length === 0) return null;

    const combinedAssetId = uid('ast');
    const relKey = path.join('storage', 'assets', params.userId, `${combinedAssetId}.mp3`);
    const outAbs = resolveContainedStoragePath(relKey, STORAGE_DIR);
    if (!outAbs) return null;
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });

    const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-vo-stitch-'));
    tempDirs.push(scratchDir);

    const args: string[] = [];
    const filterNodes: string[] = [];
    let inputIdx = 0;

    for (let i = 0; i < resolvedFiles.length; i++) {
      const item = resolvedFiles[i];
      args.push('-i', item.absPath);
      filterNodes.push(`[${inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${inputIdx}]`);
      stagedPaths.push(`[a${inputIdx}]`);
      inputIdx++;

      const pauseSec = Math.max(0, Math.min(4, Number(item.seg.pauseAfterSec || 0)));
      if (pauseSec >= 0.05 && i < resolvedFiles.length - 1) {
        args.push('-f', 'lavfi', '-t', pauseSec.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
        filterNodes.push(`[${inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${inputIdx}]`);
        stagedPaths.push(`[a${inputIdx}]`);
        inputIdx++;
      }
    }

    const concatInputs = stagedPaths.join('');
    const filterComplex = `${filterNodes.join(';')};${concatInputs}concat=n=${stagedPaths.length}:v=0:a=1[aout]`;

    const res = await ffmpeg(
      [...args, '-filter_complex', filterComplex, '-map', '[aout]', '-c:a', 'libmp3lame', '-b:a', '192k', '-y', outAbs],
      { timeoutMs: 45000 },
    );
    if (res.code !== 0 || !fs.existsSync(outAbs)) return null;

    const outBuf = fs.readFileSync(outAbs);
    const probed = await probeMedia(outAbs).catch(() => null);
    try {
      await getStorageProvider('api').putObject(relKey.replace(/\\/g, '/'), outBuf, 'audio/mpeg');
    } catch {}

    return {
      assetId: combinedAssetId,
      storageKey: relKey,
      size: outBuf.length,
      checksum: sha256Hex(outBuf),
      durationSec: Number((probed?.duration ?? readySegs.reduce((a, b) => a + b.measuredDurationSec, 0)).toFixed(3)),
    };
  } finally {
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {}
    }
  }
}

export async function commitVoiceoverSegmentSynthesisTx(
  tx: TxClient,
  params: {
    prepared: PreparedSegmentSynthesis;
    external: ExternalSegmentSynthesisResult;
    stitched?: StitchedCombinedResult | null;
  },
) {
  const { prepared, external, stitched } = params;
  const sess = await tx.get<any>(`SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [
    prepared.session.id,
    prepared.userId,
  ]);
  if (!sess) throw Object.assign(new Error('Voiceover session not found'), { status: 404 });
  if (sess.status === 'invalidated') {
    throw Object.assign(new Error('Voiceover session invalidated concurrently by script update'), { status: 409 });
  }

  const segments: VoiceoverSegmentState[] =
    typeof sess.segments_json === 'string' ? JSON.parse(sess.segments_json) : sess.segments_json ?? [];
  const targetIdx = segments.findIndex((s) => s.segmentId === prepared.seg.segmentId);
  if (targetIdx === -1) throw Object.assign(new Error('Voiceover segment not found'), { status: 404 });

  if (external.blocked) {
    const blockedSeg: VoiceoverSegmentState = {
      ...segments[targetIdx],
      ...prepared.seg,
      status: 'blocked',
      qaWarnings: external.qaWarnings,
    };
    segments[targetIdx] = blockedSeg;
    await tx.run(
      `UPDATE cm_voiceover_sessions SET segments_json = ?, status = 'blocked', qa_status = 'BLOCKED', updated_at = ? WHERE id = ? AND user_id = ?`,
      [JSON.stringify(segments), now(), sess.id, prepared.userId],
    );
    return { blocked: true as const, reason: external.reason || blockedSeg.qaWarnings[0], segment: blockedSeg };
  }

  const ts = now();
  if (external.generatedAssetRecord && external.assetId && external.storageKey) {
    await tx.run(
      `INSERT INTO project_assets (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, duration, checksum, storage_key, status, scan_status, created_at)
       VALUES (?, ?, ?, 'voiceover', ?, ?, 'audio/mpeg', 'audio/mpeg', ?, ?, ?, ?, 'ready', 'clean', ?)`,
      [
        external.assetId,
        sess.project_id,
        prepared.userId,
        `${external.assetId}.mp3`,
        external.generatedAssetRecord.originalName,
        external.generatedAssetRecord.size,
        external.generatedAssetRecord.durationSec,
        external.generatedAssetRecord.checksum,
        external.storageKey,
        ts,
      ],
    );
    await trackUsageTx(tx, prepared.userId, 'tts_chars', prepared.spokenText.length, 'chars', 0, {
      sessionId: sess.id,
      segmentId: prepared.seg.segmentId,
      modelId: sess.model_id,
    });
    await trackUsageTx(tx, prepared.userId, 'storage', external.generatedAssetRecord.size, 'bytes', 0, {
      assetId: external.assetId,
    });
  }

  let nextCombinedAssetId: string | null = sess.combined_asset_id ?? null;
  if (stitched) {
    await tx.run(
      `INSERT INTO project_assets (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, duration, checksum, storage_key, status, scan_status, created_at)
       VALUES (?, ?, ?, 'voiceover', ?, 'voiceover-combined.mp3', 'audio/mpeg', 'audio/mpeg', ?, ?, ?, ?, 'ready', 'clean', ?)`,
      [
        stitched.assetId,
        sess.project_id,
        prepared.userId,
        `${stitched.assetId}.mp3`,
        stitched.size,
        stitched.durationSec,
        stitched.checksum,
        stitched.storageKey,
        ts,
      ],
    );
    nextCombinedAssetId = stitched.assetId;
  }

  const updatedSeg: VoiceoverSegmentState = {
    ...segments[targetIdx],
    ...prepared.seg,
    assetId: external.assetId,
    storageKey: external.storageKey,
    measuredDurationSec: external.measuredDurationSec,
    qaWarnings: external.qaWarnings,
    status: external.qaStatus === 'BLOCKED' ? 'blocked' : 'ready',
    alignmentSource: external.alignmentSource,
    wordTimings: external.wordTimings,
  };
  segments[targetIdx] = updatedSeg;

  const aligned = buildAlignmentSummaryFromSegments(segments);
  const measuredTotal = stitched?.durationSec ?? aligned.measuredAudioOnly;
  const missingSegs = segments.filter((s) => !s.assetId || s.status !== 'ready');
  const blockedSegs = segments.filter((s) => s.status === 'blocked');
  const hasWarnings = segments.some((s) => s.qaWarnings.length > 0);
  const qaStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =
    blockedSegs.length > 0 ? 'BLOCKED' : missingSegs.length > 0 ? 'NEEDS_REVISION' : hasWarnings ? 'WARNING' : 'PASS';
  const nextStatus = blockedSegs.length > 0 ? 'blocked' : missingSegs.length > 0 ? 'generating' : 'ready';
  const nextHash = sha256Canonical({ scriptContentHash: sess.script_content_hash, segments, nextCombinedAssetId });

  const qaPrev =
    typeof sess.qa_report_json === 'string' ? JSON.parse(sess.qa_report_json || '{}') : sess.qa_report_json || {};
  const history: any[] = Array.isArray(qaPrev.history) ? qaPrev.history : [];
  const nextHistory = [
    ...history.slice(-14),
    {
      revisionNumber: history.length + 1,
      createdAt: ts,
      summary: `Synthesized segment ${updatedSeg.order} (${updatedSeg.delivery})`,
      contentHash: nextHash,
      voiceId: sess.voice_id,
      modelId: sess.model_id,
      measuredDurationSec: measuredTotal,
      combinedAssetId: nextCombinedAssetId,
      segments,
    },
  ];

  await tx.run(
    `UPDATE cm_voiceover_sessions
     SET segments_json = ?, alignment_json = ?, qa_report_json = ?, qa_status = ?, measured_duration_sec = ?, combined_asset_id = ?, content_hash = ?, status = ?, approved_at = NULL, updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [
      JSON.stringify(segments),
      JSON.stringify({
        totalMeasuredDurationSec: measuredTotal,
        alignmentSource: aligned.alignmentSource,
        words: aligned.allTimings,
      }),
      JSON.stringify({
        qaStatus,
        missingSegments: missingSegs.map((m) => m.segmentId),
        warnings: segments.flatMap((s) => s.qaWarnings),
        history: nextHistory,
      }),
      qaStatus,
      measuredTotal,
      nextCombinedAssetId,
      nextHash,
      nextStatus,
      ts,
      sess.id,
      prepared.userId,
    ],
  );

  return {
    blocked: false as const,
    segment: updatedSeg,
    measuredTotalDurationSec: measuredTotal,
    combinedAssetId: nextCombinedAssetId,
    qaStatus,
    sessionHash: nextHash,
  };
}

/**
 * Decouples ElevenLabs API + FFmpeg VAD + FFmpeg audio stitching completely outside PostgreSQL transactions.
 */
export async function synthesizeVoiceoverSegmentOutsideTx(params: {
  userId: string;
  sessionId: string;
  segmentId: string;
  delivery?: DeliveryEmotion;
  deliveryInstruction?: string;
  pauseAfterSec?: number;
  uploadedAssetId?: string;
  elevenlabsApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const prepared = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_vo_prep_synth' },
    (tx) =>
      prepareVoiceoverSegmentSynthesisTx(tx, {
        userId: params.userId,
        sessionId: params.sessionId,
        segmentId: params.segmentId,
        delivery: params.delivery,
        deliveryInstruction: params.deliveryInstruction,
        pauseAfterSec: params.pauseAfterSec,
        uploadedAssetId: params.uploadedAssetId,
      }),
  );

  const external = await executeVoiceoverSegmentSynthesisExternal({
    prepared,
    elevenlabsApiKey: params.elevenlabsApiKey,
    fetchFn: params.fetchFn,
  });

  // Preview-stitch with all currently ready segments + newly synthesized segment outside TX
  let stitched: StitchedCombinedResult | null = null;
  if (!external.blocked && external.storageKey && external.qaStatus !== 'BLOCKED') {
    const previewSegments = prepared.segments.map((s, idx) =>
      idx === prepared.targetIdx
        ? {
            ...s,
            ...prepared.seg,
            assetId: external.assetId,
            storageKey: external.storageKey,
            measuredDurationSec: external.measuredDurationSec,
            status: 'ready' as const,
          }
        : s,
    );
    stitched = await stitchVoiceoverSegmentsExternal({ userId: params.userId, segments: previewSegments }).catch(
      () => null,
    );
  }

  return withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_vo_commit_synth' },
    (tx) => commitVoiceoverSegmentSynthesisTx(tx, { prepared, external, stitched }),
  );
}

export async function rebuildAlignmentAndStitchOutsideTx(params: { userId: string; sessionId: string }) {
  const sess = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_vo_realign_read' },
    (tx) => tx.get<any>(`SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [params.sessionId, params.userId]),
  );
  if (!sess) throw Object.assign(new Error('Voiceover session not found'), { status: 404 });

  const dict =
    typeof sess.pronunciation_dict_json === 'string'
      ? JSON.parse(sess.pronunciation_dict_json || '[]')
      : sess.pronunciation_dict_json ?? [];
  const segments: VoiceoverSegmentState[] =
    typeof sess.segments_json === 'string' ? JSON.parse(sess.segments_json || '[]') : sess.segments_json ?? [];

  for (const s of segments) {
    if (s.storageKey) {
      const staged = await resolveOrStageAssetFileOutsideTx(s.storageKey);
      if (staged) {
        try {
          const qa = await runAudioQaCheck(staged.absPath, applyPronunciationDictionary(s.text, dict), dict);
          s.measuredDurationSec = Number(qa.durationSec.toFixed(3));
          s.qaWarnings = qa.warnings;
          if (!s.wordTimings || s.wordTimings.length === 0 || s.alignmentSource !== 'elevenlabs_timestamps') {
            const ivs = await runFfmpegSpeechVadIntervalsOutsideTx(staged.absPath, qa.durationSec);
            const vad = buildVadWordAlignment(applyPronunciationDictionary(s.text, dict), ivs, qa.durationSec);
            s.wordTimings = vad.words;
            s.alignmentSource = vad.source;
          }
        } finally {
          if (staged.isTemp) {
            try {
              fs.rmSync(path.dirname(staged.absPath), { recursive: true, force: true });
            } catch {}
          }
        }
      }
    }
  }

  const stitched = await stitchVoiceoverSegmentsExternal({ userId: params.userId, segments }).catch(() => null);
  const aligned = buildAlignmentSummaryFromSegments(segments);
  const finalTotal = stitched?.durationSec ?? aligned.totalWithPauses;

  return withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_vo_realign_commit' },
    async (tx) => {
      const ts = now();
      let combinedAssetId = sess.combined_asset_id ?? null;
      if (stitched) {
        await tx.run(
          `INSERT INTO project_assets (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, duration, checksum, storage_key, status, scan_status, created_at)
           VALUES (?, ?, ?, 'voiceover', ?, 'voiceover-combined.mp3', 'audio/mpeg', 'audio/mpeg', ?, ?, ?, ?, 'ready', 'clean', ?)`,
          [
            stitched.assetId,
            sess.project_id,
            params.userId,
            `${stitched.assetId}.mp3`,
            stitched.size,
            stitched.durationSec,
            stitched.checksum,
            stitched.storageKey,
            ts,
          ],
        );
        combinedAssetId = stitched.assetId;
      }
      const nextHash = sha256Canonical({ scriptContentHash: sess.script_content_hash, segments, combinedAssetId });
      await tx.run(
        `UPDATE cm_voiceover_sessions
         SET segments_json = ?, alignment_json = ?, measured_duration_sec = ?, combined_asset_id = ?, content_hash = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [
          JSON.stringify(segments),
          JSON.stringify({
            totalMeasuredDurationSec: finalTotal,
            alignmentSource: aligned.alignmentSource,
            words: aligned.allTimings,
          }),
          finalTotal,
          combinedAssetId,
          nextHash,
          ts,
          sess.id,
          params.userId,
        ],
      );
      return {
        sessionId: sess.id,
        totalDurationSec: finalTotal,
        wordCount: aligned.allTimings.length,
        combinedAssetId,
        contentHash: nextHash,
        alignmentSource: aligned.alignmentSource,
      };
    },
  );
}

/**
 * Legacy-compatible export preserved for existing TX callers; delegates cleanly through safe contained paths.
 */
export async function synthesizeVoiceoverSegmentTx(
  tx: TxClient,
  params: {
    userId: string;
    sessionId: string;
    segmentId: string;
    delivery?: DeliveryEmotion;
    deliveryInstruction?: string;
    pauseAfterSec?: number;
    uploadedAssetId?: string;
    elevenlabsApiKey?: string;
    fetchFn?: typeof fetch;
  },
) {
  const prepared = await prepareVoiceoverSegmentSynthesisTx(tx, params);
  const external = await executeVoiceoverSegmentSynthesisExternal({
    prepared,
    elevenlabsApiKey: params.elevenlabsApiKey,
    fetchFn: params.fetchFn,
  });
  return commitVoiceoverSegmentSynthesisTx(tx, { prepared, external, stitched: null });
}
