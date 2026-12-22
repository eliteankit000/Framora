import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { now, uid, withTransaction, type TxClient } from '../../db.ts';
import { sha256File, ffmpeg, probeMedia, HAS_FFMPEG, PYTHON, PY_DIR, run } from '../media.ts';
import { resolveContainedStoragePath } from '../media-probe-worker.ts';
import { getStorageProvider } from '../storage/index.ts';
import { runFfprobeJson, analyzeLoudness, detectFrozenFrames } from '../qa-verifier.ts';
import { executeBoundedEditAgentTx } from './agents.ts';

export type EditMediaRole =
  | 'raw_footage'
  | 'b_roll'
  | 'voiceover'
  | 'music'
  | 'sound_effect'
  | 'image_graphic'
  | 'logo_watermark'
  | 'font_file'
  | 'reference_video'
  | 'reference_image'
  | 'existing_framora_video'
  | 'flattened_video'
  | 'other';

export interface SilenceInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Safely materializes an authorized project asset to a contained scratch path outside DB transactions.
 */
export async function resolveAssetToLocalPath(asset: { id: string; storage_key: string; original_name?: string }): Promise<{
  absPath: string;
  isTemp: boolean;
}> {
  const contained = resolveContainedStoragePath(asset.storage_key);
  if (contained && fs.existsSync(contained)) {
    return { absPath: contained, isTemp: false };
  }

  const directRel = !path.isAbsolute(asset.storage_key) && !asset.storage_key.includes('..')
    ? path.resolve(process.cwd(), asset.storage_key)
    : null;
  if (directRel && fs.existsSync(directRel)) {
    return { absPath: directRel, isTemp: false };
  }

  const scratchDir = path.resolve(process.cwd(), 'data', 'edit-scratch', 'assets');
  await fsp.mkdir(scratchDir, { recursive: true });
  const safeBase = path.basename(asset.original_name || asset.id).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-48) || 'media.bin';
  const scratchPath = path.join(scratchDir, `${asset.id}-${safeBase}`);
  const provider = getStorageProvider('api');
  await provider.downloadToFile(asset.storage_key, scratchPath);
  return { absPath: scratchPath, isTemp: true };
}

export async function detectSilenceIntervals(filePath: string, noiseDb = '-36dB', minDuration = 0.55): Promise<SilenceInterval[]> {
  if (!HAS_FFMPEG) return [];
  const res = await ffmpeg([
    '-i', filePath,
    '-af', `silencedetect=noise=${noiseDb}:d=${minDuration}`,
    '-f', 'null', '-',
  ], { timeoutMs: 60_000 });

  const intervals: SilenceInterval[] = [];
  let curStart: number | null = null;
  for (const line of res.stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (startMatch) {
      curStart = Math.max(0, Number(startMatch[1]));
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*(\d+(?:\.\d+)?)/);
    if (endMatch) {
      const endSec = Math.max(0, Number(endMatch[1]));
      const durSec = Math.max(0, Number(endMatch[2]));
      const startSec = curStart !== null ? curStart : Math.max(0, endSec - durSec);
      intervals.push({
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        durationSec: Number(durSec.toFixed(3)),
      });
      curStart = null;
    }
  }
  return intervals;
}

export interface BlackInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export function parseBlackDetectFromStderr(stderr: string): BlackInterval[] {
  const intervals: BlackInterval[] = [];
  for (const line of (stderr || '').split(/\r?\n/)) {
    const m = line.match(/black_start:\s*([0-9.]+)\s+black_end:\s*([0-9.]+)\s+black_duration:\s*([0-9.]+)/);
    if (m) {
      const startSec = Number(Number(m[1]).toFixed(3));
      const endSec = Number(Number(m[2]).toFixed(3));
      const durationSec = Number(Number(m[3]).toFixed(3));
      if (Number.isFinite(startSec) && Number.isFinite(endSec) && durationSec > 0) {
        intervals.push({ startSec, endSec, durationSec });
      }
    }
  }
  return intervals;
}

export async function detectBlackFrames(filePath: string, minDuration = 0.25, pixTh = 0.1): Promise<BlackInterval[]> {
  if (!HAS_FFMPEG) return [];
  const res = await ffmpeg([
    '-nostdin',
    '-v', 'info',
    '-i', filePath,
    '-vf', `blackdetect=d=${minDuration}:pix_th=${pixTh}`,
    '-f', 'null', '-',
  ], { timeoutMs: 45_000 });
  return parseBlackDetectFromStderr(res.stderr);
}

interface RealTranscriptionResult {
  status: 'ready' | 'blocked';
  provider: 'openai_whisper' | 'whisper_cli' | 'unavailable';
  language: string;
  fullText: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
  words: Array<{ word: string; startSec: number; endSec: number; isFiller: boolean }>;
  fillers: Array<{ word: string; startSec: number; endSec: number; isFiller: boolean }>;
  blockedReason: string;
}

