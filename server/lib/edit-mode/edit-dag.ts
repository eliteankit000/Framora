import { sha256Canonical } from '../canonical-hash.ts';

export const EDIT_DAG_RENDERER_VERSION = 'ffmpeg_deterministic_e9_v1';

export type EditDagNodeType =
  | 'extract_trim_shot'
  | 'caption_burnin'
  | 'compose_video'
  | 'audio_mix'
  | 'master_encode'
  | 'qa_verification';

export interface EditDagNode {
  id: string;
  type: EditDagNodeType;
  version: string;
  shotId?: string;
  dependencyIds: string[];
  inputFingerprint: string;
  outputChecksum?: string | null;
  config: Record<string, unknown>;
  state: 'pending' | 'cached' | 'completed' | 'failed' | 'invalidated';
  cacheHit?: boolean;
  invalidationReason?: string;
}

export interface DagValidationResult {
  valid: boolean;
  executionOrder: string[];
  error?: string;
  code?: 'DAG_CYCLE_DETECTED' | 'DAG_INVALID_DEPENDENCY';
}

/**
 * Validates that every dependency reference exists and computes a cycle-free
 * topological execution order (Kahn's algorithm).
 */
export function validateDagAcyclic(nodes: EditDagNode[]): DagValidationResult {
  const byId = new Map<string, EditDagNode>();
  for (const n of nodes) {
    byId.set(n.id, n);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    dependents.set(n.id, []);
  }

  for (const n of nodes) {
    for (const depId of n.dependencyIds) {
      if (!byId.has(depId)) {
        return {
          valid: false,
          executionOrder: [],
          error: `DAG node "${n.id}" references missing dependency "${depId}".`,
          code: 'DAG_INVALID_DEPENDENCY',
        };
      }
      if (depId === n.id) {
        return {
          valid: false,
          executionOrder: [],
          error: `DAG cycle detected: node "${n.id}" depends on itself.`,
          code: 'DAG_CYCLE_DETECTED',
        };
      }
      dependents.get(depId)!.push(n.id);
      inDegree.set(n.id, (inDegree.get(n.id) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) queue.push(n.id);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const nextId of dependents.get(cur) || []) {
      const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) queue.push(nextId);
    }
  }

  if (order.length !== nodes.length) {
    return {
      valid: false,
      executionOrder: [],
      error: `DAG cycle detected across dependencies (${order.length}/${nodes.length} nodes ordered).`,
      code: 'DAG_CYCLE_DETECTED',
    };
  }

  return { valid: true, executionOrder: order };
}

/**
 * Compiles the deterministic selective-rendering DAG for an approved edit manifest.
 * - `extract_trim_shot` fingerprints exclude cumulative timeline offsets AND exclude `transition`,
 *   so reordering or changing transitions never invalidates individual trimmed shot encodes.
 * - `compose_video` fingerprint depends only on upstream trim fingerprints + transitions + visual settings,
 *   so changing audio stems / music / ducking reuses the composed video intermediate cleanly.
 */
