import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { now, STORAGE_DIR, trackUsageTx, uid, withTransaction, logAuditTx } from '../../db.ts';
import type { TxClient } from '../pg-pool.ts';
import { sha256Canonical, sha256Hex } from '../canonical-hash.ts';
import { settleReservationTx } from '../credits.ts';
import { buildAudioBedMixArgs, buildCameraMotionFilter, buildTransitionConcatPlan } from '../edit-mode/editing-engine.ts';
import { validateCachedNodeArtifact } from '../edit-mode/edit-dag.ts';
import { masterVideo, runQualityChecks, type QaReport } from '../engine.ts';
import { ffmpeg, HAS_FFMPEG, PYTHON, PY_DIR, run, sha256File } from '../media.ts';
import { resolveContainedStoragePath } from '../media-probe-worker.ts';
import { runStrictMediaQa, type StructuredQaReport } from '../qa-verifier.ts';
import { scrubSecrets } from '../security/log-scrubber.ts';
import { getStorageProvider } from '../storage/index.ts';
import {
  compileProductionGraphTx,
  computeExecutionLevels,
  type ProductionGraphNode,
  type StoryboardHierarchy,
  type StoryboardScene,
} from './storyboard-graph.ts';

export const CREATE_RENDERER_VERSION = 'framora-create-engine-v2.1';

export interface CreateScenePreviewRecord {
  sceneId: string;
  sceneOrder: number;
  title: string;
  durationSec: number;
  cached: boolean;
  thumbStorageKey: string;
  previewStorageKey: string;
}

export interface ExecuteCreateRenderParams {
  jobId: string;
  ownerId: string;
  videoProjectId: string;
  projectId: string;
  planRevisionId: string;
  planHash: string;
  workspace: string;
  reservationId: string | null;
  voiceoverRow?: Record<string, any> | null;
  renewLease: () => Promise<boolean>;
  updateJobStage: (status: string, progress: number, message?: string, extra?: Record<string, unknown>) => Promise<void>;
  failSafely: (err: unknown) => Promise<void>;
}

function safeJson<T>(v: unknown, fb: T): T {
  if (v === null || v === undefined) return fb;
  if (typeof v === 'string') {
    try { return JSON.parse(v) as T; } catch { return fb; }
  }
  return v as T;
}

function dimensionsForAspect(aspectRatio: string, resolutionHint?: string | null): { width: number; height: number } {
  const m = String(resolutionHint || '').match(/^(\d+)x(\d+)$/);
  if (m) {
    const w = Math.max(240, Math.min(3840, Number(m[1])));
    const h = Math.max(240, Math.min(3840, Number(m[2])));
    if (w % 2 === 0 && h % 2 === 0) return { width: w, height: h };
  }
  if (aspectRatio === '16:9') return { width: 1280, height: 720 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  if (aspectRatio === '4:5') return { width: 1080, height: 1350 };
  return { width: 720, height: 1280 };
}

function ensureNonBlackCanvasHex(hex: string): string {
  const clean = hex.replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#2A2D38';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  if (luma >= 44) return `#${clean}`;
  const scale = luma > 1 ? 48 / luma : 1;
  const nr = Math.min(255, Math.max(44, Math.round(r * scale || 44)));
  const ng = Math.min(255, Math.max(46, Math.round(g * scale || 46)));
  const nb = Math.min(255, Math.max(54, Math.round(b * scale || 54)));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

async function resolveCleanAssetFile(params: {
  assetRow: Record<string, any>;
  workspace: string;
  provider: ReturnType<typeof getStorageProvider>;
  tag: string;
}): Promise<string | null> {
  const rawKey = String(params.assetRow.storage_key || '');
  if (!rawKey || rawKey.includes('\0') || rawKey.includes('..') || path.isAbsolute(rawKey)) {
    return null;
  }
  if (params.assetRow.scan_status !== 'clean' || params.assetRow.status === 'quarantine' || params.assetRow.status === 'rejected') {
    return null;
  }
  const safeBase = path.basename(rawKey).replace(/[^a-zA-Z0-9._-]/g, '_') || `${params.tag}.bin`;
  const dst = path.join(params.workspace, 'inputs', `${params.tag}_${safeBase}`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    await params.provider.downloadToFile(rawKey, dst);
    if (fs.existsSync(dst) && fs.statSync(dst).size > 0) return dst;
  } catch {
    // Fall through to contained local STORAGE_DIR lookup
  }
  const contained = resolveContainedStoragePath(rawKey, STORAGE_DIR);
  if (contained && fs.existsSync(contained)) {
    fs.copyFileSync(contained, dst);
    return dst;
  }
  return null;
}

async function tryReuseCreateCacheNode(params: {
  provider: ReturnType<typeof getStorageProvider>;
  userId: string;
  projectId: string;
  nodeType: string;
  nodeVersion: string;
  inputFingerprint: string;
  outFile: string;
  expectedResolution: string;
}): Promise<{ hit: boolean; checksum: string | null; reason: string }> {
  const cached = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'worker', purpose: 'cm_lookup_dag_cache' },
    (tx) =>
      tx.get<any>(
        `SELECT * FROM cm_production_graph_node_cache
         WHERE user_id = ? AND project_id = ? AND node_type = ? AND node_version = ? AND input_fingerprint = ?`,
        [params.userId, params.projectId, params.nodeType, params.nodeVersion, params.inputFingerprint],
      ),
  );
  if (!cached?.storage_key || !cached?.output_checksum) {
    return { hit: false, checksum: null, reason: 'cache_miss' };
  }
  try {
    fs.mkdirSync(path.dirname(params.outFile), { recursive: true });
    await params.provider.downloadToFile(String(cached.storage_key), params.outFile);
    const exists = fs.existsSync(params.outFile);
    const sizeBytes = exists ? fs.statSync(params.outFile).size : 0;
    const actualChecksum = exists && sizeBytes > 0 ? await sha256File(params.outFile) : null;
    const metaObj = safeJson<Record<string, unknown>>(cached.output_ref_json, {});
    const check = validateCachedNodeArtifact({
      cacheRow: {
        output_storage_key: cached.storage_key,
        output_checksum: cached.output_checksum,
        node_version: cached.node_version,
        output_meta_json: JSON.stringify(metaObj),
      },
      fileExists: exists,
      fileSizeBytes: sizeBytes,
      actualFileChecksum: actualChecksum,
      expectedRendererVersion: CREATE_RENDERER_VERSION,
      expectedResolution: params.expectedResolution,
      expectedNodeVersion: params.nodeVersion,
    });
    if (!check.valid) {
      await withTransaction(
        { tenantId: params.userId, userId: params.userId, roleContext: 'worker', purpose: 'cm_evict_dag_cache' },
        (tx) => tx.run(`DELETE FROM cm_production_graph_node_cache WHERE id = ? AND user_id = ?`, [cached.id, params.userId]),
      ).catch(() => {});
      return { hit: false, checksum: null, reason: check.reason };
    }
    return { hit: true, checksum: actualChecksum, reason: check.reason };
  } catch {
    return { hit: false, checksum: null, reason: 'cache_download_failed' };
  }
}