async function attemptRealSpeechTranscriptionOutsideTx(
  mediaPath: string,
  assetId: string,
): Promise<RealTranscriptionResult> {
  const openAiKey = (process.env.OPENAI_API_KEY || '').trim();
  const whisperCliPath = (process.env.WHISPER_CLI_PATH || '').trim();
  const fillerRegex = /^(um+|uh+|like|basically|actually|so)$/i;

  if (!HAS_FFMPEG) {
    return {
      status: 'blocked',
      provider: 'unavailable',
      language: 'en',
      fullText: '',
      segments: [],
      words: [],
      fillers: [],
      blockedReason: 'FFmpeg is required to extract audio before speech-to-text transcription.',
    };
  }

  if (!openAiKey && (!whisperCliPath || !fs.existsSync(whisperCliPath))) {
    return {
      status: 'blocked',
      provider: 'unavailable',
      language: 'en',
      fullText: '',
      segments: [],
      words: [],
      fillers: [],
      blockedReason:
        'Automatic speech-to-text transcription requires OPENAI_API_KEY, WHISPER_CLI_PATH, or user-supplied .srt/.vtt captions.',
    };
  }

  const audioScratchDir = path.resolve(process.cwd(), 'data', 'edit-scratch', 'audio');
  await fsp.mkdir(audioScratchDir, { recursive: true });
  const wavPath = path.join(audioScratchDir, `${assetId}-${Date.now()}.wav`);

  try {
    const extRes = await ffmpeg(
      ['-y', '-i', mediaPath, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', wavPath],
      { timeoutMs: 60_000 },
    );
    if (extRes.code !== 0 || !fs.existsSync(wavPath) || fs.statSync(wavPath).size < 100) {
      return {
        status: 'blocked',
        provider: openAiKey ? 'openai_whisper' : 'whisper_cli',
        language: 'en',
        fullText: '',
        segments: [],
        words: [],
        fillers: [],
        blockedReason: 'No decodable speech audio track found in media asset.',
      };
    }

    if (openAiKey) {
      const wavBuf = await fsp.readFile(wavPath);
      const form = new FormData();
      form.append('file', new Blob([wavBuf], { type: 'audio/wav' }), `${assetId}.wav`);
      form.append('model', process.env.OPENAI_STT_MODEL || 'whisper-1');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'segment');
      form.append('timestamp_granularities[]', 'word');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45_000);
      try {
        const resp = await fetch('https://api.openai.com/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${openAiKey}` },
          body: form,
          signal: controller.signal,
        });
        if (!resp.ok) {
          return {
            status: 'blocked',
            provider: 'openai_whisper',
            language: 'en',
            fullText: '',
            segments: [],
            words: [],
            fillers: [],
            blockedReason: `Transcription provider returned HTTP ${resp.status}.`,
          };
        }
        const json = (await resp.json()) as Record<string, any>;
        const fullText = String(json.text || '').trim().slice(0, 100000);
        const rawSegments: any[] = Array.isArray(json.segments) ? json.segments : [];
        const rawWords: any[] = Array.isArray(json.words) ? json.words : [];

        const segments = rawSegments
          .map((s) => ({
            startSec: Number(Number(s.start ?? 0).toFixed(3)),
            endSec: Number(Number(s.end ?? s.start ?? 0).toFixed(3)),
            text: String(s.text || '').trim(),
          }))
          .filter((s) => s.text.length > 0);

        const words = rawWords
          .map((w) => {
            const word = String(w.word || '').trim();
            return {
              word,
              startSec: Number(Number(w.start ?? 0).toFixed(3)),
              endSec: Number(Number(w.end ?? w.start ?? 0).toFixed(3)),
              isFiller: fillerRegex.test(word.replace(/[^a-zA-Z]/g, '')),
            };
          })
          .filter((w) => w.word.length > 0);

        const fillers = words.filter((w) => w.isFiller);
        if (!fullText) {
          return {
            status: 'blocked',
            provider: 'openai_whisper',
            language: String(json.language || 'en'),
            fullText: '',
            segments: [],
            words: [],
            fillers: [],
            blockedReason: 'Audio stream contained no intelligible speech words.',
          };
        }

        return {
          status: 'ready',
          provider: 'openai_whisper',
          language: String(json.language || 'en').slice(0, 16),
          fullText,
          segments: segments.length > 0 ? segments : [{ startSec: 0, endSec: 5, text: fullText }],
          words,
          fillers,
          blockedReason: '',
        };
      } catch (err: any) {
        return {
          status: 'blocked',
          provider: 'openai_whisper',
          language: 'en',
          fullText: '',
          segments: [],
          words: [],
          fillers: [],
          blockedReason: `Speech transcription request failed: ${String(err?.message || 'timeout').slice(0, 180)}`,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    // WHISPER_CLI_PATH deterministic invocation (shell-free via run helper)
    const outDir = path.join(audioScratchDir, `wout-${assetId}`);
    await fsp.mkdir(outDir, { recursive: true });
    try {
      const wRes = await run(
        whisperCliPath,
        [wavPath, '--output_format', 'json', '--output_dir', outDir],
        { timeoutMs: 90_000 },
      );
      const outJsonPath = path.join(outDir, `${path.basename(wavPath, '.wav')}.json`);
      if (wRes.code !== 0 || !fs.existsSync(outJsonPath)) {
        return {
          status: 'blocked',
          provider: 'whisper_cli',
          language: 'en',
          fullText: '',
          segments: [],
          words: [],
          fillers: [],
          blockedReason: 'Local whisper CLI exited without generating JSON transcript.',
        };
      }
      const parsed = JSON.parse(await fsp.readFile(outJsonPath, 'utf8')) as Record<string, any>;
      const fullText = String(parsed.text || '').trim().slice(0, 100000);
      const rawSegs: any[] = Array.isArray(parsed.segments) ? parsed.segments : [];
      const segments = rawSegs
        .map((s) => ({
          startSec: Number(Number(s.start ?? 0).toFixed(3)),
          endSec: Number(Number(s.end ?? s.start ?? 0).toFixed(3)),
          text: String(s.text || '').trim(),
        }))
        .filter((s) => s.text.length > 0);
      const words: Array<{ word: string; startSec: number; endSec: number; isFiller: boolean }> = [];
      for (const s of rawSegs) {
        if (Array.isArray(s.words)) {
          for (const w of s.words) {
            const word = String(w.word || '').trim();
            if (!word) continue;
            words.push({
              word,
              startSec: Number(Number(w.start ?? s.start ?? 0).toFixed(3)),
              endSec: Number(Number(w.end ?? s.end ?? 0).toFixed(3)),
              isFiller: fillerRegex.test(word.replace(/[^a-zA-Z]/g, '')),
            });
          }
        }
      }
      if (!fullText) {
        return {
          status: 'blocked',
          provider: 'whisper_cli',
          language: String(parsed.language || 'en'),
          fullText: '',
          segments: [],
          words: [],
          fillers: [],
          blockedReason: 'Audio stream contained no intelligible speech words.',
        };
      }
      return {
        status: 'ready',
        provider: 'whisper_cli',
        language: String(parsed.language || 'en').slice(0, 16),
        fullText,
        segments,
        words,
        fillers: words.filter((w) => w.isFiller),
        blockedReason: '',
      };
    } finally {
      await fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
    }
  } finally {
    await fsp.rm(wavPath, { force: true }).catch(() => {});
  }
}

export async function detectSceneCutTimestamps(filePath: string, threshold = 0.25): Promise<number[]> {
  if (!HAS_FFMPEG) return [];
  const res = await ffmpeg([
    '-i', filePath,
    '-filter:v', `select='gt(scene,${threshold})',showinfo`,
    '-f', 'null', '-',
  ], { timeoutMs: 60_000 });
  const cuts: number[] = [];
  for (const line of res.stderr.split(/\r?\n/)) {
    const m = line.match(/pts_time:\s*(\d+(?:\.\d+)?)/);
    if (m) cuts.push(Number(Number(m[1]).toFixed(3)));
  }
  return cuts;
}

export async function registerEditMediaTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    assetId: string;
    mediaRole?: EditMediaRole;
    sourceOrigin?: 'uploaded' | 'native_framora_project' | 'flattened_import';
    sourceProjectId?: string | null;
    rightsConfirmed?: boolean;
    notes?: string;
  },
) {
  const proj = await tx.get<any>(`SELECT id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [params.projectId, params.userId]);
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  const asset = await tx.get<any>(
    `SELECT * FROM project_assets WHERE id = ? AND user_id = ?`,
    [params.assetId, params.userId],
  );
  if (!asset) throw Object.assign(new Error('Authorized asset not found'), { status: 404 });
  if (asset.scan_status === 'infected') {
    throw Object.assign(new Error('Infected asset rejected from Edit Mode intake'), { status: 422 });
  }

  let effectiveRole: EditMediaRole = params.mediaRole || 'raw_footage';
  let effectiveOrigin: 'uploaded' | 'native_framora_project' | 'flattened_import' = params.sourceOrigin || 'uploaded';
  let isFlattenedWarning = false;

  if (effectiveRole === 'existing_framora_video' && params.sourceProjectId) {
    const srcProj = await tx.get<any>(`SELECT id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [params.sourceProjectId, params.userId]);
    if (!srcProj) throw Object.assign(new Error('Referenced FRAMORA source project not found'), { status: 404 });
    const nativeSb = await tx.get<any>(`SELECT id FROM cm_storyboards WHERE project_id = ? AND user_id = ? LIMIT 1`, [params.sourceProjectId, params.userId]);
    const nativeEmSb = await tx.get<any>(`SELECT id FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? LIMIT 1`, [params.sourceProjectId, params.userId]);
    if (nativeSb || nativeEmSb) {
      effectiveOrigin = 'native_framora_project';
    } else {
      effectiveOrigin = 'flattened_import';
      isFlattenedWarning = true;
    }
  } else if (effectiveRole === 'flattened_video' || effectiveRole === 'existing_framora_video') {
    effectiveOrigin = 'flattened_import';
    isFlattenedWarning = true;
  }

  const assetMeta = (() => {
    try {
      return typeof asset.meta === 'string' ? JSON.parse(asset.meta || '{}') : (asset.meta || {});
    } catch {
      return {};
    }
  })() as Record<string, any>;
  const isCaptionAsset =
    assetMeta?.originalKind === 'captions' ||
    String(asset.detected_mime || asset.mime || '').toLowerCase() === 'text/vtt' ||
    String(asset.detected_mime || asset.mime || '').toLowerCase() === 'application/x-subrip' ||
    /\.(srt|vtt)$/i.test(String(asset.original_name || ''));
  const parsedCaptions =
    isCaptionAsset && typeof assetMeta?.captionText === 'string' && assetMeta.captionText.trim()
      ? parseCaptionFileText(assetMeta.captionText)
      : null;

  const effectiveNotes =
    params.notes && params.notes.trim()
      ? params.notes.trim()
      : isCaptionAsset
        ? `Captions track (${parsedCaptions ? `${parsedCaptions.segments.length} cues` : 'uploaded'})`
        : '';

  const checksum = asset.checksum || '';
  const dup = checksum
    ? await tx.get<{ asset_id: string }>(
        `SELECT asset_id FROM em_project_media WHERE project_id = ? AND user_id = ? AND checksum_sha256 = ? AND asset_id <> ? LIMIT 1`,
        [params.projectId, params.userId, checksum, asset.id],
      )
    : null;

  const existing = await tx.get<any>(
    `SELECT id, inspection_status FROM em_project_media WHERE project_id = ? AND asset_id = ? AND user_id = ?`,
    [params.projectId, asset.id, params.userId],
  );
  const ts = now();
  const id = existing?.id || uid('emmd');
  const initialStatus = parsedCaptions ? 'ready' : (existing?.inspection_status || 'pending');

  if (existing) {
    await tx.run(
      `UPDATE em_project_media
       SET media_role = ?, source_origin = ?, source_project_id = ?, inspection_status = ?, is_flattened_warning = ?, rights_confirmed = ?, checksum_sha256 = ?, duplicate_of_asset_id = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        effectiveRole,
        effectiveOrigin,
        params.sourceProjectId ?? null,
        initialStatus,
        isFlattenedWarning,
        Boolean(params.rightsConfirmed),
        checksum,
        dup?.asset_id ?? null,
        effectiveNotes,
        ts,
        id,
      ],
    );
  } else {
    await tx.run(
      `INSERT INTO em_project_media
       (id, user_id, project_id, asset_id, media_role, source_origin, source_project_id, inspection_status, is_flattened_warning, rights_confirmed, checksum_sha256, duplicate_of_asset_id, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.userId,
        params.projectId,
        asset.id,
        effectiveRole,
        effectiveOrigin,
        params.sourceProjectId ?? null,
        initialStatus,
        isFlattenedWarning,
        Boolean(params.rightsConfirmed),
        checksum,
        dup?.asset_id ?? null,
        effectiveNotes,
        ts,
        ts,
      ],
    );
  }

  if (parsedCaptions && parsedCaptions.fullText) {
    await attachTranscriptTx(tx, {
      userId: params.userId,
      projectId: params.projectId,
      assetId: asset.id,
      language: 'en',
      fullText: parsedCaptions.fullText,
      segments: parsedCaptions.segments,
    });
  }

  const row = await tx.get<any>(`SELECT * FROM em_project_media WHERE id = ?`, [id]);
  return row;
}