export function compileEditDependencyGraph(params: {
  operations: Array<Record<string, any>>;
  captionCues: Array<Record<string, any>>;
  audioPlan: Record<string, any>;
  colorGrade: Record<string, any>;
  resolution: string;
  fps: number;
  aspectRatio: string;
  checksumMap: Record<string, string>;
  rendererVersion?: string;
}): { nodes: EditDagNode[]; executionOrder: string[]; graphHash: string } {
  const rVer = params.rendererVersion || EDIT_DAG_RENDERER_VERSION;
  const dagNodes: EditDagNode[] = [];
  const trimNodeIds: string[] = [];
  const trimFingerprints: string[] = [];

  for (const op of params.operations) {
    const nid = `node_trim_${String(op.shotId)}`;
    const shotCaption = params.captionCues.find((c) => c.shotId === op.shotId)?.text || '';
    const {
      timelineStartSec: _ts,
      timelineEndSec: _te,
      transition: _tr,
      ...opVisualIntrinsic
    } = op;

    const brollChecksum = op.brollOverlayAssetId ? params.checksumMap[String(op.brollOverlayAssetId)] || '' : '';
    const fp = sha256Canonical({
      opVisualIntrinsic,
      shotCaption,
      resolution: params.resolution,
      fps: params.fps,
      colorGrade: params.colorGrade,
      srcChecksum: params.checksumMap[String(op.assetId)] || '',
      brollChecksum,
      rendererVersion: rVer,
      ver: '1',
    });

    dagNodes.push({
      id: nid,
      type: 'extract_trim_shot',
      version: '1',
      shotId: String(op.shotId),
      dependencyIds: [],
      inputFingerprint: fp,
      config: { ...opVisualIntrinsic, shotCaption },
      state: 'pending',
    });
    trimNodeIds.push(nid);
    trimFingerprints.push(fp);
  }

  const composeId = 'node_compose_master';
  const captionId = 'node_caption_overlay';
  const audioId = 'node_audio_mix';
  const masterId = 'node_encode_loudnorm';
  const qaId = 'node_qa_verify';

  const transitions = params.operations.map((o) => String(o.transition || 'cut'));
  const composeFp = sha256Canonical({
    trimFingerprints,
    transitions,
    aspectRatio: params.aspectRatio,
    resolution: params.resolution,
    fps: params.fps,
    colorGrade: params.colorGrade,
    rendererVersion: rVer,
    ver: '1',
  });

  const captionFp = sha256Canonical({
    captionCues: params.captionCues,
    resolution: params.resolution,
    rendererVersion: rVer,
    ver: '1',
  });

  const stemChecksums = {
    vo: params.audioPlan?.voiceoverAssetId ? params.checksumMap[String(params.audioPlan.voiceoverAssetId)] || '' : '',
    music: params.audioPlan?.musicAssetId ? params.checksumMap[String(params.audioPlan.musicAssetId)] || '' : '',
  };
  const audioFp = sha256Canonical({
    composeFp,
    audioPlan: params.audioPlan,
    stemChecksums,
    rendererVersion: rVer,
    ver: '1',
  });

  const masterFp = sha256Canonical({
    audioFp,
    captionFp,
    resolution: params.resolution,
    fps: params.fps,
    rendererVersion: rVer,
    ver: '1',
  });

  const qaFp = sha256Canonical({
    masterFp,
    maxPeakDbtp: -1.0,
    ver: '1',
  });

  const captionDeps = params.operations
    .filter((o) => params.captionCues.some((c) => c.shotId === o.shotId && String(c.text || '').trim()))
    .map((o) => `node_trim_${String(o.shotId)}`);

  dagNodes.push(
    {
      id: captionId,
      type: 'caption_burnin',
      version: '1',
      dependencyIds: captionDeps,
      inputFingerprint: captionFp,
      config: { cuesCount: params.captionCues.length, placement: 'lower_third_safe' },
      state: 'pending',
    },
    {
      id: composeId,
      type: 'compose_video',
      version: '1',
      dependencyIds: trimNodeIds,
      inputFingerprint: composeFp,
      config: { resolution: params.resolution, fps: params.fps, transitions, colorGrade: params.colorGrade },
      state: 'pending',
    },
    {
      id: audioId,
      type: 'audio_mix',
      version: '1',
      dependencyIds: [composeId],
      inputFingerprint: audioFp,
      config: { ...params.audioPlan },
      state: 'pending',
    },
    {
      id: masterId,
      type: 'master_encode',
      version: '1',
      dependencyIds: [audioId, captionId],
      inputFingerprint: masterFp,
      config: { codec: 'h264', pixFmt: 'yuv420p', resolution: params.resolution },
      state: 'pending',
    },
    {
      id: qaId,
      type: 'qa_verification',
      version: '1',
      dependencyIds: [masterId],
      inputFingerprint: qaFp,
      config: { strict: true, maxPeakDbtp: -1.0 },
      state: 'pending',
    },
  );

  const validation = validateDagAcyclic(dagNodes);
  if (!validation.valid) {
    throw Object.assign(new Error(validation.error || 'Invalid edit processing DAG'), {
      status: 400,
      code: validation.code || 'DAG_INVALID',
    });
  }

  return {
    nodes: dagNodes,
    executionOrder: validation.executionOrder,
    graphHash: sha256Canonical(dagNodes),
  };
}

export interface CacheValidationInput {
  cacheRow?: {
    output_storage_key?: string | null;
    output_checksum?: string | null;
    output_meta_json?: unknown;
    node_version?: string | null;
  } | null;
  fileExists: boolean;
  fileSizeBytes: number;
  actualFileChecksum?: string | null;
  expectedRendererVersion?: string;
  expectedResolution?: string;
  expectedNodeVersion?: string;
}

/**
 * Validates cached node artifact integrity before reuse (EDITMODE §21.4).
 * Never trusts filenames alone: requires matching SHA-256 checksum, node version,
 * renderer version, non-empty duration metadata, and resolution match when applicable.
 */