async function saveCreateCacheNode(params: {
  provider: ReturnType<typeof getStorageProvider>;
  userId: string;
  projectId: string;
  nodeType: string;
  nodeVersion: string;
  inputFingerprint: string;
  storageKey: string;
  filePath: string;
  mime: string;
  meta: Record<string, unknown>;
}): Promise<string> {
  const checksum = await sha256File(params.filePath);
  await params.provider.putObject(params.storageKey, fs.readFileSync(params.filePath), params.mime);
  await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'worker', purpose: 'cm_save_dag_cache' },
    (tx) =>
      tx.run(
        `INSERT INTO cm_production_graph_node_cache
         (id, user_id, project_id, node_type, node_version, input_fingerprint, output_ref_json, output_checksum, storage_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, project_id, node_type, node_version, input_fingerprint)
         DO UPDATE SET output_ref_json = excluded.output_ref_json, output_checksum = excluded.output_checksum, storage_key = excluded.storage_key`,
        [
          uid('cmnc'),
          params.userId,
          params.projectId,
          params.nodeType,
          params.nodeVersion,
          params.inputFingerprint,
          JSON.stringify({ ...params.meta, rendererVersion: CREATE_RENDERER_VERSION }),
          checksum,
          params.storageKey,
          now(),
        ],
      ),
  );
  return checksum;
}

function mapCreateTransitionToXfade(t: string): 'cut' | 'crossfade' | 'slide' | 'wipe' {
  if (t === 'crossfade' || t === 'dissolve') return 'crossfade';
  if (t === 'slide') return 'slide';
  if (t === 'whip_pan') return 'wipe';
  return 'cut';
}

function normalizeCameraMoveForEngine(move: string): string {
  if (move === 'dolly_push') return 'zoom_in';
  if (move === 'handheld') return 'pan_right';
  if (move === 'zoom_in' || move === 'zoom_out' || move === 'pan_left' || move === 'pan_right') return move;
  return 'static';
}

async function renderScenePlatePng(params: {
  scene: StoryboardScene;
  width: number;
  height: number;
  aspectRatio: string;
  palette: [string, string, string];
  styleName: string;
  totalScenes: number;
  outPngPath: string;
  specDir: string;
}) {
  const shotDir = path.join(params.specDir, `plate_${params.scene.id}`);
  fs.mkdirSync(shotDir, { recursive: true });
  const pngFilename = path.basename(params.outPngPath);
  const specFile = path.join(shotDir, 'spec.json');
  const displayText =
    params.scene.shots?.[0]?.visualDescription ||
    params.scene.narrationText ||
    params.scene.title;

  fs.writeFileSync(
    specFile,
    JSON.stringify({
      shots: [
        {
          index: Math.max(0, (params.scene.order || 1) - 1),
          file: pngFilename,
          width: params.width,
          height: params.height,
          palette: params.palette,
          bg: params.palette[0],
          ink: params.palette[1],
          accent: params.palette[2],
          muted: '#9CA3AF',
          styleName: params.styleName,
          text: String(displayText || params.scene.title).slice(0, 220),
          beat: params.scene.title.slice(0, 60),
          aspect: params.aspectRatio,
          duration: params.scene.durationSec,
          totalShots: params.totalScenes,
        },
      ],
    }),
  );

  const scriptPath = path.join(PY_DIR, 'render_shots.py');
  const res = await run(PYTHON, [scriptPath, specFile, shotDir], { timeoutMs: 45_000 });
  const produced = path.join(shotDir, pngFilename);
  if (res.code === 0 && fs.existsSync(produced)) {
    fs.mkdirSync(path.dirname(params.outPngPath), { recursive: true });
    fs.copyFileSync(produced, params.outPngPath);
    return;
  }

  // Pure FFmpeg color card fallback if Python/Pillow fails in minimal environment
  if (!HAS_FFMPEG) throw new Error(`Scene plate render failed and FFmpeg unavailable: ${res.stderr}`);
  const hexColor = params.palette[0].startsWith('#') ? params.palette[0] : '#141417';
  const fRes = await ffmpeg([
    '-y', '-f', 'lavfi', '-i', `color=c=${hexColor}:s=${params.width}x${params.height}:d=1`,
    '-frames:v', '1', params.outPngPath,
  ], { timeoutMs: 20_000 });
  if (fRes.code !== 0 || !fs.existsSync(params.outPngPath)) {
    throw new Error(`Fallback scene plate generation failed: ${fRes.stderr.slice(-400)}`);
  }
}