export async function analyzeProjectMediaOutsideTx(params: {
  userId: string;
  projectId: string;
  assetIds?: string[];
}) {
  const mediaRows = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_fetch_media_to_analyze' },
    async (tx) => {
      const proj = await tx.get<any>(`SELECT id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [params.projectId, params.userId]);
      if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

      if (params.assetIds && params.assetIds.length > 0) {
        const out: any[] = [];
        for (const aid of params.assetIds) {
          const r = await tx.get<any>(
            `SELECT m.*, a.original_name, a.mime, a.detected_mime, a.storage_key, a.size, a.checksum
             FROM em_project_media m
             JOIN project_assets a ON a.id = m.asset_id
             WHERE m.project_id = ? AND m.user_id = ? AND m.asset_id = ?`,
            [params.projectId, params.userId, aid],
          );
          if (r) out.push(r);
        }
        return out;
      }

      return tx.all<any>(
        `SELECT m.*, a.original_name, a.mime, a.detected_mime, a.storage_key, a.size, a.checksum
         FROM em_project_media m
         JOIN project_assets a ON a.id = m.asset_id
         WHERE m.project_id = ? AND m.user_id = ?
         ORDER BY m.created_at ASC`,
        [params.projectId, params.userId],
      );
    },
  );

  const inspectionResults: Array<Record<string, unknown>> = [];
  const pyCmd = PYTHON;

  for (const row of mediaRows) {
    let local: { absPath: string; isTemp: boolean } | null = null;
    try {
      local = await resolveAssetToLocalPath({
        id: row.asset_id,
        storage_key: row.storage_key,
        original_name: row.original_name,
      });

      const checksum = await sha256File(local.absPath);
      const mime = String(row.detected_mime || row.mime || '');
      const isVideo = mime.startsWith('video/');
      const isAudio = mime.startsWith('audio/');
      const isImage = mime.startsWith('image/');

      let probeData: Record<string, unknown> = { checksum, mime };
      let loudnessData: Record<string, unknown> = {};
      let silenceIntervals: SilenceInterval[] = [];
      let frozenIntervals: Array<Record<string, unknown>> = [];
      let thumbnails: string[] = [];
      const segments: Array<Record<string, unknown>> = [];
      let cameraType = 'unknown';
      let lightingQuality = 'unknown';
      let audioQuality = 'unknown';
      let stabilityScore = 0.75;
      let sharpnessScore = 0.75;
      let subjectSummary = row.original_name || 'Media asset';

      let blackFrames: BlackInterval[] = [];
      let clippingDetected = false;
      let cameraMotion = 'static_locked';

      if (isVideo) {
        const [ffp, pm, loud, silences, freezes, cuts, blacks] = await Promise.all([
          runFfprobeJson(local.absPath).catch(() => ({} as any)),
          probeMedia(local.absPath).catch(() => null),
          analyzeLoudness(local.absPath).catch(() => ({ integratedLufs: null, truePeakDbtp: null, lraLu: null, threshold: null })),
          detectSilenceIntervals(local.absPath).catch(() => []),
          detectFrozenFrames(local.absPath, '-60dB', 1.5).catch(() => []),
          detectSceneCutTimestamps(local.absPath, 0.25).catch(() => []),
          detectBlackFrames(local.absPath, 0.25, 0.1).catch(() => []),
        ]);

        const streams = (ffp as any)?.streams ?? [];
        const vStream = streams.find((s: any) => s.codec_type === 'video');
        const aStream = streams.find((s: any) => s.codec_type === 'audio');
        const duration = Number((ffp as any)?.format?.duration ?? pm?.duration ?? 0);
        const width = Number(vStream?.width ?? pm?.width ?? 0);
        const height = Number(vStream?.height ?? pm?.height ?? 0);
        const rotationTag = Number(vStream?.tags?.rotate ?? 0);

        blackFrames = blacks;
        clippingDetected = loud.truePeakDbtp !== null && loud.truePeakDbtp >= -0.1;

        probeData = {
          duration: Number(duration.toFixed(3)),
          width,
          height,
          fps: pm?.fps ?? 30,
          rotation: Number.isFinite(rotationTag) ? rotationTag : 0,
          videoCodec: vStream?.codec_name ?? pm?.videoCodec ?? null,
          pixelFormat: vStream?.pix_fmt ?? null,
          audioCodec: aStream?.codec_name ?? pm?.audioCodec ?? null,
          hasAudio: Boolean(aStream ?? pm?.hasAudio),
          sampleRate: aStream?.sample_rate ? Number(aStream.sample_rate) : null,
          channels: aStream?.channels ?? null,
          bitrate: pm?.bitrate ?? null,
          blackFrames,
          checksum,
        };
        loudnessData = { ...loud, clippingDetected } as Record<string, unknown>;
        silenceIntervals = silences;
        frozenIntervals = freezes.map((f) => ({ ...f }));

        // Extract sample thumbnails & compute visual metrics
        const workDir = path.resolve(process.cwd(), 'data', 'edit-scratch', 'frames', row.project_id, row.asset_id);
        await fsp.mkdir(workDir, { recursive: true });
        if (HAS_FFMPEG && duration > 0) {
          const sampleTimes = [
            Math.min(0.2, duration * 0.1),
            duration * 0.5,
            Math.max(0.1, duration * 0.85),
          ];
          for (let idx = 0; idx < sampleTimes.length; idx++) {
            const thumbFile = path.join(workDir, `thumb_${idx + 1}.jpg`);
            await ffmpeg([
              '-y', '-ss', String(sampleTimes[idx].toFixed(2)),
              '-i', local.absPath,
              '-frames:v', '1',
              '-vf', 'scale=320:-2',
              thumbFile,
            ], { timeoutMs: 30_000 });
            if (fs.existsSync(thumbFile)) {
              thumbnails.push(path.relative(process.cwd(), thumbFile).replace(/\\/g, '/'));
            }
          }
          const metricsOut = path.join(workDir, 'metrics.json');
          if (thumbnails.length > 0 && fs.existsSync(path.join(PY_DIR, 'analyze_media.py'))) {
            const pyRes = await run(pyCmd, [path.join(PY_DIR, 'analyze_media.py'), 'metrics', workDir, metricsOut], { timeoutMs: 30_000 });
            if (pyRes.code === 0 && fs.existsSync(metricsOut)) {
              const m = JSON.parse(fs.readFileSync(metricsOut, 'utf8'));
              const meanLum = Number(m?.brightness?.mean ?? 0.5);
              const meanDiff = Number(m?.frameDifference?.mean ?? 0.05);
              lightingQuality = meanLum < 0.22 ? 'underexposed' : meanLum > 0.85 ? 'overexposed' : 'balanced';
              sharpnessScore = Number(Math.min(1, Number(m?.edgeDensity?.mean ?? 0.15) * 4).toFixed(3));
              stabilityScore = Number(Math.max(0.25, 1 - Number(m?.frameDifference?.max ?? 0.15)).toFixed(3));
              cameraMotion = meanDiff > 0.18 ? 'handheld_dynamic' : meanDiff > 0.04 ? 'smooth_motion' : 'static_locked';
              probeData.visualMetrics = m;
              probeData.cameraMotion = cameraMotion;
            }
          }
        }

        if (aStream && loud.integratedLufs !== null) {
          audioQuality =
            clippingDetected
              ? 'clipping_hot_peak'
              : loud.integratedLufs < -32
                ? 'quiet_speech'
                : loud.truePeakDbtp !== null && loud.truePeakDbtp > -0.5
                  ? 'hot_peak_needs_normalization'
                  : 'clean_speech';
        } else {
          audioQuality = aStream ? 'unmeasured' : 'no_audio';
        }

        cameraType = width > 0 && height > width
          ? `vertical_${cameraMotion}`
          : row.media_role === 'b_roll'
            ? `broll_${cameraMotion}`
            : `primary_${cameraMotion}`;

        // Build scene segments grounded in cuts (or equal windows if no hard cut)
        const boundaryPts = [0, ...cuts.filter((c) => c > 0.2 && c < duration - 0.2), duration].filter(
          (v, idx, arr) => idx === 0 || v - arr[idx - 1] >= 0.25,
        );
        if (boundaryPts.length < 2 && duration > 0) {
          boundaryPts.splice(0, boundaryPts.length, 0, duration);
        }

        const totalFreezes = freezes.reduce((acc, f) => acc + f.durationSec, 0);
        const totalBlackSec = blackFrames.reduce((acc, b) => acc + b.durationSec, 0);
        for (let i = 0; i < boundaryPts.length - 1; i++) {
          const sSec = Number(boundaryPts[i].toFixed(3));
          const eSec = Number(boundaryPts[i + 1].toFixed(3));
          const dSec = Number(Math.max(0.1, eSec - sSec).toFixed(3));
          const segSilence = silences
            .filter((sl) => sl.startSec < eSec && sl.endSec > sSec)
            .reduce((acc, sl) => acc + Math.min(eSec, sl.endSec) - Math.max(sSec, sl.startSec), 0);
          const segBlack = blackFrames.some((bl) => bl.startSec < eSec && bl.endSec > sSec);
          const speechRatio = Math.max(0, 1 - segSilence / dSec);
          const qualityScore = Number(
            Math.max(
              0.15,
              Math.min(
                1,
                0.5 * speechRatio +
                  0.25 * sharpnessScore +
                  0.2 * stabilityScore -
                  (totalFreezes > 1 ? 0.12 : 0) -
                  (segBlack || totalBlackSec > 0.5 ? 0.2 : 0),
              ),
            ).toFixed(3),
          );
          const cameraFraming =
            width > height
              ? row.media_role === 'b_roll'
                ? 'wide'
                : 'medium'
              : height > width
                ? 'medium_close_up'
                : 'close_up';
          const confidence = Number((0.68 + Math.min(0.27, speechRatio * 0.15 + sharpnessScore * 0.12)).toFixed(2));
          segments.push({
            segmentIndex: i,
            startSec: sSec,
            endSec: eSec,
            durationSec: dSec,
            segmentKind: segBlack ? 'black_frame_issue' : row.media_role === 'b_roll' ? 'broll_candidate' : segSilence / dSec > 0.75 ? 'silence' : 'scene',
            cameraFraming,
            cameraMotion,
            confidence,
            visualSummary: `${row.media_role.replace(/_/g, ' ')} shot ${i + 1} (${cameraFraming}, ${cameraMotion}, ${dSec.toFixed(1)}s) from ${row.original_name}`,
            energyScore: Number((0.4 + speechRatio * 0.5).toFixed(3)),
            qualityScore,
            takeGroup: row.media_role === 'raw_footage' ? 'take_main' : row.media_role,
            isBestTake: i === 0,
            tags: [row.media_role, cameraFraming, cameraMotion, lightingQuality, audioQuality],
            thumbnailPath: thumbnails[Math.min(i, Math.max(0, thumbnails.length - 1))] ?? '',
          });
        }

        // Mark highest-quality segment as best take
        if (segments.length > 0) {
          let bestIdx = 0;
          for (let i = 1; i < segments.length; i++) {
            if (Number(segments[i].qualityScore) > Number(segments[bestIdx].qualityScore)) bestIdx = i;
          }
          segments.forEach((s, idx) => { s.isBestTake = idx === bestIdx; });
        }

        subjectSummary = `${width}x${height} ${row.media_role.replace(/_/g, ' ')} · ${duration.toFixed(2)}s · ${segments.length} segments`;
      } else if (isAudio) {
        const [ffp, pm, loud, silences] = await Promise.all([
          runFfprobeJson(local.absPath).catch(() => ({} as any)),
          probeMedia(local.absPath).catch(() => null),
          analyzeLoudness(local.absPath).catch(() => ({ integratedLufs: null, truePeakDbtp: null, lraLu: null, threshold: null })),
          detectSilenceIntervals(local.absPath).catch(() => []),
        ]);
        const duration = Number((ffp as any)?.format?.duration ?? pm?.duration ?? 0);
        probeData = {
          duration: Number(duration.toFixed(3)),
          audioCodec: pm?.audioCodec ?? 'unknown',
          hasAudio: true,
          checksum,
        };
        loudnessData = loud as Record<string, unknown>;
        silenceIntervals = silences;
        audioQuality = loud.integratedLufs !== null && loud.integratedLufs >= -30 ? 'clean_audio' : 'quiet_audio';
        cameraType = 'audio_only';
        if (duration > 0) {
          segments.push({
            segmentIndex: 0,
            startSec: 0,
            endSec: duration,
            durationSec: duration,
            segmentKind: 'speech',
            cameraFraming: 'none',
            visualSummary: `Audio track ${row.original_name} (${duration.toFixed(1)}s)`,
            energyScore: 0.7,
            qualityScore: 0.85,
            takeGroup: row.media_role,
            isBestTake: true,
            tags: [row.media_role, audioQuality],
            thumbnailPath: '',
          });
        }
        subjectSummary = `Audio track (${row.media_role}) · ${duration.toFixed(2)}s`;
      } else if (isImage) {
        const imgProbe = await runFfprobeJson(local.absPath).catch(() => ({} as any));
        const iStream = ((imgProbe as any)?.streams || []).find((s: any) => typeof s?.width === 'number' && s.width > 0);
        const imgW = iStream?.width ? Number(iStream.width) : null;
        const imgH = iStream?.height ? Number(iStream.height) : null;
        cameraType = 'still_graphic';
        lightingQuality = 'balanced';
        probeData = { mime, checksum, width: imgW, height: imgH, duration: 3 };
        segments.push({
          segmentIndex: 0,
          startSec: 0,
          endSec: 3,
          durationSec: 3,
          segmentKind: 'shot',
          cameraFraming: 'still',
          cameraMotion: 'static_locked',
          confidence: 0.9,
          visualSummary: `Graphic / overlay ${row.original_name}`,
          energyScore: 0.6,
          qualityScore: 0.9,
          takeGroup: row.media_role,
          isBestTake: true,
          tags: [row.media_role, 'graphic'],
          thumbnailPath: '',
        });
        subjectSummary = `Visual asset (${row.media_role}) · ${row.original_name}`;
      }

      const realTranscription: RealTranscriptionResult | null =
        isVideo || isAudio ? await attemptRealSpeechTranscriptionOutsideTx(local.absPath, row.asset_id) : null;

      await withTransaction(
        { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_save_media_analysis' },
        async (tx) => {
          const ts = now();
          await tx.run(
            `UPDATE em_project_media
             SET inspection_status = 'ready',
                 probe_json = ?,
                 loudness_json = ?,
                 frozen_intervals_json = ?,
                 silence_intervals_json = ?,
                 camera_type = ?,
                 lighting_quality = ?,
                 audio_quality = ?,
                 stability_score = ?,
                 sharpness_score = ?,
                 subject_summary = ?,
                 tags_json = ?,
                 thumbnail_paths_json = ?,
                 checksum_sha256 = ?,
                 updated_at = ?
             WHERE id = ? AND user_id = ?`,
            [
              JSON.stringify(probeData),
              JSON.stringify(loudnessData),
              JSON.stringify(frozenIntervals),
              JSON.stringify(silenceIntervals),
              cameraType,
              lightingQuality,
              audioQuality,
              stabilityScore,
              sharpnessScore,
              subjectSummary,
              JSON.stringify([row.media_role, cameraType, lightingQuality, audioQuality]),
              JSON.stringify(thumbnails),
              checksum,
              ts,
              row.id,
              params.userId,
            ],
          );

          await tx.run(`DELETE FROM em_media_segments WHERE media_id = ? AND user_id = ?`, [row.id, params.userId]);
          for (const seg of segments) {
            await tx.run(
              `INSERT INTO em_media_segments
               (id, user_id, project_id, media_id, asset_id, segment_index, start_sec, end_sec, duration_sec, segment_kind, camera_framing, visual_summary, energy_score, quality_score, take_group, is_best_take, tags_json, thumbnail_path, metadata_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                uid('emseg'),
                params.userId,
                params.projectId,
                row.id,
                row.asset_id,
                seg.segmentIndex,
                seg.startSec,
                seg.endSec,
                seg.durationSec,
                seg.segmentKind,
                seg.cameraFraming,
                seg.visualSummary,
                seg.energyScore,
                seg.qualityScore,
                seg.takeGroup,
                Boolean(seg.isBestTake),
                JSON.stringify(seg.tags),
                seg.thumbnailPath,
                JSON.stringify({
                  silenceIntervalsCount: silenceIntervals.length,
                  blackFramesCount: blackFrames.length,
                  confidence: typeof seg.confidence === 'number' ? seg.confidence : 0.78,
                  cameraMotion: seg.cameraMotion || cameraMotion,
                }),
                ts,
              ],
            );
          }

          if (realTranscription) {
            const existingTr = await tx.get<any>(
              `SELECT id, status, provider FROM em_transcripts WHERE project_id = ? AND asset_id = ? AND user_id = ?`,
              [params.projectId, row.asset_id, params.userId],
            );
            // Preserve user-supplied ready caption tracks when real STT didn't produce a fresh transcript
            const keepUserCaptions =
              existingTr && existingTr.status === 'ready' && existingTr.provider === 'uploaded_captions' && realTranscription.status !== 'ready';
            if (!keepUserCaptions) {
              const trId = existingTr?.id || uid('emtr');
              if (existingTr) {
                await tx.run(
                  `UPDATE em_transcripts
                   SET status = ?, provider = ?, language = ?, full_text = ?, segments_json = ?, words_json = ?, pause_markers_json = ?, filler_markers_json = ?, blocked_reason = ?, updated_at = ?
                   WHERE id = ?`,
                  [
                    realTranscription.status,
                    realTranscription.provider,
                    realTranscription.language,
                    realTranscription.fullText,
                    JSON.stringify(realTranscription.segments),
                    JSON.stringify(realTranscription.words),
                    JSON.stringify(silenceIntervals),
                    JSON.stringify(realTranscription.fillers),
                    realTranscription.blockedReason,
                    ts,
                    trId,
                  ],
                );
              } else {
                await tx.run(
                  `INSERT INTO em_transcripts
                   (id, user_id, project_id, media_id, asset_id, status, provider, language, full_text, segments_json, words_json, pause_markers_json, filler_markers_json, blocked_reason, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    trId,
                    params.userId,
                    params.projectId,
                    row.id,
                    row.asset_id,
                    realTranscription.status,
                    realTranscription.provider,
                    realTranscription.language,
                    realTranscription.fullText,
                    JSON.stringify(realTranscription.segments),
                    JSON.stringify(realTranscription.words),
                    JSON.stringify(silenceIntervals),
                    JSON.stringify(realTranscription.fillers),
                    realTranscription.blockedReason,
                    ts,
                    ts,
                  ],
                );
              }
            }
          }

          await executeBoundedEditAgentTx({
            tx,
            userId: params.userId,
            projectId: params.projectId,
            orchestratorRunId: uid('eor'),
            agentName: 'FootageInspectorAgent',
            input: { assetId: row.asset_id, mediaRole: row.media_role },
            executor: async () => ({
              output: {
                probeData,
                segmentsCount: segments.length,
                silenceIntervalsCount: silenceIntervals.length,
                cameraType,
                lightingQuality,
                audioQuality,
              },
              tokensUsed: 90,
            }),
          });
        },
      );

      inspectionResults.push({
        mediaId: row.id,
        assetId: row.asset_id,
        originalName: row.original_name,
        inspectionStatus: 'ready',
        probe: probeData,
        silenceIntervalsCount: silenceIntervals.length,
        segmentsCount: segments.length,
        cameraType,
        lightingQuality,
        audioQuality,
      });
    } catch (err: any) {
      await withTransaction(
        { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'em_mark_media_failed' },
        (tx) =>
          tx.run(`UPDATE em_project_media SET inspection_status = 'failed', notes = ?, updated_at = ? WHERE id = ?`, [
            String(err?.message ?? 'Analysis failed').slice(0, 300),
            now(),
            row.id,
          ]),
      );
      inspectionResults.push({
        mediaId: row.asset_id,
        status: 'failed',
        error: err?.message ?? 'Inspection failed',
      });
    } finally {
      if (local?.isTemp && fs.existsSync(local.absPath)) {
        try { fs.unlinkSync(local.absPath); } catch {}
      }
    }
  }

  return inspectionResults;
}

export async function attachTranscriptTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    assetId: string;
    language?: string;
    fullText: string;
    segments?: Array<{ startSec: number; endSec: number; text: string }>;
  },
) {
  const media = await tx.get<any>(
    `SELECT * FROM em_project_media WHERE project_id = ? AND asset_id = ? AND user_id = ?`,
    [params.projectId, params.assetId, params.userId],
  );
  if (!media) throw Object.assign(new Error('Project media record not found'), { status: 404 });

  const probe = typeof media.probe_json === 'string' ? JSON.parse(media.probe_json || '{}') : (media.probe_json || {});
  const totalDur = Math.max(1, Number(probe.duration ?? 5));
  const rawWords = params.fullText.trim().split(/\s+/).filter(Boolean);
  const fillerRegex = /^(um+|uh+|like|basically|actually|so)$/i;

  const builtSegments =
    params.segments && params.segments.length > 0
      ? params.segments
      : [{ startSec: 0, endSec: totalDur, text: params.fullText.trim() }];

  const wordsJson: Array<{ word: string; startSec: number; endSec: number; isFiller: boolean }> = [];
  if (rawWords.length > 0) {
    const step = totalDur / rawWords.length;
    for (let i = 0; i < rawWords.length; i++) {
      wordsJson.push({
        word: rawWords[i],
        startSec: Number((i * step).toFixed(3)),
        endSec: Number(((i + 1) * step).toFixed(3)),
        isFiller: fillerRegex.test(rawWords[i].replace(/[^a-zA-Z]/g, '')),
      });
    }
  }
  const fillers = wordsJson.filter((w) => w.isFiller);

  const silences = typeof media.silence_intervals_json === 'string'
    ? JSON.parse(media.silence_intervals_json || '[]')
    : (media.silence_intervals_json || []);

  const ts = now();
  const existing = await tx.get<any>(
    `SELECT id FROM em_transcripts WHERE project_id = ? AND asset_id = ? AND user_id = ?`,
    [params.projectId, params.assetId, params.userId],
  );
  const trId = existing?.id || uid('emtr');
  if (existing) {
    await tx.run(
      `UPDATE em_transcripts
       SET status = 'ready', provider = 'uploaded_captions', language = ?, full_text = ?, segments_json = ?, words_json = ?, pause_markers_json = ?, filler_markers_json = ?, blocked_reason = '', updated_at = ?
       WHERE id = ?`,
      [
        params.language || 'en',
        params.fullText.trim(),
        JSON.stringify(builtSegments),
        JSON.stringify(wordsJson),
        JSON.stringify(silences),
        JSON.stringify(fillers),
        ts,
        trId,
      ],
    );
  } else {
    await tx.run(
      `INSERT INTO em_transcripts
       (id, user_id, project_id, media_id, asset_id, status, provider, language, full_text, segments_json, words_json, pause_markers_json, filler_markers_json, blocked_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ready', 'uploaded_captions', ?, ?, ?, ?, ?, ?, '', ?, ?)`,
      [
        trId,
        params.userId,
        params.projectId,
        media.id,
        params.assetId,
        params.language || 'en',
        params.fullText.trim(),
        JSON.stringify(builtSegments),
        JSON.stringify(wordsJson),
        JSON.stringify(silences),
        JSON.stringify(fillers),
        ts,
        ts,
      ],
    );
  }

  return tx.get<any>(`SELECT * FROM em_transcripts WHERE id = ?`, [trId]);
}

export async function searchProjectMediaTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    query: string;
    roleFilter?: string | null;
    framingFilter?: string | null;
    minQuality?: number | null;
    bestOnly?: boolean;
  },
) {
  const tokens = (params.query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const hasFilters = Boolean(params.roleFilter || params.framingFilter || params.bestOnly || typeof params.minQuality === 'number');
  if (tokens.length === 0 && !hasFilters) return [];

  const segments = await tx.all<any>(
    `SELECT s.*, a.original_name, m.media_role, m.camera_type, m.lighting_quality, m.audio_quality, m.thumbnail_paths_json
     FROM em_media_segments s
     JOIN project_assets a ON a.id = s.asset_id
     JOIN em_project_media m ON m.id = s.media_id
     WHERE s.project_id = ? AND s.user_id = ?
     ORDER BY s.quality_score DESC`,
    [params.projectId, params.userId],
  );
  const transcripts = await tx.all<any>(
    `SELECT t.*, a.original_name, m.media_role, m.thumbnail_paths_json
     FROM em_transcripts t
     JOIN project_assets a ON a.id = t.asset_id
     JOIN em_project_media m ON m.id = t.media_id
     WHERE t.project_id = ? AND t.user_id = ? AND t.status = 'ready'`,
    [params.projectId, params.userId],
  );

  const matches: Array<{
    mediaId: string;
    assetId: string;
    segmentId: string | null;
    originalName: string;
    mediaRole: string;
    startSec: number;
    endSec: number;
    matchReason: string;
    score: number;
    matchSource: 'visual_segment' | 'transcript' | 'combined';
    isBestTake: boolean;
    cameraFraming: string | null;
    qualityScore: number | null;
    thumbnailUrl: string | null;
  }> = [];

  for (const seg of segments) {
    if (params.roleFilter && seg.media_role !== params.roleFilter) continue;
    if (params.framingFilter && seg.camera_framing !== params.framingFilter) continue;
    if (params.bestOnly && !seg.is_best_take) continue;
    const qScore = Number(seg.quality_score ?? 0);
    if (typeof params.minQuality === 'number' && qScore < params.minQuality) continue;

    let thumbPaths: string[] = [];
    try {
      thumbPaths = typeof seg.thumbnail_paths_json === 'string' ? JSON.parse(seg.thumbnail_paths_json || '[]') : (seg.thumbnail_paths_json || []);
    } catch {}
    const thumbIdx = thumbPaths.findIndex((p) => p === seg.thumbnail_path);
    const thumbnailUrl =
      thumbIdx >= 0
        ? `/api/edit/projects/${encodeURIComponent(params.projectId)}/media/${encodeURIComponent(String(seg.media_id))}/thumbnail/${thumbIdx}`
        : null;

    if (tokens.length === 0) {
      matches.push({
        mediaId: seg.media_id,
        assetId: seg.asset_id,
        segmentId: seg.id,
        originalName: seg.original_name,
        mediaRole: seg.media_role,
        startSec: Number(seg.start_sec),
        endSec: Number(seg.end_sec),
        matchReason: `Filtered match (${seg.camera_framing}${seg.is_best_take ? ' · best take' : ''}) · ${seg.visual_summary}`,
        score: Number((qScore + (seg.is_best_take ? 0.25 : 0)).toFixed(3)),
        matchSource: 'visual_segment',
        isBestTake: Boolean(seg.is_best_take),
        cameraFraming: seg.camera_framing || null,
        qualityScore: qScore,
        thumbnailUrl,
      });
      continue;
    }

    const hay = `${seg.visual_summary} ${seg.camera_framing} ${seg.media_role} ${seg.lighting_quality} ${seg.audio_quality} ${seg.tags_json}`.toLowerCase();
    const hits = tokens.filter((t) => hay.includes(t));
    if (hits.length > 0 || (tokens.includes('best') && seg.is_best_take) || (tokens.includes('broll') && seg.media_role === 'b_roll')) {
      matches.push({
        mediaId: seg.media_id,
        assetId: seg.asset_id,
        segmentId: seg.id,
        originalName: seg.original_name,
        mediaRole: seg.media_role,
        startSec: Number(seg.start_sec),
        endSec: Number(seg.end_sec),
        matchReason: `Segment match (${hits.join(', ') || seg.media_role}) · ${seg.visual_summary}`,
        score: Number((hits.length / tokens.length + (seg.is_best_take ? 0.2 : 0) + qScore * 0.15).toFixed(3)),
        matchSource: 'visual_segment',
        isBestTake: Boolean(seg.is_best_take),
        cameraFraming: seg.camera_framing || null,
        qualityScore: qScore,
        thumbnailUrl,
      });
    }
  }

  if (tokens.length > 0) {
    for (const tr of transcripts) {
      if (params.roleFilter && tr.media_role !== params.roleFilter) continue;
      const segs = typeof tr.segments_json === 'string' ? JSON.parse(tr.segments_json || '[]') : (tr.segments_json || []);
      let thumbPaths: string[] = [];
      try {
        thumbPaths = typeof tr.thumbnail_paths_json === 'string' ? JSON.parse(tr.thumbnail_paths_json || '[]') : (tr.thumbnail_paths_json || []);
      } catch {}
      const thumbnailUrl =
        thumbPaths.length > 0
          ? `/api/edit/projects/${encodeURIComponent(params.projectId)}/media/${encodeURIComponent(String(tr.media_id))}/thumbnail/0`
          : null;

      for (const s of segs) {
        const txt = String(s.text || '').toLowerCase();
        const hits = tokens.filter((t) => txt.includes(t));
        if (hits.length > 0) {
          matches.push({
            mediaId: tr.media_id,
            assetId: tr.asset_id,
            segmentId: null,
            originalName: tr.original_name,
            mediaRole: tr.media_role,
            startSec: Number(s.startSec ?? 0),
            endSec: Number(s.endSec ?? 0),
            matchReason: `Transcript speech match (${hits.join(', ')}): "${String(s.text).slice(0, 80)}"`,
            score: Number((0.4 + hits.length / tokens.length).toFixed(3)),
            matchSource: 'transcript',
            isBestTake: false,
            cameraFraming: null,
            qualityScore: null,
            thumbnailUrl,
          });
        }
      }
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, 24);
}

export async function updateMediaSegmentTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    segmentId: string;
    segmentKind?: string;
    cameraFraming?: string;
    visualSummary?: string;
    isBestTake?: boolean;
    tags?: string[];
  },
) {
  const seg = await tx.get<any>(
    `SELECT * FROM em_media_segments WHERE id = ? AND project_id = ? AND user_id = ?`,
    [params.segmentId, params.projectId, params.userId],
  );
  if (!seg) throw Object.assign(new Error('Media segment not found'), { status: 404 });

  let meta: Record<string, any> = {};
  try {
    meta = typeof seg.metadata_json === 'string' ? JSON.parse(seg.metadata_json || '{}') : (seg.metadata_json || {});
  } catch {}
  meta.userCorrected = true;
  meta.confidence = 1;
  meta.correctedAt = now();

  const nextBest = params.isBestTake !== undefined ? Boolean(params.isBestTake) : Boolean(seg.is_best_take);
  if (params.isBestTake === true) {
    await tx.run(
      `UPDATE em_media_segments SET is_best_take = FALSE WHERE media_id = ? AND user_id = ? AND id <> ?`,
      [seg.media_id, params.userId, seg.id],
    );
  }

  await tx.run(
    `UPDATE em_media_segments
     SET segment_kind = ?,
         camera_framing = ?,
         visual_summary = ?,
         is_best_take = ?,
         tags_json = ?,
         metadata_json = ?
     WHERE id = ? AND user_id = ?`,
    [
      params.segmentKind ?? seg.segment_kind,
      params.cameraFraming ?? seg.camera_framing,
      params.visualSummary ?? seg.visual_summary,
      nextBest,
      params.tags ? JSON.stringify(params.tags) : seg.tags_json,
      JSON.stringify(meta),
      seg.id,
      params.userId,
    ],
  );

  return tx.get<any>(`SELECT * FROM em_media_segments WHERE id = ?`, [seg.id]);
}

export async function resolveAuthorizedThumbnailPathTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    mediaIdOrAssetId: string;
    thumbIndex: number;
    rootDir?: string;
  },
): Promise<{ absPath: string; mediaId: string; assetId: string }> {
  const media = await tx.get<any>(
    `SELECT id, asset_id, project_id, thumbnail_paths_json
     FROM em_project_media
     WHERE project_id = ? AND user_id = ? AND (id = ? OR asset_id = ?)
     LIMIT 1`,
    [params.projectId, params.userId, params.mediaIdOrAssetId, params.mediaIdOrAssetId],
  );
  if (!media) throw Object.assign(new Error('Project media not found'), { status: 404 });

  let thumbPaths: string[] = [];
  try {
    thumbPaths = typeof media.thumbnail_paths_json === 'string'
      ? JSON.parse(media.thumbnail_paths_json || '[]')
      : (media.thumbnail_paths_json || []);
  } catch {}

  const idx = Math.trunc(params.thumbIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= thumbPaths.length) {
    throw Object.assign(new Error('Thumbnail not found'), { status: 404 });
  }

  const rawRel = String(thumbPaths[idx] || '');
  if (!rawRel || rawRel.includes('\0') || path.isAbsolute(rawRel) || /^[A-Za-z]:/.test(rawRel)) {
    throw Object.assign(new Error('Invalid thumbnail path'), { status: 403 });
  }

  const baseRoot = path.resolve(params.rootDir || process.cwd());
  const expectedDir = path.resolve(baseRoot, 'data', 'edit-scratch', 'frames', media.project_id, media.asset_id);
  const candidate = path.resolve(baseRoot, rawRel);
  const rel = path.relative(expectedDir, candidate);

  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw Object.assign(new Error('Thumbnail path escapes containment'), { status: 403 });
  }
  if (!fs.existsSync(candidate) || fs.lstatSync(candidate).isSymbolicLink()) {
    throw Object.assign(new Error('Thumbnail file missing or disallowed'), { status: 404 });
  }

  return { absPath: candidate, mediaId: media.id, assetId: media.asset_id };
}

function parseTimestampToSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return Number((parts[0] * 3600 + parts[1] * 60 + parts[2]).toFixed(3));
  if (parts.length === 2) return Number((parts[0] * 60 + parts[1]).toFixed(3));
  return Number((parts[0] || 0).toFixed(3));
}

export function parseCaptionFileText(rawText: string): {
  fullText: string;
  segments: Array<{ startSec: number; endSec: number; text: string }>;
} {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const segments: Array<{ startSec: number; endSec: number; text: string }> = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (/^WEBVTT/i.test(lines[0]) || /^NOTE\b/i.test(lines[0])) continue;

    let timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [rawStart, rawEndPart] = lines[timeIdx].split('-->');
    const rawEnd = (rawEndPart || '').trim().split(/\s+/)[0] || '';
    const startSec = parseTimestampToSec(rawStart);
    const endSec = Math.max(startSec + 0.1, parseTimestampToSec(rawEnd));
    const cueText = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (!cueText) continue;
    segments.push({ startSec, endSec, text: cueText });
  }

  if (segments.length === 0) {
    const fallbackText = normalized
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^WEBVTT/i.test(l) && !/^\d+$/.test(l))
      .join(' ')
      .trim();
    return {
      fullText: fallbackText.slice(0, 100000),
      segments: fallbackText ? [{ startSec: 0, endSec: 5, text: fallbackText.slice(0, 2000) }] : [],
    };
  }

  return {
    fullText: segments.map((s) => s.text).join(' ').slice(0, 100000),
    segments: segments.slice(0, 2000),
  };
}

