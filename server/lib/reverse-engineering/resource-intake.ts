import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { HAS_FFMPEG } from '../media.ts';
import { analyzeLoudness, runFfprobeJson } from '../qa-verifier.ts';
import { resolveContainedStoragePath } from '../media-probe-worker.ts';
import { getStorageProvider } from '../storage/index.ts';
import { sha256Hex } from '../canonical-hash.ts';
import { STORAGE_DIR } from '../../db.ts';

export type UniversalResourceType =
  | 'video'
  | 'image'
  | 'audio'
  | 'script'
  | 'document'
  | 'instruction'
  | 'production_asset'
  | 'style_package'
  | 'other';

export const FocusSelectionSchema = z.object({
  startSec: z.number().min(0).max(7200).optional(),
  endSec: z.number().min(0).max(7200).optional(),
  frames: z.array(z.number().int().min(0)).max(24).optional(),
  regionBox: z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0).max(1),
    h: z.number().min(0).max(1),
  }).optional(),
  passageRange: z.string().max(160).optional(),
  note: z.string().max(300).optional(),
}).strict();

export type FocusSelection = z.infer<typeof FocusSelectionSchema>;

const FORBIDDEN_EXECUTABLE_EXTS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.msi', '.com', '.scr', '.js', '.mjs',
]);

export function assertSafeFilenameExtension(filename: string): void {
  const ext = path.extname(filename || '').toLowerCase();
  if (FORBIDDEN_EXECUTABLE_EXTS.has(ext)) {
    throw Object.assign(
      new Error(`Executable or script package extension "${ext}" is not permitted as a production resource`),
      { status: 400, code: 'RE_FORBIDDEN_FILE_TYPE' },
    );
  }
}

export function classifyResourceType(params: {
  explicitType?: UniversalResourceType;
  assetKind?: string;
  mime?: string;
  filename?: string;
}): UniversalResourceType {
  if (params.explicitType) return params.explicitType;
  const kind = (params.assetKind || '').toLowerCase();
  const mime = (params.mime || '').toLowerCase();
  const ext = path.extname(params.filename || '').toLowerCase();

  if (kind === 'reference_video' || kind === 'broll' || mime.startsWith('video/')) return 'video';
  if (kind === 'reference_image' || mime.startsWith('image/') && ext !== '.svg') return 'image';
  if (kind === 'voiceover' || mime.startsWith('audio/')) return 'audio';
  if (kind === 'script' || ['.txt', '.md', '.fdx', '.srt', '.vtt'].includes(ext)) return 'script';
  if (['.pdf', '.doc', '.docx', '.rtf'].includes(ext)) return 'document';
  if (ext === '.json' && (params.filename || '').toLowerCase().includes('style')) return 'style_package';
  if (['.svg', '.ttf', '.otf', '.woff', '.woff2', '.obj', '.fbx', '.glb', '.gltf'].includes(ext)) return 'production_asset';
  if (mime === 'application/json') return 'style_package';
  return 'other';
}

export interface AuxiliaryResourceInspection {
  sourceId: string;
  resourceType: UniversalResourceType;
  filename: string;
  sha256: string;
  wordCount?: number;
  lineCount?: number;
  sceneMarkers?: string[];
  durationSec?: number;
  hasAudio?: boolean;
  integratedLufs?: number | null;
  truePeakDbtp?: number | null;
  stylePackageKeys?: string[];
  warnings: string[];
}

/**
 * Reads bounded UTF-8 text or runs FFprobe/loudness safely for non-video resources.
 * Never executes uploaded scripts, documents, or packages.
 */
export async function inspectAuxiliaryResource(params: {
  sourceId: string;
  assetId: string;
  resourceType: UniversalResourceType;
  filename: string;
  mime: string;
  storageKey: string;
}): Promise<AuxiliaryResourceInspection> {
  assertSafeFilenameExtension(params.filename);

  const contained = resolveContainedStoragePath(params.storageKey);
  let absPath = contained && fs.existsSync(contained) ? contained : null;
  let tempDir: string | null = null;

  if (!absPath) {
    tempDir = path.join(STORAGE_DIR, 'cache', 're-aux', `${params.sourceId}-${Date.now()}`);
    await fsp.mkdir(tempDir, { recursive: true });
    const safeBase = path.basename(params.filename || 'resource.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
    const target = path.join(tempDir, safeBase);
    try {
      await getStorageProvider('worker').downloadToFile(params.storageKey, target);
      if (fs.existsSync(target)) absPath = target;
    } catch {
      await getStorageProvider('api').downloadToFile(params.storageKey, target).catch(() => {});
      if (fs.existsSync(target)) absPath = target;
    }
  }

  try {
    if (!absPath || !fs.existsSync(absPath)) {
      return {
        sourceId: params.sourceId,
        resourceType: params.resourceType,
        filename: params.filename,
        sha256: '',
        warnings: ['Stored object unavailable for extended inspection'],
      };
    }

    const buf = await fsp.readFile(absPath);
    const sha = sha256Hex(buf);
    const warnings: string[] = [];

    if (params.resourceType === 'audio' && HAS_FFMPEG) {
      const probe = await runFfprobeJson(absPath);
      const aStream = probe.streams?.find((s) => s.codec_type === 'audio');
      const dur = Number(probe.format?.duration ?? aStream?.duration ?? 0);
      const loud = await analyzeLoudness(absPath).catch(() => ({ integratedLufs: null, truePeakDbtp: null }));
      return {
        sourceId: params.sourceId,
        resourceType: params.resourceType,
        filename: params.filename,
        sha256: sha,
        durationSec: Number.isFinite(dur) ? dur : 0,
        hasAudio: Boolean(aStream),
        integratedLufs: loud.integratedLufs ?? null,
        truePeakDbtp: loud.truePeakDbtp ?? null,
        warnings,
      };
    }

    if (params.resourceType === 'script' || params.resourceType === 'document' || params.resourceType === 'instruction') {
      const text = buf.subarray(0, 200_000).toString('utf8');
      if (text.includes('\0')) {
        warnings.push('Binary content found inside text resource; ignored non-text payload');
        return { sourceId: params.sourceId, resourceType: params.resourceType, filename: params.filename, sha256: sha, warnings };
      }
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      const sceneMarkers = lines
        .filter((l) => /^(scene|shot|beat|int\.|ext\.|#)/i.test(l.trim()))
        .slice(0, 20);
      return {
        sourceId: params.sourceId,
        resourceType: params.resourceType,
        filename: params.filename,
        sha256: sha,
        wordCount: words,
        lineCount: lines.length,
        sceneMarkers,
        warnings,
      };
    }

    if (params.resourceType === 'style_package') {
      const raw = buf.subarray(0, 250_000).toString('utf8');
      try {
        const parsed = JSON.parse(raw);
        const keys = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? Object.keys(parsed).slice(0, 25)
          : [];
        return {
          sourceId: params.sourceId,
          resourceType: params.resourceType,
          filename: params.filename,
          sha256: sha,
          stylePackageKeys: keys,
          warnings,
        };
      } catch {
        warnings.push('Style specification file could not be parsed as valid JSON');
      }
    }

    return {
      sourceId: params.sourceId,
      resourceType: params.resourceType,
      filename: params.filename,
      sha256: sha,
      warnings,
    };
  } finally {
    if (tempDir) {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