export function validateCachedNodeArtifact(input: CacheValidationInput): { valid: boolean; reason: string } {
  const row = input.cacheRow;
  if (!row || !row.output_storage_key) {
    return { valid: false, reason: 'cache_entry_missing' };
  }
  if (!input.fileExists || input.fileSizeBytes <= 0) {
    return { valid: false, reason: 'cached_file_empty_or_missing' };
  }
  if (!row.output_checksum || !input.actualFileChecksum) {
    return { valid: false, reason: 'checksum_missing' };
  }
  if (row.output_checksum !== input.actualFileChecksum) {
    return { valid: false, reason: 'output_checksum_mismatch' };
  }
  if (input.expectedNodeVersion && String(row.node_version || '') !== input.expectedNodeVersion) {
    return { valid: false, reason: 'node_version_mismatch' };
  }

  let meta: Record<string, any> = {};
  if (typeof row.output_meta_json === 'string') {
    try {
      meta = JSON.parse(row.output_meta_json || '{}');
    } catch {
      meta = {};
    }
  } else if (row.output_meta_json && typeof row.output_meta_json === 'object') {
    meta = row.output_meta_json as Record<string, any>;
  }

  const expectedRVer = input.expectedRendererVersion || EDIT_DAG_RENDERER_VERSION;
  if (meta.rendererVersion !== expectedRVer) {
    return { valid: false, reason: 'renderer_version_mismatch' };
  }
  if (typeof meta.durationSec !== 'number' || meta.durationSec <= 0) {
    return { valid: false, reason: 'invalid_duration_metadata' };
  }
  if (input.expectedResolution && meta.resolution && meta.resolution !== input.expectedResolution) {
    return { valid: false, reason: 'resolution_mismatch' };
  }

  return { valid: true, reason: 'checksum_and_version_verified' };
}

/**
 * Computes selective node invalidation between a baseline DAG and a candidate DAG,
 * propagating dirty state strictly downstream along declared dependency edges.
 */
export function computeDagInvalidationDiff(params: {
  previousNodes: EditDagNode[];
  nextNodes: EditDagNode[];
  availableCacheFingerprints?: Set<string>;
}): {
  affectedNodeIds: string[];
  preservedNodeIds: string[];
  reusableFromCacheIds: string[];
  invalidationReasons: Record<string, string>;
  estimatedSavingsPct: number;
} {
  const validation = validateDagAcyclic(params.nextNodes);
  if (!validation.valid) {
    throw Object.assign(new Error(validation.error || 'Cycle in candidate DAG'), {
      status: 400,
      code: validation.code || 'DAG_INVALID',
    });
  }

  const prevById = new Map<string, EditDagNode>();
  for (const n of params.previousNodes) prevById.set(n.id, n);

  const dirtySet = new Set<string>();
  const reasons: Record<string, string> = {};

  for (const nodeId of validation.executionOrder) {
    const node = params.nextNodes.find((n) => n.id === nodeId)!;
    const prev = prevById.get(nodeId);

    const dirtyDep = node.dependencyIds.find((d) => dirtySet.has(d));
    if (dirtyDep) {
      dirtySet.add(nodeId);
      reasons[nodeId] = `upstream_${dirtyDep}_changed`;
      continue;
    }

    const fingerprintMatchedPrev = Boolean(prev && prev.inputFingerprint === node.inputFingerprint);
    const hasWarmCache = params.availableCacheFingerprints
      ? params.availableCacheFingerprints.has(`${node.type}:${node.inputFingerprint}`)
      : false;

    if (fingerprintMatchedPrev || hasWarmCache) {
      continue;
    }

    dirtySet.add(nodeId);
    reasons[nodeId] = prev ? 'input_fingerprint_changed' : 'new_node_without_cache';
  }

  const affectedNodeIds = validation.executionOrder.filter((id) => dirtySet.has(id));
  const preservedNodeIds = validation.executionOrder.filter((id) => !dirtySet.has(id));
  const reusableFromCacheIds = preservedNodeIds.filter((id) => {
    const node = params.nextNodes.find((n) => n.id === id);
    if (!node) return false;
    return !params.availableCacheFingerprints || params.availableCacheFingerprints.has(`${node.type}:${node.inputFingerprint}`);
  });

  const total = Math.max(1, validation.executionOrder.length);
  const estimatedSavingsPct = Math.round((preservedNodeIds.length / total) * 100);

  return {
    affectedNodeIds,
    preservedNodeIds,
    reusableFromCacheIds,
    invalidationReasons: reasons,
    estimatedSavingsPct,
  };
}