export async function executeCreateModeRenderPipeline(params: ExecuteCreateRenderParams): Promise<void> {
  if (!HAS_FFMPEG) {
    throw new Error('FFmpeg binary is required for Create Mode deterministic rendering.');
  }
  const provider = getStorageProvider('worker');
  const workDir = params.workspace;
  fs.mkdirSync(workDir, { recursive: true });

  try {
    await params.updateJobStage('validating', 12, 'Validating approved storyboard, production graph, and clean assets', {
      stage: 'validating',
    });

    // Load Create Mode state in a short TX (never hold TX across FFmpeg/Python execution)
    const state = await withTransaction(
      { tenantId: params.ownerId, userId: params.ownerId, roleContext: 'worker', purpose: 'cm_load_render_pipeline' },
      async (tx) => {
        const video = await tx.get<any>(`SELECT * FROM video_projects WHERE id = ? AND user_id = ?`, [
          params.videoProjectId,
          params.ownerId,
        ]);
        const project = await tx.get<any>(`SELECT * FROM projects WHERE id = ? AND user_id = ?`, [
          params.projectId,
          params.ownerId,
        ]);
        const sb = await tx.get<any>(
          `SELECT * FROM cm_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [params.projectId, params.ownerId],
        );
        if (!sb) throw new Error('Storyboard missing for Create Mode render job.');
        const sbRev = await tx.get<any>(
          `SELECT * FROM cm_storyboard_revisions WHERE id = ? AND user_id = ?`,
          [sb.approved_revision_id || sb.current_revision_id, params.ownerId],
        );
        if (!sbRev) throw new Error('Storyboard revision missing for Create Mode render job.');

        let graph = await tx.get<any>(
          `SELECT * FROM cm_production_graphs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [params.projectId, params.ownerId],
        );
        if (!graph) {
          const compiled = await compileProductionGraphTx(tx, {
            userId: params.ownerId,
            projectId: params.projectId,
            storyboardRevisionId: sbRev.id,
            planRevisionId: params.planRevisionId,
            planHash: params.planHash,
          });
          graph = await tx.get<any>(`SELECT * FROM cm_production_graphs WHERE id = ? AND user_id = ?`, [
            compiled.graphId,
            params.ownerId,
          ]);
        }

        const voSession = sb.voiceover_session_id
          ? await tx.get<any>(`SELECT * FROM cm_voiceover_sessions WHERE id = ? AND user_id = ?`, [
              sb.voiceover_session_id,
              params.ownerId,
            ])
          : await tx.get<any>(
              `SELECT * FROM cm_voiceover_sessions WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
              [params.projectId, params.ownerId],
            );

        const voAssetRow = voSession?.combined_asset_id
          ? await tx.get<any>(`SELECT * FROM project_assets WHERE id = ? AND user_id = ?`, [
              voSession.combined_asset_id,
              params.ownerId,
            ])
          : params.voiceoverRow ?? null;

        const visualStyle = sb.visual_style_profile_id
          ? await tx.get<any>(`SELECT * FROM cm_visual_style_profiles WHERE id = ? AND user_id = ?`, [
              sb.visual_style_profile_id,
              params.ownerId,
            ])
          : await tx.get<any>(
              `SELECT * FROM cm_visual_style_profiles WHERE project_id = ? AND user_id = ? ORDER BY is_approved DESC, updated_at DESC LIMIT 1`,
              [params.projectId, params.ownerId],
            );

        const projectAssets = await tx.all<any>(
          `SELECT a.*, m.category AS cm_category
           FROM project_assets a
           LEFT JOIN cm_project_asset_metadata m ON m.asset_id = a.id AND m.user_id = a.user_id
           WHERE a.user_id = ? AND (a.project_id = ? OR a.project_id IS NULL) AND a.scan_status = 'clean'`,
          [params.ownerId, params.projectId],
        );

        const timeline = await tx.get<any>(
          `SELECT * FROM cm_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
          [params.projectId, params.ownerId],
        );
        const timelineRev = timeline?.current_revision_id
          ? await tx.get<any>(`SELECT * FROM cm_timeline_revisions WHERE id = ? AND user_id = ?`, [
              timeline.current_revision_id,
              params.ownerId,
            ])
          : null;

        return {
          video,
          project,
          sb,
          sbRev,
          graph,
          voSession,
          voAssetRow,
          visualStyle,
          projectAssets,
          timelineRev,
        };
      },
    );

    if (!(await params.renewLease())) return;
    await params.updateJobStage('preparing', 22, 'Preparing Create Mode storyboard scenes and verifying assets', {
      stage: 'preparing',
    });

    const hierarchy = safeJson<StoryboardHierarchy>(state.sbRev.hierarchy_json, {
      videoTitle: state.project?.name || 'Create Video',
      aspectRatio: state.project?.aspect_ratio || '9:16',
      totalDurationSec: 12,
      sequences: [],
    });
    const scenes = hierarchy.sequences.flatMap((q) => q.scenes);
    if (scenes.length === 0) throw new Error('Storyboard contains no scenes to render.');

    const aspectRatio = String(hierarchy.aspectRatio || state.video?.aspect_ratio || '9:16');
    const { width: targetW, height: targetH } = dimensionsForAspect(aspectRatio, state.video?.resolution);
    const resolutionStr = `${targetW}x${targetH}`;
    const fps = 24;

    // Resolve palette from approved Visual Style Profile or Framora studio slate/terracotta palette
    const colorRules = safeJson<Record<string, any>>(state.visualStyle?.color_rules_json, {});
    const rawPal = Array.isArray(colorRules.palette) ? colorRules.palette.filter((x) => typeof x === 'string') : [];
    const palette: [string, string, string] = [
      ensureNonBlackCanvasHex(String(rawPal[0] || '#2A2D38')),
      String(rawPal[1] || '#FAF9F6'),
      String(rawPal[2] || '#D97757'),
    ];
    const styleName = String(state.visualStyle?.name || 'Framora Create');

    const timelineTracks = safeJson<Array<any>>(state.timelineRev?.tracks_json, []);
    const timelineClips = safeJson<Array<any>>(state.timelineRev?.clips_json, []);
    const musicTrackMuted = timelineTracks.some((t) => (t.id === 'trk_a_music' || t.subType === 'music') && Boolean(t.muted));
    const voTrackMuted = timelineTracks.some((t) => (t.id === 'trk_a_vo' || t.subType === 'voiceover') && Boolean(t.muted));
    const captionsTrackMuted = timelineTracks.some((t) => (t.id === 'trk_t_sub' || t.category === 'text') && Boolean(t.muted));
    const musicClips = timelineClips.filter((c) => c.trackId === 'trk_a_music' && c.kind === 'audio');
    const allMusicClipsMuted = musicClips.length > 0 && musicClips.every((c) => Boolean(c.properties?.muted));
    const musicTrackVolume = musicClips.length > 0 ? Number(musicClips[0]?.properties?.volume ?? 0.22) : 0.22;

    const dagNodes = safeJson<ProductionGraphNode[]>(state.graph?.nodes_json, []);
    const executionLevels = computeExecutionLevels(dagNodes);
    const persistGraphNodes = async (status: string) => {
      if (!state.graph?.id) return;
      await withTransaction(
        { tenantId: params.ownerId, userId: params.ownerId, roleContext: 'worker', purpose: 'cm_update_dag_progress' },
        (tx) =>
          tx.run(
            `UPDATE cm_production_graphs SET nodes_json = ?, status = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
            [JSON.stringify(dagNodes), status, now(), state.graph.id, params.ownerId],
          ),
      );
    };

    const setDagState = (nodeId: string, nextState: ProductionGraphNode['state'], checksum?: string | null) => {
      const n = dagNodes.find((x) => x.id === nodeId);
      if (!n) return;
      n.state = nextState;
      if (checksum) n.outputRefs = { ...n.outputRefs, checksum };
    };

    setDagState('node_script_prep', 'completed');
    setDagState('node_asset_prep', 'completed');
    await persistGraphNodes('running');

    // Resolve voiceover, music bed, SFX, and per-scene visual assets
    const assetsById = new Map<string, Record<string, any>>(state.projectAssets.map((a) => [a.id, a]));
    let voiceoverPath: string | null = null;
    if (state.voAssetRow && !voTrackMuted) {
      voiceoverPath = await resolveCleanAssetFile({
        assetRow: state.voAssetRow,
        workspace: workDir,
        provider,
        tag: 'vo',
      });
    }
    const musicRow = state.projectAssets.find((a) => a.cm_category === 'music' || a.kind === 'music') ?? null;
    const musicPath = musicRow && !musicTrackMuted && !allMusicClipsMuted && musicTrackVolume > 0.01
      ? await resolveCleanAssetFile({ assetRow: musicRow, workspace: workDir, provider, tag: 'mus' })
      : null;

    if (!(await params.renewLease())) return;
    await params.updateJobStage('rendering', 36, `Rendering ${scenes.length} scene(s) with motion & DAG caching`, {
      stage: 'rendering',
      totalScenes: scenes.length,
    });

    const sceneMp4Files: string[] = [];
    const sceneDurations: number[] = [];
    const sceneTransitions: string[] = [];
    const scenePreviews: CreateScenePreviewRecord[] = [];
    let cacheHits = 0;
    let cacheMisses = 0;

    // Bounded parallelism = 2 across independent scenes
    const CONCURRENCY = 2;
    const sceneOutputsByIndex = new Array<{
      mp4: string;
      dur: number;
      transition: string;
      preview: CreateScenePreviewRecord;
      cached: boolean;
    }>(scenes.length);

    const renderSingleScene = async (scn: StoryboardScene, idx: number) => {
      const compNodeId = `node_comp_${scn.id}`;
      const sceneNodeId = `node_scene_${scn.id}`;
      const camNodeId = `node_cam_${scn.id}`;
      const charNodeId = `node_char_${scn.id}`;
      setDagState(sceneNodeId, 'running');
      setDagState(camNodeId, 'running');
      setDagState(compNodeId, 'running');

      const timelineSceneClip = timelineClips.find((c) => c.sceneId === scn.id && c.trackId === 'trk_v_main' && c.kind === 'video')
        ?? timelineClips.find((c) => c.sceneId === scn.id && c.kind === 'video');
      const timelineDurSec = timelineSceneClip
        ? Math.max(1.5, Math.min(20, (Number(timelineSceneClip.endMs) - Number(timelineSceneClip.startMs)) / 1000))
        : null;
      const dur = timelineDurSec ?? Math.max(1.5, Math.min(20, Number(scn.durationSec || 4)));
      const sceneWarmth = Math.max(-1, Math.min(1, Number(timelineSceneClip?.properties?.warmth ?? 0)));
      const sceneScale = Math.max(0.5, Math.min(2, Number(timelineSceneClip?.properties?.scale ?? 1)));
      const primaryShot = scn.shots?.[0];
      const rawCam = String(primaryShot?.cameraMove || 'static');
      const camMove = normalizeCameraMoveForEngine(rawCam);
      const sceneFp = sha256Canonical({
        rendererVersion: CREATE_RENDERER_VERSION,
        sceneId: scn.id,
        title: scn.title,
        dur,
        camMove,
        palette,
        res: resolutionStr,
        assetIds: scn.assetIds,
        shots: scn.shots?.map((s) => ({ id: s.id, order: s.order, desc: s.visualDescription, move: s.cameraMove })),
        ...(sceneWarmth !== 0 ? { warmth: sceneWarmth } : {}),
        ...(sceneScale !== 1 ? { scale: sceneScale } : {}),
      });

      const sceneMp4 = path.join(workDir, `scene_${String(idx).padStart(3, '0')}.mp4`);
      const thumbPng = path.join(workDir, `scene_${String(idx).padStart(3, '0')}_thumb.png`);
      const previewMp4 = path.join(workDir, `scene_${String(idx).padStart(3, '0')}_preview.mp4`);
      const thumbStorageKey = `renders/${params.ownerId}/${params.jobId}/scenes/${scn.id}.png`;
      const previewStorageKey = `renders/${params.ownerId}/${params.jobId}/scenes/${scn.id}_preview.mp4`;

      const hit = await tryReuseCreateCacheNode({
        provider,
        userId: params.ownerId,
        projectId: params.projectId,
        nodeType: 'composition',
        nodeVersion: '1',
        inputFingerprint: sceneFp,
        outFile: sceneMp4,
        expectedResolution: resolutionStr,
      });

      let usedCache = false;
      if (hit.hit) {
        usedCache = true;
        cacheHits++;
        setDagState(charNodeId, 'cached_reused', hit.checksum);
        setDagState(sceneNodeId, 'cached_reused', hit.checksum);
        setDagState(camNodeId, 'cached_reused', hit.checksum);
        setDagState(compNodeId, 'cached_reused', hit.checksum);
      } else {
        cacheMisses++;
        // Check if scene references a clean video/image asset
        let visualSrcPath: string | null = null;
        let visualKind: 'video' | 'image' | 'plate' = 'plate';
        const shotAssetIds = (scn.shots || []).flatMap((s) =>
          (s.visualElements || []).map((v) => v.assetId).filter((x): x is string => Boolean(x)),
        );
        for (const aid of [...(scn.assetIds || []), ...shotAssetIds]) {
          const row = assetsById.get(aid);
          if (!row) continue;
          const mime = String(row.detected_mime || row.mime || '');
          if (mime.startsWith('video/') || mime.startsWith('image/')) {
            const p = await resolveCleanAssetFile({ assetRow: row, workspace: workDir, provider, tag: `scn${idx}` });
            if (p) {
              visualSrcPath = p;
              visualKind = mime.startsWith('video/') ? 'video' : 'image';
              break;
            }
          }
        }

        if (!visualSrcPath) {
          const platePath = path.join(workDir, `plate_${String(idx).padStart(3, '0')}.png`);
          await renderScenePlatePng({
            scene: scn,
            width: targetW,
            height: targetH,
            aspectRatio,
            palette,
            styleName,
            totalScenes: scenes.length,
            outPngPath: platePath,
            specDir: workDir,
          });
          visualSrcPath = platePath;
          visualKind = 'plate';
        }

        // Apply real camera motion cleanly:
        // - Single-image plates use zoompan (without -loop 1) for zoom_in/zoom_out or -loop 1 + animated crop for pan_left/pan_right.
        // - Video sources use animated crop/scale so live motion is preserved without frame multiplication.
        const effectiveMotion = camMove === 'static' ? 'zoom_in' : camMove;
        const motionExpr = buildCameraMotionFilter({
          cameraMotion: effectiveMotion,
          width: targetW,
          height: targetH,
          fps,
          durationSec: dur,
        });
        const usesZoompan = Boolean(motionExpr && motionExpr.startsWith('zoompan='));

        const warmthFilter = sceneWarmth !== 0
          ? `,eq=saturation=${(1 + sceneWarmth * 0.35).toFixed(2)}:brightness=${(sceneWarmth * 0.03).toFixed(3)}`
          : '';
        let sceneArgs: string[];
        if (visualKind === 'video') {
          const videoVf =
            effectiveMotion === 'pan_left' || effectiveMotion === 'pan_right'
              ? `${motionExpr}${warmthFilter},fps=${fps},format=yuv420p`
              : `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}${warmthFilter},fps=${fps},format=yuv420p`;
          sceneArgs = [
            '-y', '-stream_loop', '-1', '-t', dur.toFixed(3), '-i', visualSrcPath,
            '-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'aevalsrc=0.015*sin(2*PI*220*t):sample_rate=44100:channel_layout=stereo',
            '-vf', videoVf,
            '-map', '0:v:0', '-map', '1:a:0',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k', '-t', dur.toFixed(3), sceneMp4,
          ];
        } else if (usesZoompan) {
          const zoomVf = [
            `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase`,
            `crop=${targetW}:${targetH}`,
            motionExpr!,
            ...(warmthFilter ? [warmthFilter.slice(1)] : []),
            `fps=${fps}`,
            'format=yuv420p',
          ].join(',');
          sceneArgs = [
            '-y', '-i', visualSrcPath,
            '-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'aevalsrc=0.015*sin(2*PI*220*t):sample_rate=44100:channel_layout=stereo',
            '-vf', zoomVf,
            '-map', '0:v:0', '-map', '1:a:0',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k', '-t', dur.toFixed(3), sceneMp4,
          ];
        } else {
          const panVf = [
            ...(motionExpr ? [motionExpr] : [`scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}`]),
            ...(warmthFilter ? [warmthFilter.slice(1)] : []),
            `fps=${fps}`,
            'format=yuv420p',
          ].join(',');
          sceneArgs = [
            '-y', '-loop', '1', '-t', dur.toFixed(3), '-i', visualSrcPath,
            '-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'aevalsrc=0.015*sin(2*PI*220*t):sample_rate=44100:channel_layout=stereo',
            '-vf', panVf,
            '-map', '0:v:0', '-map', '1:a:0',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k', '-t', dur.toFixed(3), sceneMp4,
          ];
        }

        const scnRes = await ffmpeg(sceneArgs, { timeoutMs: 120_000 });
        if (scnRes.code !== 0 || !fs.existsSync(sceneMp4)) {
          throw new Error(`Scene ${scn.order} render failed: ${scnRes.stderr.slice(-500)}`);
        }

        const sceneChk = await saveCreateCacheNode({
          provider,
          userId: params.ownerId,
          projectId: params.projectId,
          nodeType: 'composition',
          nodeVersion: '1',
          inputFingerprint: sceneFp,
          storageKey: `create-nodes/${params.projectId}/comp_${sceneFp.slice(0, 20)}.mp4`,
          filePath: sceneMp4,
          mime: 'video/mp4',
          meta: { resolution: resolutionStr, durationSec: dur, fps, sceneId: scn.id },
        });
        setDagState(charNodeId, 'completed', sceneChk);
        setDagState(sceneNodeId, 'completed', sceneChk);
        setDagState(camNodeId, 'completed', sceneChk);
        setDagState(compNodeId, 'completed', sceneChk);
      }

      // Generate real thumbnail + low-res preview segment for Live Render Monitor
      await ffmpeg(['-y', '-i', sceneMp4, '-vframes', '1', '-vf', 'scale=360:-2', thumbPng], { timeoutMs: 30_000 });
      await ffmpeg(
        [
          '-y', '-i', sceneMp4,
          '-vf', 'scale=360:-2,format=yuv420p',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
          '-c:a', 'aac', '-b:a', '96k',
          previewMp4,
        ],
        { timeoutMs: 45_000 },
      );

      if (fs.existsSync(thumbPng)) {
        await provider.putObject(thumbStorageKey, fs.readFileSync(thumbPng), 'image/png');
      }
      if (fs.existsSync(previewMp4)) {
        await provider.putObject(previewStorageKey, fs.readFileSync(previewMp4), 'video/mp4');
      }

      const previewRec: CreateScenePreviewRecord = {
        sceneId: scn.id,
        sceneOrder: scn.order,
        title: scn.title,
        durationSec: dur,
        cached: usedCache,
        thumbStorageKey,
        previewStorageKey,
      };

      sceneOutputsByIndex[idx] = {
        mp4: sceneMp4,
        dur,
        transition: mapCreateTransitionToXfade(String(scn.transition || 'cut')),
        preview: previewRec,
        cached: usedCache,
      };

      // Emit scene_preview event cleanly for Live Render Monitor
      await withTransaction(
        { tenantId: params.ownerId, userId: params.ownerId, roleContext: 'worker', purpose: 'cm_scene_preview_event' },
        (tx) =>
          tx.run(
            `INSERT INTO render_events (id, job_id, type, message, metadata, created_at)
             VALUES (?, ?, 'scene_preview', ?, ?, ?)`,
            [
              uid('evt'),
              params.jobId,
              `Scene ${scn.order} "${scn.title}" ${usedCache ? 'reused from DAG cache' : 'rendered'} (${dur.toFixed(1)}s)`,
              JSON.stringify({ stage: 'rendering', ...previewRec }),
              now(),
            ],
          ),
      );
    };

    for (let start = 0; start < scenes.length; start += CONCURRENCY) {
      if (!(await params.renewLease())) return;
      const chunk = scenes.slice(start, start + CONCURRENCY);
      await Promise.all(chunk.map((scn, offset) => renderSingleScene(scn, start + offset)));
      const pct = Math.min(68, 36 + Math.round(((start + chunk.length) / scenes.length) * 32));
      await params.updateJobStage('rendering', pct, undefined, { stage: 'rendering', cacheHits, cacheMisses });
      await persistGraphNodes('running');
    }

    for (const out of sceneOutputsByIndex) {
      sceneMp4Files.push(out.mp4);
      sceneDurations.push(out.dur);
      sceneTransitions.push(out.transition);
      scenePreviews.push(out.preview);
    }

    // Compose scenes using real xfade / concat
    if (!(await params.renewLease())) return;
    await params.updateJobStage('rendering', 70, 'Compositing scenes & transitions', { stage: 'composing' });
    const composedMp4 = path.join(workDir, 'composed.mp4');
    const concatListPath = path.join(workDir, 'concat.txt');
    fs.writeFileSync(
      concatListPath,
      sceneMp4Files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'),
    );
    const transPlan = buildTransitionConcatPlan({
      shotFiles: sceneMp4Files,
      shotDurations: sceneDurations,
      transitions: sceneTransitions,
      fps,
      composedFile: composedMp4,
      concatListPath,
    });
    const transRes = await ffmpeg(transPlan.args, { timeoutMs: 180_000 });
    if (transRes.code !== 0 || !fs.existsSync(composedMp4)) {
      throw new Error(`Scene composition failed: ${transRes.stderr.slice(-500)}`);
    }
    const totalExpectedDur = sceneDurations.reduce((a, b) => a + b, 0);

    // Subtitle generation overlay (real Python PNG caption banner overlay synced by scene window)
    let captionReadyMp4 = composedMp4;
    setDagState('node_subtitles', 'running');
    await persistGraphNodes('running');
    const capCues: Array<{ text: string; startSec: number; endSec: number }> = [];
    if (!captionsTrackMuted) {
      const timelineTextClips = timelineClips.filter((c) => c.kind === 'text' && String(c.properties?.text || c.label || '').trim());
      if (timelineTextClips.length > 0) {
        for (const tc of timelineTextClips.slice(0, 14)) {
          const txt = String(tc.properties?.text || tc.label || '').trim();
          const st = Math.max(0, Number(tc.startMs ?? 0) / 1000);
          const en = Math.min(totalExpectedDur - 0.05, Math.max(st + 0.3, Number(tc.endMs ?? 1000) / 1000));
          if (txt && en > st) capCues.push({ text: txt.slice(0, 110), startSec: Number(st.toFixed(2)), endSec: Number(en.toFixed(2)) });
        }
      } else {
        let cursorSec = 0;
        for (let i = 0; i < scenes.length && capCues.length < 10; i++) {
          const dur = sceneDurations[i];
          const text = String(scenes[i].narrationText || scenes[i].title || '').trim();
          if (text) {
            capCues.push({
              text: text.slice(0, 110),
              startSec: Number(cursorSec.toFixed(2)),
              endSec: Number((cursorSec + dur - 0.1).toFixed(2)),
            });
          }
          cursorSec += dur;
        }
      }
    }

    const capScript = path.join(PY_DIR, 'render_caption_overlay.py');
    const renderedCapFiles: Array<{ png: string; startSec: number; endSec: number }> = [];
    if (fs.existsSync(capScript)) {
      for (let i = 0; i < capCues.length; i++) {
        const pngOut = path.join(workDir, `cap_${i}.png`);
        const cr = await run(
          PYTHON,
          [capScript, String(targetW), String(targetH), capCues[i].text, pngOut],
          { timeoutMs: 25_000 },
        );
        if (cr.code === 0 && fs.existsSync(pngOut)) {
          renderedCapFiles.push({ png: pngOut, startSec: capCues[i].startSec, endSec: capCues[i].endSec });
        }
      }
    }

    if (renderedCapFiles.length > 0) {
      const subtitledMp4 = path.join(workDir, 'subtitled.mp4');
      const capArgs: string[] = ['-y', '-i', composedMp4];
      const ovFilters: string[] = [];
      let prevV = '[0:v]';
      for (let i = 0; i < renderedCapFiles.length; i++) {
        capArgs.push('-i', renderedCapFiles[i].png);
        const nextV = i === renderedCapFiles.length - 1 ? '[vsub]' : `[vcap${i}]`;
        ovFilters.push(
          `${prevV}[${i + 1}:v]overlay=0:0:enable='between(t,${renderedCapFiles[i].startSec},${renderedCapFiles[i].endSec})'${nextV}`,
        );
        prevV = nextV;
      }
      capArgs.push(
        '-filter_complex', ovFilters.join(';'),
        '-map', prevV, '-map', '0:a:0',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-c:a', 'copy', subtitledMp4,
      );
      const subRes = await ffmpeg(capArgs, { timeoutMs: 180_000 });
      if (subRes.code === 0 && fs.existsSync(subtitledMp4)) {
        captionReadyMp4 = subtitledMp4;
      }
    }
    setDagState('node_subtitles', 'completed', await sha256File(captionReadyMp4));

    // Audio mixing: real voiceover + ducked music bed, OR warm soft harmonic chord pad (never raw 110Hz hum!)
    if (!(await params.renewLease())) return;
    await params.updateJobStage('mixing', 78, 'Mixing voiceover, ducked music bed, and spatial audio balance', {
      stage: 'mixing',
    });
    setDagState('node_audio_proc', 'running');
    await persistGraphNodes('running');

    const mixedMp4 = path.join(workDir, 'mixed.mp4');
    const bedArgs = buildAudioBedMixArgs({
      videoInFile: captionReadyMp4,
      outFile: mixedMp4,
      musicFile: musicPath,
      voiceoverFile: voiceoverPath,
      durationSec: totalExpectedDur,
      duckingDb: -16,
      targetLufs: -14,
      maxTruePeakDbtp: -1.5,
    });
    if (bedArgs) {
      const mRes = await ffmpeg(bedArgs, { timeoutMs: 180_000 });
      if (mRes.code !== 0 || !fs.existsSync(mixedMp4)) {
        throw new Error(`Create audio mix failed: ${mRes.stderr.slice(-500)}`);
      }
    } else {
      // Gentle multi-harmonic warm ambient pad scaled cleanly for loudnorm mastering
      const padRes = await ffmpeg(
        [
          '-y', '-i', captionReadyMp4,
          '-f', 'lavfi', '-t', totalExpectedDur.toFixed(3),
          '-i', 'aevalsrc=0.045*sin(2*PI*220*t)+0.025*sin(2*PI*277.18*t)+0.025*sin(2*PI*329.63*t):sample_rate=44100:channel_layout=stereo',
          '-filter_complex', '[1:a]lowpass=f=900,volume=0.35[pad]',
          '-map', '0:v:0', '-map', '[pad]',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', mixedMp4,
        ],
        { timeoutMs: 120_000 },
      );
      if (padRes.code !== 0 || !fs.existsSync(mixedMp4)) {
        throw new Error(`Ambient audio mix failed: ${padRes.stderr.slice(-500)}`);
      }
    }
    setDagState('node_audio_proc', 'completed', await sha256File(mixedMp4));

    // Mastering
    if (!(await params.renewLease())) return;
    await params.updateJobStage('mastering', 85, 'Applying EBU R128 loudness mastering (-14 LUFS / -1 dBTP)', {
      stage: 'mastering',
    });
    let finalMp4 = path.join(workDir, 'final.mp4');
    await masterVideo(mixedMp4, finalMp4);
    const encodeChk = await sha256File(finalMp4);
    setDagState('node_encode', 'completed', encodeChk);
    const encodeNode = dagNodes.find((n) => n.id === 'node_encode');
    if (encodeNode) {
      await saveCreateCacheNode({
        provider,
        userId: params.ownerId,
        projectId: params.projectId,
        nodeType: 'encoding',
        nodeVersion: encodeNode.version,
        inputFingerprint: encodeNode.inputFingerprint,
        storageKey: `create-nodes/${params.projectId}/encode_${encodeNode.inputFingerprint.slice(0, 20)}.mp4`,
        filePath: finalMp4,
        mime: 'video/mp4',
        meta: { resolution: resolutionStr, durationSec: totalExpectedDur, fps },
      });
    }

    // Independent strict QA (plus 1 bounded repair pass if needed)
    if (!(await params.renewLease())) return;
    await params.updateJobStage('quality_checking', 92, 'Running independent FFprobe, loudness, black & freeze QA', {
      stage: 'quality_checking',
    });
    setDagState('node_qa', 'running');
    await persistGraphNodes('running');

    const minDurExpect = Math.max(0.5, totalExpectedDur * 0.7);
    let strictQa: StructuredQaReport = await runStrictMediaQa(finalMp4, {
      width: targetW,
      height: targetH,
      minDuration: minDurExpect,
      maxTruePeakDbtp: -1.0,
      requireAudio: true,
    });
    let engineQa: QaReport = await runQualityChecks(finalMp4, {
      width: targetW,
      height: targetH,
      minDuration: minDurExpect,
    });

    if ((!strictQa.pass || !engineQa.pass) && (!strictQa.checks.loudnessValid || !strictQa.checks.truePeakValid || !engineQa.loudness.pass)) {
      const repaired = path.join(workDir, 'final_repaired.mp4');
      const repRes = await ffmpeg([
        '-y', '-i', finalMp4,
        '-c:v', 'copy',
        '-af', 'loudnorm=I=-14:TP=-1.5:LRA=7',
        '-c:a', 'aac', '-b:a', '160k',
        repaired,
      ], { timeoutMs: 120_000 });
      if (repRes.code === 0 && fs.existsSync(repaired)) {
        finalMp4 = repaired;
        strictQa = await runStrictMediaQa(finalMp4, {
          width: targetW,
          height: targetH,
          minDuration: minDurExpect,
          maxTruePeakDbtp: -1.0,
          requireAudio: true,
        });
        engineQa = await runQualityChecks(finalMp4, {
          width: targetW,
          height: targetH,
          minDuration: minDurExpect,
        });
      }
    }

    if (!strictQa.pass || !engineQa.pass) {
      setDagState('node_qa', 'failed');
      await persistGraphNodes('failed');
      const reasons = [...strictQa.failures, ...engineQa.checks.filter((c) => !c.pass).map((c) => `${c.key}: ${c.detail}`)];
      throw new Error(`Create render QA failed: ${reasons.join('; ')}`);
    }
    const finalChecksum = await sha256File(finalMp4);
    setDagState('node_qa', 'completed', finalChecksum);

    // Uploading
    if (!(await params.renewLease())) return;
    await params.updateJobStage('uploading', 96, 'Uploading QA-verified render to private storage', {
      stage: 'uploading',
    });
    setDagState('node_upload', 'running');

    const storageKey = `renders/${params.ownerId}/${params.jobId}/final.mp4`;
    await provider.uploadFromFile(storageKey, finalMp4, 'video/mp4');
    const finalSize = fs.statSync(finalMp4).size;
    setDagState('node_upload', 'completed', finalChecksum);

    // Final atomic Phase 3 DB Commit + Credit Settlement
    await withTransaction(
      { tenantId: params.ownerId, userId: params.ownerId, roleContext: 'worker', purpose: 'cm_render_commit' },
      async (tx) => {
        const current = await tx.get<{ status: string }>(`SELECT status FROM render_jobs WHERE id = ? FOR UPDATE`, [
          params.jobId,
        ]);
        if (!current || current.status === 'cancelled') return;

        const qaPayload = {
          ...engineQa,
          strictQa,
          outputChecksum: finalChecksum,
          rendererVersion: CREATE_RENDERER_VERSION,
          executionLevels,
          cacheHits,
          cacheMisses,
          scenePreviews,
        };

        await tx.run(
          `INSERT INTO render_outputs (id, job_id, storage_key, size, duration, width, height, codec, qa_report, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            uid('out'),
            params.jobId,
            storageKey,
            finalSize,
            engineQa.file.durationSec,
            engineQa.file.width,
            engineQa.file.height,
            engineQa.file.codec,
            JSON.stringify(qaPayload),
          ],
        );

        if (params.reservationId) {
          const resRow = await tx.get<{ status: string }>(
            `SELECT status FROM credit_reservations WHERE id = ? AND user_id = ? FOR UPDATE`,
            [params.reservationId, params.ownerId],
          );
          if (resRow?.status === 'reserved') {
            await settleReservationTx(tx, {
              reservationId: params.reservationId,
              userId: params.ownerId,
              idempotencyKey: `settle:${params.jobId}`,
            });
          }
        }

        if (state.graph?.id) {
          await tx.run(
            `UPDATE cm_production_graphs SET nodes_json = ?, status = 'completed', updated_at = ? WHERE id = ? AND user_id = ?`,
            [JSON.stringify(dagNodes), now(), state.graph.id, params.ownerId],
          );
        }

        await tx.run(
          `UPDATE video_projects SET status = 'completed', updated_at = NOW() WHERE id = ? AND user_id = ?`,
          [params.videoProjectId, params.ownerId],
        );
        await trackUsageTx(tx, params.ownerId, 'render_seconds', engineQa.file.durationSec, 'seconds', 0, {
          jobId: params.jobId,
          resolution: resolutionStr,
          rendererVersion: CREATE_RENDERER_VERSION,
        });
        await tx.run(
          `UPDATE render_jobs
           SET status = 'completed', progress = 100, cache_hits = ?, cache_misses = ?, finished_at = NOW(), updated_at = NOW()
           WHERE id = ?`,
          [cacheHits, cacheMisses, params.jobId],
        );
        await tx.run(
          `INSERT INTO render_events (id, job_id, type, message, metadata, created_at)
           VALUES (?, ?, 'step', ?, ?, NOW())`,
          [
            uid('evt'),
            params.jobId,
            `Create Mode render completed (${(finalSize / (1024 * 1024)).toFixed(2)} MiB, cacheHits=${cacheHits}, cacheMisses=${cacheMisses})`,
            JSON.stringify({ stage: 'completed', storageKey, outputChecksum: finalChecksum, qaPass: true, cacheHits, cacheMisses }),
          ],
        );
        await logAuditTx(tx, params.ownerId, null, 'render.job_completed', 'render_job', params.jobId, {
          storageKey,
          durationSec: engineQa.file.durationSec,
          rendererVersion: CREATE_RENDERER_VERSION,
        });
      },
    );

    // Best-effort temp file cleanup inside workspace
    await fsp.rm(path.join(workDir, 'inputs'), { recursive: true, force: true }).catch(() => {});
  } catch (err) {
    await params.failSafely(err);
  }
}