export async function getEditProjectMediaRowsTx(tx: TxClient, userId: string, projectId: string) {
  return tx.all<any>(
    `SELECT m.*, a.original_name, a.mime, a.detected_mime, a.size, a.duration, a.width, a.height, a.storage_key
     FROM em_project_media m
     JOIN project_assets a ON a.id = m.asset_id
     WHERE m.project_id = ? AND m.user_id = ?
     ORDER BY m.created_at DESC`,
    [projectId, userId],
  );
}

export async function listEditProjectsForPickerTx(tx: TxClient, userId: string) {
  const projects = await tx.all<any>(
    `SELECT id, COALESCE(NULLIF(TRIM(title), ''), name) AS title, aspect_ratio, target_duration_sec, updated_at
     FROM projects
     WHERE user_id = ? AND deleted_at IS NULL AND is_archived = FALSE
     ORDER BY updated_at DESC
     LIMIT 24`,
    [userId],
  );

  const out: Array<{
    id: string;
    title: string;
    aspectRatio: string;
    targetDurationSec: number;
    mediaCount: number;
    analyzedMediaCount: number;
    currentStage: string;
    updatedAt?: string;
  }> = [];

  for (const p of projects) {
    const stats = await tx.get<{ total: number; ready: number }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN inspection_status = 'ready' THEN 1 ELSE 0 END) AS ready
       FROM em_project_media WHERE project_id = ? AND user_id = ?`,
      [p.id, userId],
    );
    const hasSb = await tx.get<any>(
      `SELECT id, status FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
      [p.id, userId],
    );
    const hasJob = await tx.get<any>(
      `SELECT status FROM em_edit_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
      [p.id, userId],
    );
    const stage = hasJob
      ? String(hasJob.status)
      : hasSb
        ? (hasSb.status === 'approved' ? 'plan_approved' : 'storyboard_draft')
        : Number(stats?.ready ?? 0) > 0
          ? 'footage_ready'
          : 'media_intake';

    out.push({
      id: String(p.id),
      title: String(p.title || 'Untitled Project'),
      aspectRatio: String(p.aspect_ratio || '9:16'),
      targetDurationSec: Number(p.target_duration_sec || 30),
      mediaCount: Number(stats?.total ?? 0),
      analyzedMediaCount: Number(stats?.ready ?? 0),
      currentStage: stage,
      updatedAt: p.updated_at ? String(p.updated_at) : undefined,
    });
  }

  return out;
}

export async function updateEditMediaIntakeTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    mediaIdOrAssetId: string;
    mediaRole?: EditMediaRole;
    rightsConfirmed?: boolean;
    notes?: string;
  },
) {
  const proj = await tx.get<any>(
    `SELECT id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [params.projectId, params.userId],
  );
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  const existing = await tx.get<any>(
    `SELECT * FROM em_project_media WHERE project_id = ? AND user_id = ? AND (id = ? OR asset_id = ?) LIMIT 1`,
    [params.projectId, params.userId, params.mediaIdOrAssetId, params.mediaIdOrAssetId],
  );
  if (!existing) throw Object.assign(new Error('Project media record not found'), { status: 404 });

  const nextRole: EditMediaRole = params.mediaRole || existing.media_role;
  let nextOrigin = existing.source_origin;
  let nextFlattenedWarning = Boolean(existing.is_flattened_warning);

  if (params.mediaRole !== undefined) {
    if (nextRole === 'flattened_video' || (nextRole === 'existing_framora_video' && existing.source_origin !== 'native_framora_project')) {
      nextOrigin = 'flattened_import';
      nextFlattenedWarning = true;
    } else if (existing.source_origin !== 'native_framora_project') {
      nextOrigin = 'uploaded';
      nextFlattenedWarning = false;
    }
  }

  const nextRights = params.rightsConfirmed !== undefined ? Boolean(params.rightsConfirmed) : Boolean(existing.rights_confirmed);
  const nextNotes = params.notes !== undefined ? params.notes : (existing.notes ?? '');

  await tx.run(
    `UPDATE em_project_media
     SET media_role = ?, source_origin = ?, is_flattened_warning = ?, rights_confirmed = ?, notes = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
    [nextRole, nextOrigin, nextFlattenedWarning, nextRights, nextNotes, now(), existing.id, params.userId],
  );

  return tx.get<any>(
    `SELECT m.*, a.original_name, a.mime, a.detected_mime, a.size, a.duration, a.width, a.height, a.storage_key
     FROM em_project_media m
     JOIN project_assets a ON a.id = m.asset_id
     WHERE m.id = ? AND m.user_id = ?`,
    [existing.id, params.userId],
  );
}

export async function removeEditMediaIntakeTx(
  tx: TxClient,
  params: { userId: string; projectId: string; mediaIdOrAssetId: string },
) {
  const proj = await tx.get<any>(
    `SELECT id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [params.projectId, params.userId],
  );
  if (!proj) throw Object.assign(new Error('Project not found'), { status: 404 });

  const existing = await tx.get<any>(
    `SELECT id, asset_id FROM em_project_media WHERE project_id = ? AND user_id = ? AND (id = ? OR asset_id = ?) LIMIT 1`,
    [params.projectId, params.userId, params.mediaIdOrAssetId, params.mediaIdOrAssetId],
  );
  if (!existing) throw Object.assign(new Error('Project media record not found'), { status: 404 });

  await tx.run(`DELETE FROM em_media_segments WHERE media_id = ? AND user_id = ?`, [existing.id, params.userId]);
  await tx.run(`DELETE FROM em_transcripts WHERE media_id = ? AND user_id = ?`, [existing.id, params.userId]);
  await tx.run(`DELETE FROM em_project_media WHERE id = ? AND user_id = ?`, [existing.id, params.userId]);
  return { deletedId: existing.id, assetId: existing.asset_id };
}
