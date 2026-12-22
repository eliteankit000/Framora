import type {
  EditExecutionPayload,
  EditPlanPayload,
  EditQaPreviewPayload,
  EditStoryboardPayload,
  EditStyleRecipePayload,
  EditTimelineProposalsPayload,
  EditIntelligencePayload,
  EditExportsPayload,
  FootageAnalysisPayload,
  GenerativeArtifactEnvelope,
  MediaIntakePayload,
  MediaSearchPayload,
  ProjectPickerPayload,
} from './schema';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import type { Session } from '../types';

const VALID_ROLES = new Set<MediaIntakePayload['items'][number]['mediaRole']>([
  'raw_footage',
  'b_roll',
  'voiceover',
  'music',
  'sound_effect',
  'image_graphic',
  'logo_watermark',
  'font_file',
  'reference_video',
  'reference_image',
  'existing_framora_video',
  'flattened_video',
  'other',
]);

function normalizeRatio(raw?: string | null): '9:16' | '16:9' | '1:1' | '4:5' {
  return raw === '16:9' || raw === '1:1' || raw === '4:5' ? raw : '9:16';
}

function parseJsonSafe<T>(val: unknown, fb: T): T {
  if (val === null || val === undefined) return fb;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fb;
    }
  }
  return val as T;
}

export function buildMediaIntakeArtifactFromEditController(params: {
  projectId: string;
  projectTitle: string;
  aspectRatio?: string | null;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'media_intake', MediaIntakePayload> {
  const rows = Array.isArray(params.editController.mediaData?.media)
    ? params.editController.mediaData.media
    : [];

  const items: MediaIntakePayload['items'] = rows.slice(0, 40).map((m: any) => {
    const probe = parseJsonSafe<Record<string, any>>(m.probe_json, {});
    const roleRaw = String(m.media_role || 'raw_footage');
    const mediaRole = VALID_ROLES.has(roleRaw as any)
      ? (roleRaw as MediaIntakePayload['items'][number]['mediaRole'])
      : 'other';
    const originRaw = String(m.source_origin || 'uploaded');
    const sourceOrigin =
      originRaw === 'native_framora_project' || originRaw === 'flattened_import'
        ? originRaw
        : 'uploaded';
    const stRaw = String(m.inspection_status || 'pending');
    const inspectionStatus =
      stRaw === 'inspecting' || stRaw === 'ready' || stRaw === 'failed' ? stRaw : 'pending';

    return {
      mediaId: String(m.id),
      assetId: String(m.asset_id),
      originalName: String(m.original_name || m.asset_id).slice(0, 200),
      mediaRole,
      sourceOrigin,
      isFlattenedWarning: Boolean(m.is_flattened_warning),
      rightsConfirmed: Boolean(m.rights_confirmed),
      inspectionStatus,
      mime: m.detected_mime || m.mime ? String(m.detected_mime || m.mime).slice(0, 120) : null,
      sizeBytes: typeof m.size === 'number' && m.size >= 0 ? Math.round(m.size) : null,
      durationSec:
        typeof probe.duration === 'number' && Number.isFinite(probe.duration)
          ? Number(probe.duration)
          : typeof m.duration === 'number' && Number.isFinite(m.duration)
            ? Number(m.duration)
            : null,
      width:
        typeof probe.width === 'number'
          ? Math.max(0, Math.round(probe.width))
          : typeof m.width === 'number'
            ? Math.max(0, Math.round(m.width))
            : null,
      height:
        typeof probe.height === 'number'
          ? Math.max(0, Math.round(probe.height))
          : typeof m.height === 'number'
            ? Math.max(0, Math.round(m.height))
            : null,
      duplicateOfAssetId: m.duplicate_of_asset_id ? String(m.duplicate_of_asset_id) : null,
      notes: m.notes ? String(m.notes).slice(0, 400) : null,
    };
  });

  const hasPrimaryFootage = items.some((i) =>
    ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(i.mediaRole),
  );
  const hasBroll = items.some((i) => i.mediaRole === 'b_roll');
  const hasAudio = items.some((i) => ['voiceover', 'music', 'sound_effect'].includes(i.mediaRole));
  const hasReference = items.some((i) => ['reference_video', 'reference_image'].includes(i.mediaRole));
  const hasGraphicsOrCaptions = items.some((i) =>
    ['image_graphic', 'logo_watermark', 'font_file', 'other'].includes(i.mediaRole),
  );
  const hasFlattenedVideo = items.some((i) => i.isFlattenedWarning || i.mediaRole === 'flattened_video');
  const unconfirmedRights = items.filter((i) => !i.rightsConfirmed);
  const readyToAnalyzeCount = items.filter(
    (i) => i.inspectionStatus === 'pending' || i.inspectionStatus === 'failed',
  ).length;
  const analyzedCount = items.filter((i) => i.inspectionStatus === 'ready').length;

  const warnings: string[] = [];
  if (hasFlattenedVideo) {
    warnings.push(
      'Flattened imported video detected: internal editable project layers are absent unless separately attached. Edits apply surface cuts, speed, overlays, captions, color, and audio non-destructively.',
    );
  }
  if (unconfirmedRights.length > 0) {
    warnings.push(
      `${unconfirmedRights.length} uploaded asset(s) require explicit creator usage-rights confirmation before style extraction or final editing.`,
    );
  }
  const duplicates = items.filter((i) => Boolean(i.duplicateOfAssetId));
  if (duplicates.length > 0) {
    warnings.push(`${duplicates.length} duplicate checksum asset(s) flagged against existing project footage.`);
  }

  const actions: MediaIntakePayload['actions'] = [
    {
      actionId: 'open_edit_media_picker',
      label: items.length === 0 ? 'Upload Footage & Media' : 'Add More Media',
      params: { projectId: params.projectId },
      variant: items.length === 0 ? 'primary' : 'secondary',
    },
  ];
  if (items.length > 0) {
    actions.push({
      actionId: 'start_footage_analysis',
      label: readyToAnalyzeCount > 0 ? `Inspect Footage (${readyToAnalyzeCount} pending)` : 'Re-run Footage Inspection',
      params: { projectId: params.projectId },
      disabled: unconfirmedRights.length > 0,
      variant: readyToAnalyzeCount > 0 ? 'primary' : 'subtle',
    });
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-intake-${params.projectId}`,
    type: 'media_intake',
    revision: Math.max(1, params.revision),
    status: items.length === 0 || unconfirmedRights.length > 0 ? 'needs_input' : 'ready',
    title: `Media Intake · ${params.projectTitle || 'Edit Project'}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      aspectRatio: normalizeRatio(params.aspectRatio),
      totalAssetsCount: items.length,
      readyToAnalyzeCount,
      analyzedCount,
      hasPrimaryFootage,
      hasBroll,
      hasAudio,
      hasReference,
      hasGraphicsOrCaptions,
      hasFlattenedVideo,
      allRightsConfirmed: unconfirmedRights.length === 0,
      items,
      warnings: warnings.slice(0, 12),
      suggestedPrompts:
        items.length === 0
          ? [
              'Upload talking-head raw footage and trim silent pauses into a 30s 9:16 short',
              'Analyze my B-roll + reference video to match its pacing and color grade',
            ]
          : [
              'Inspect all footage, detect silences, and propose a source-grounded edit plan',
              'Create a 9:16 tight cut removing pauses with lower-third captions',
            ],
      actions,
    },
  };
}

export function buildProjectPickerArtifactFromSessions(params: {
  conversationId: string;
  activeProjectId?: string | null;
  sessions: Session[];
  existingPayload?: ProjectPickerPayload;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'project_picker', ProjectPickerPayload> {
  const byProject = new Map<string, ProjectPickerPayload['projects'][number]>();
  for (const s of params.sessions) {
    const pid = s.projectId || s.id;
    if (!pid || s.isArchived || byProject.has(pid)) continue;
    const prevMatch = params.existingPayload?.projects?.find((p) => p.id === pid);
    byProject.set(pid, {
      id: pid,
      title: String(s.projectTitle || s.title || prevMatch?.title || 'Untitled Project').slice(0, 160),
      aspectRatio: normalizeRatio(s.aspectRatio || prevMatch?.aspectRatio),
      targetDurationSec: s.durationSec ?? prevMatch?.targetDurationSec ?? 30,
      mediaCount: prevMatch?.mediaCount ?? 0,
      analyzedMediaCount: prevMatch?.analyzedMediaCount ?? 0,
      currentStage: prevMatch?.currentStage || 'media_intake',
      updatedAt: prevMatch?.updatedAt,
    });
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-projects-${params.conversationId}`,
    type: 'project_picker',
    revision: Math.max(1, params.revision),
    status: params.activeProjectId ? 'ready' : 'needs_input',
    title: params.activeProjectId ? 'Edit Project Switcher' : 'Select or Create an Edit Project',
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      activeProjectId: params.activeProjectId ?? null,
      conversationId: params.conversationId,
      projects: Array.from(byProject.values()).slice(0, 24),
      suggestedTitle: params.existingPayload?.suggestedTitle ?? 'New Edit Project',
      suggestedAspectRatio: params.existingPayload?.suggestedAspectRatio ?? '9:16',
    },
  };
}

export function buildFootageAnalysisArtifactFromEditController(params: {
  projectId: string;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'footage_analysis', FootageAnalysisPayload> {
  const mediaRows = Array.isArray(params.editController.mediaData?.media)
    ? params.editController.mediaData.media
    : [];
  const segRows = Array.isArray(params.editController.mediaData?.segments)
    ? params.editController.mediaData.segments
    : [];
  const trRows = Array.isArray(params.editController.mediaData?.transcripts)
    ? params.editController.mediaData.transcripts
    : [];

  const trByAsset = new Map<string, any>();
  for (const t of trRows) {
    if (t?.asset_id) trByAsset.set(String(t.asset_id), t);
  }
  const segsByMedia = new Map<string, any[]>();
  for (const s of segRows) {
    const key = String(s.media_id || '');
    if (!key) continue;
    const arr = segsByMedia.get(key) || [];
    arr.push(s);
    segsByMedia.set(key, arr);
  }

  let readyToAnalyzeCount = 0;
  let analyzedCount = 0;
  let unconfirmedRightsCount = 0;

  const assets: FootageAnalysisPayload['assets'] = mediaRows.slice(0, 24).map((m: any) => {
    const probe = parseJsonSafe<Record<string, any>>(m.probe_json, {});
    const loud = parseJsonSafe<Record<string, any>>(m.loudness_json, {});
    const silences = parseJsonSafe<any[]>(m.silence_intervals_json, []);
    const freezes = parseJsonSafe<any[]>(m.frozen_intervals_json, []);
    const blackFrames = Array.isArray(probe.blackFrames) ? probe.blackFrames : [];
    const thumbPaths = parseJsonSafe<string[]>(m.thumbnail_paths_json, []);
    const thumbUrls = Array.isArray(m.thumbnailUrls)
      ? m.thumbnailUrls.slice(0, 6)
      : thumbPaths.slice(0, 6).map((_, idx) =>
          `/api/edit/projects/${encodeURIComponent(params.projectId)}/media/${encodeURIComponent(String(m.id))}/thumbnail/${idx}`,
        );
    const tr = trByAsset.get(String(m.asset_id));
    const trStatus = tr?.status === 'ready' ? 'ready' : tr?.status === 'blocked' ? 'blocked' : 'pending';
    const truePeak = typeof loud.truePeakDbtp === 'number' ? Number(loud.truePeakDbtp) : null;
    const stRaw = String(m.inspection_status || 'pending');
    const inspectionStatus =
      stRaw === 'inspecting' || stRaw === 'ready' || stRaw === 'failed' ? stRaw : 'pending';
    if (inspectionStatus === 'ready') analyzedCount++;
    else readyToAnalyzeCount++;
    if (!m.rights_confirmed) unconfirmedRightsCount++;

    const rawSegs = (segsByMedia.get(String(m.id)) || []).slice(0, 20);
    return {
      mediaId: String(m.id),
      assetId: String(m.asset_id),
      originalName: String(m.original_name || m.asset_id).slice(0, 200),
      mediaRole: String(m.media_role || 'raw_footage').slice(0, 40),
      inspectionStatus,
      durationSec:
        typeof probe.duration === 'number'
          ? Number(probe.duration)
          : typeof m.duration === 'number'
            ? Number(m.duration)
            : null,
      width: typeof probe.width === 'number' ? Math.max(0, Math.round(probe.width)) : m.width ?? null,
      height: typeof probe.height === 'number' ? Math.max(0, Math.round(probe.height)) : m.height ?? null,
      fps: typeof probe.fps === 'number' ? Math.max(0, Math.min(240, Number(probe.fps))) : null,
      videoCodec: probe.videoCodec ? String(probe.videoCodec).slice(0, 48) : null,
      audioCodec: probe.audioCodec ? String(probe.audioCodec).slice(0, 48) : null,
      pixelFormat: probe.pixelFormat ? String(probe.pixelFormat).slice(0, 48) : null,
      sampleRate: typeof probe.sampleRate === 'number' ? Math.max(0, Math.round(probe.sampleRate)) : null,
      channels: typeof probe.channels === 'number' ? Math.max(0, Math.round(probe.channels)) : null,
      cameraType: m.camera_type ? String(m.camera_type).slice(0, 80) : null,
      lightingQuality: m.lighting_quality ? String(m.lighting_quality).slice(0, 60) : null,
      audioQuality: m.audio_quality ? String(m.audio_quality).slice(0, 60) : null,
      stabilityScore: typeof m.stability_score === 'number' ? Math.max(0, Math.min(1, Number(m.stability_score))) : null,
      sharpnessScore: typeof m.sharpness_score === 'number' ? Math.max(0, Math.min(1, Number(m.sharpness_score))) : null,
      integratedLufs: typeof loud.integratedLufs === 'number' ? Number(loud.integratedLufs) : null,
      truePeakDbtp: truePeak,
      silenceCount: silences.length,
      freezeCount: freezes.length,
      blackFrameCount: blackFrames.length,
      clippingDetected: Boolean(loud.clippingDetected || (truePeak !== null && truePeak >= -0.1)),
      subjectSummary: m.subject_summary ? String(m.subject_summary).slice(0, 240) : null,
      thumbnailUrls: thumbUrls,
      transcriptStatus: trStatus,
      transcriptProvider: tr?.provider ? String(tr.provider).slice(0, 60) : null,
      transcriptBlockedReason: tr?.blocked_reason ? String(tr.blocked_reason).slice(0, 300) : null,
      transcriptExcerpt: tr?.full_text ? String(tr.full_text).slice(0, 500) : null,
      segments: rawSegs.map((s: any) => {
        const meta = parseJsonSafe<Record<string, any>>(s.metadata_json, {});
        const tags = parseJsonSafe<string[]>(s.tags_json, []);
        const thumbIdx = thumbPaths.findIndex((p) => p === s.thumbnail_path);
        return {
          id: String(s.id),
          mediaId: String(s.media_id),
          assetId: String(s.asset_id),
          segmentIndex: Math.max(0, Number(s.segment_index ?? 0)),
          startSec: Math.max(0, Number(s.start_sec ?? 0)),
          endSec: Math.max(0, Number(s.end_sec ?? 0)),
          durationSec: Math.max(0, Number(s.duration_sec ?? 0)),
          segmentKind: String(s.segment_kind || 'scene').slice(0, 40),
          cameraFraming: String(s.camera_framing || 'medium').slice(0, 60),
          visualSummary: String(s.visual_summary || '').slice(0, 240),
          confidence: typeof meta.confidence === 'number' ? Math.max(0, Math.min(1, meta.confidence)) : 0.78,
          qualityScore: Math.max(0, Math.min(1, Number(s.quality_score ?? 0.5))),
          energyScore: Math.max(0, Math.min(1, Number(s.energy_score ?? 0.5))),
          isBestTake: Boolean(s.is_best_take),
          tags: (Array.isArray(tags) ? tags : []).slice(0, 12).map((t) => String(t).slice(0, 48)),
          thumbnailUrl:
            thumbIdx >= 0
              ? `/api/edit/projects/${encodeURIComponent(params.projectId)}/media/${encodeURIComponent(String(m.id))}/thumbnail/${thumbIdx}`
              : null,
        };
      }),
    };
  });

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-analysis-${params.projectId}`,
    type: 'footage_analysis',
    revision: Math.max(1, params.revision),
    status: readyToAnalyzeCount > 0 ? 'needs_input' : 'ready',
    title: `Footage Intelligence · ${params.projectTitle || 'Edit Project'}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      inspectedAssetsCount: analyzedCount,
      totalAssetsCount: assets.length,
      totalSegmentsCount: segRows.length,
      transcriptsReadyCount: assets.filter((a) => a.transcriptStatus === 'ready').length,
      transcriptsBlockedCount: assets.filter((a) => a.transcriptStatus === 'blocked').length,
      assets,
      actions: [
        {
          actionId: 'start_footage_analysis',
          label: readyToAnalyzeCount > 0 ? `Inspect ${readyToAnalyzeCount} Pending Asset(s)` : 'Re-inspect All Footage',
          params: { projectId: params.projectId },
          disabled: unconfirmedRightsCount > 0,
          variant: readyToAnalyzeCount > 0 ? 'primary' : 'secondary',
        },
      ],
    },
  };
}

export function buildMediaSearchArtifactFromResults(params: {
  projectId: string;
  query: string;
  roleFilter?: string | null;
  minQuality?: number | null;
  bestOnly?: boolean;
  matches: any[];
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'media_search', MediaSearchPayload> {
  const segCount = Array.isArray(params.editController.mediaData?.segments)
    ? params.editController.mediaData.segments.length
    : 0;
  const trReadyCount = Array.isArray(params.editController.mediaData?.transcripts)
    ? params.editController.mediaData.transcripts.filter((t: any) => t?.status === 'ready').length
    : 0;

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-search-${params.projectId}`,
    type: 'media_search',
    revision: Math.max(1, params.revision),
    status: 'ready',
    title: `Media Search · ${params.query || 'Filtered'}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      query: params.query.slice(0, 240),
      mediaRoleFilter: params.roleFilter ?? null,
      minQuality: typeof params.minQuality === 'number' ? params.minQuality : null,
      bestOnly: Boolean(params.bestOnly),
      totalIndexedSegments: segCount,
      totalIndexedTranscripts: trReadyCount,
      matches: (params.matches || []).slice(0, 24).map((hit: any) => ({
        mediaId: String(hit.mediaId || ''),
        assetId: String(hit.assetId || ''),
        segmentId: hit.segmentId ? String(hit.segmentId) : null,
        originalName: String(hit.originalName || hit.assetId || 'Clip').slice(0, 200),
        mediaRole: hit.mediaRole ? String(hit.mediaRole).slice(0, 40) : null,
        startSec: Math.max(0, Number(hit.startSec ?? 0)),
        endSec: Math.max(0, Number(hit.endSec ?? 0)),
        matchReason: String(hit.matchReason || 'Matched segment').slice(0, 280),
        score: Math.max(0, Math.min(10, Number(hit.score ?? 0))),
        matchSource:
          hit.matchSource === 'transcript' || hit.matchSource === 'combined'
            ? hit.matchSource
            : 'visual_segment',
        isBestTake: Boolean(hit.isBestTake),
        cameraFraming: hit.cameraFraming ? String(hit.cameraFraming).slice(0, 60) : null,
        qualityScore: typeof hit.qualityScore === 'number' ? Math.max(0, Math.min(1, hit.qualityScore)) : null,
        thumbnailUrl: hit.thumbnailUrl ? String(hit.thumbnailUrl).slice(0, 320) : null,
      })),
      actions: [
        {
          actionId: 'start_footage_analysis',
          label: 'Inspect Unindexed Footage',
          params: { projectId: params.projectId },
          variant: 'secondary',
        },
      ],
    },
  };
}


export function buildEditStyleRecipeArtifactFromController(params: {
  projectId: string | null;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_style_recipe', EditStyleRecipePayload> {
  const mediaRows = Array.isArray(params.editController.mediaData?.media)
    ? params.editController.mediaData.media
    : [];
  const referenceAssets: EditStyleRecipePayload['referenceAssets'] = mediaRows
    .filter((m: any) => m.media_role === 'reference_video' || m.media_role === 'reference_image')
    .slice(0, 20)
    .map((m: any) => ({
      mediaId: String(m.id),
      assetId: String(m.asset_id),
      originalName: String(m.original_name || m.asset_id).slice(0, 200),
      mediaRole: String(m.media_role || 'reference_video').slice(0, 40),
      rightsConfirmed: Boolean(m.rights_confirmed),
      durationSec: typeof m.duration === 'number' ? Number(m.duration) : null,
    }));

  const stylesList = Array.isArray(params.editController.stylesList) ? params.editController.stylesList : [];
  const detail = params.editController.selectedStyleDetail;
  const fallbackStyle =
    stylesList.find((s: any) => s.project_id === params.projectId && !s.is_archived) ||
    stylesList.find((s: any) => !s.is_archived) ||
    stylesList[0] ||
    null;
  const detailStyle = detail?.style ?? fallbackStyle;
  const detailRevs =
    detail?.style?.id === detailStyle?.id && Array.isArray(detail?.revisions) ? detail.revisions : [];
  const latestRev = detailRevs[0] ?? null;

  let activeRecipe: EditStyleRecipePayload['activeRecipe'] = null;
  if (detailStyle) {
    const pr = parseJsonSafe<Record<string, any>>(latestRev?.pacing_rules_json, {});
    const tr = parseJsonSafe<Record<string, any>>(latestRev?.transition_rules_json, {});
    const cg = parseJsonSafe<Record<string, any>>(latestRev?.color_grade_json, {});
    const tc = parseJsonSafe<Record<string, any>>(latestRev?.typography_caption_json, {});
    const am = parseJsonSafe<Record<string, any>>(latestRev?.audio_mix_rules_json, {});
    const bf = parseJsonSafe<Record<string, any>>(latestRev?.broll_frequency_json, {});
    const evList = parseJsonSafe<any[]>(latestRev?.source_evidence_json, []);
    const cfList = parseJsonSafe<any[]>(latestRev?.conflicts_json, []);
    const rolesList = parseJsonSafe<any[]>(latestRev?.reference_roles_json, []);
    const appMode =
      detailStyle.application_mode === 'enhanced_style' ||
      detailStyle.application_mode === 'original_interpretation' ||
      detailStyle.application_mode === 'custom_hybrid'
        ? detailStyle.application_mode
        : 'close_style_match';

    activeRecipe = {
      id: String(detailStyle.id),
      name: String(detailStyle.name || 'Editing Style Recipe').slice(0, 160),
      description: String(detailStyle.description || '').slice(0, 600),
      applicationMode: appMode,
      isArchived: Boolean(detailStyle.is_archived),
      rightsConfirmed: Boolean(detailStyle.rights_confirmed ?? true),
      currentRevisionId: detailStyle.current_revision_id ? String(detailStyle.current_revision_id) : null,
      approvedRevisionId: detailStyle.approved_revision_id ? String(detailStyle.approved_revision_id) : null,
      revisionNumber: Math.max(1, Number(latestRev?.revision_number ?? 1)),
      contentHash: String(latestRev?.content_hash || ''),
      confidenceScore: Math.max(0, Math.min(1, Number(latestRev?.confidence_score ?? 0.75))),
      referenceRoles: (Array.isArray(rolesList) ? rolesList : []).slice(0, 12).map((r: any) => ({
        assetId: String(r.assetId || ''),
        role: String(r.role || 'overall').slice(0, 40),
      })),
      pacingRules: {
        avgShotSec: Math.max(0.1, Number(pr.avgShotSec ?? 2.2)),
        cutsPerMin: Math.max(0, Number(pr.cutsPerMin ?? 24)),
        tempo: String(pr.tempo || 'balanced_modern').slice(0, 60),
        silenceGapMaxSec: Math.max(0, Number(pr.silenceGapMaxSec ?? 0.45)),
        hookMaxSec: Math.max(0.5, Number(pr.hookMaxSec ?? 3.5)),
      },
      transitionRules: {
        primary: String(tr.primary || 'hard_cut').slice(0, 40),
        crossfadeDurationSec: Math.max(0, Math.min(5, Number(tr.crossfadeDurationSec ?? 0.25))),
        allowed: (Array.isArray(tr.allowed) ? tr.allowed : ['cut', 'crossfade']).slice(0, 8).map(String),
      },
      colorGrade: {
        palette: (Array.isArray(cg.palette) ? cg.palette : []).slice(0, 8).map((p: any) => ({
          hex: String(p.hex || '#141413').slice(0, 16),
          share: Math.max(0, Math.min(1, Number(p.share ?? 0.2))),
        })),
        targetBrightness: Math.max(0, Math.min(1, Number(cg.targetBrightness ?? 0.5))),
        targetContrast: Math.max(0, Math.min(1, Number(cg.targetContrast ?? 0.18))),
        saturationBoost: Math.max(0, Math.min(3, Number(cg.saturationBoost ?? 1))),
      },
      typographyCaption: {
        placement: String(tc.placement || 'lower_third_safe').slice(0, 60),
        fontStyle: String(tc.fontStyle || 'clean_sans_bold').slice(0, 60),
        maxWordsPerLine: Math.max(1, Math.min(20, Math.round(Number(tc.maxWordsPerLine ?? 5)))),
        highlightAccent: Boolean(tc.highlightAccent ?? true),
      },
      audioMixRules: {
        targetLufs: Math.max(-60, Math.min(0, Number(am.targetLufs ?? -14))),
        maxTruePeakDbtp: Math.max(-30, Math.min(0, Number(am.maxTruePeakDbtp ?? -1))),
        duckingDb: Math.max(-48, Math.min(0, Number(am.duckingDb ?? -16))),
        voicePriority: Boolean(am.voicePriority ?? true),
      },
      brollFrequency: {
        intervalSec: Math.max(0.5, Math.min(120, Number(bf.intervalSec ?? 4))),
        minCoverageRatio: Math.max(0, Math.min(1, Number(bf.minCoverageRatio ?? 0.35))),
      },
      sourceEvidence: (Array.isArray(evList) ? evList : []).slice(0, 12).map((ev: any) => ({
        assetId: String(ev.assetId || ''),
        filename: String(ev.filename || 'Reference').slice(0, 200),
        role: String(ev.role || 'overall').slice(0, 40),
        durationSec: Math.max(0, Number(ev.durationSec ?? 0)),
        cutCount: Math.max(0, Math.round(Number(ev.cutCount ?? 0))),
        avgShotSec: Math.max(0, Number(ev.avgShotSec ?? 0)),
        cutsPerMin: Math.max(0, Number(ev.cutsPerMin ?? 0)),
        sourceTimestamps: Array.isArray(ev.cutTimestamps)
          ? ev.cutTimestamps.slice(0, 24).map((t: any) => Math.max(0, Number(t)))
          : undefined,
      })),
      conflicts: (Array.isArray(cfList) ? cfList : []).slice(0, 12).map((c) => String(c).slice(0, 320)),
      unsupportedCharacteristics: [
        'Custom third-party brand fonts and layered proprietary motion templates are not cloned verbatim from flattened MP4 references.',
        'Optical-flow pan/tilt tracking velocity is estimated conservatively until manual review.',
      ],
      copyrightNotice:
        'Style-only pattern extraction: source reference frames, music, voices, and logos are never copied into your project.',
    };
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-style-${params.projectId || 'user'}`,
    type: 'edit_style_recipe',
    revision: Math.max(1, params.revision),
    status: !activeRecipe && referenceAssets.length === 0 ? 'needs_input' : 'ready',
    title: activeRecipe
      ? `Editing Style Recipe · ${activeRecipe.name}`
      : `Reference Style Extraction · ${params.projectTitle || 'Edit Project'}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      activeStyleId: activeRecipe?.id ?? null,
      referenceAssets,
      activeRecipe,
      revisions: detailRevs.slice(0, 20).map((r: any) => ({
        id: String(r.id),
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        changeSummary: String(r.change_summary || '').slice(0, 240),
        contentHash: String(r.content_hash || ''),
        confidenceScore: Math.max(0, Math.min(1, Number(r.confidence_score ?? 0.75))),
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
      })),
      savedLibrary: stylesList.slice(0, 24).map((s: any) => ({
        id: String(s.id),
        name: String(s.name || 'Saved Recipe').slice(0, 160),
        applicationMode: String(s.application_mode || 'close_style_match').slice(0, 40),
        isArchived: Boolean(s.is_archived),
        currentRevisionId: s.current_revision_id ? String(s.current_revision_id) : null,
        updatedAt: s.updated_at ? String(s.updated_at).slice(0, 64) : undefined,
      })),
      actions: [
        {
          actionId: 'open_edit_media_picker',
          label: referenceAssets.length === 0 ? 'Upload Reference Video / Image' : 'Add More References',
          params: { projectId: params.projectId },
          variant: referenceAssets.length === 0 ? 'primary' : 'secondary',
        },
      ],
    },
  };
}

export function buildEditPlanArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  aspectRatio?: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_plan', EditPlanPayload> {
  const mediaRows = Array.isArray(params.editController.mediaData?.media)
    ? params.editController.mediaData.media
    : [];
  const briefs = Array.isArray(params.editController.briefs) ? params.editController.briefs : [];
  const activeBriefRow = params.editController.sbData?.latestBrief ?? briefs[0] ?? null;
  const sbRow = params.editController.sbData?.storyboard ?? null;
  const sbRev = params.editController.sbData?.revisions?.[0] ?? null;
  const hierarchy = parseJsonSafe<Record<string, any>>(sbRev?.hierarchy_json, {});
  const rawCuts = parseJsonSafe<any[]>(sbRev?.cut_decisions_json, []);
  const rawBrollMatches = parseJsonSafe<any[]>(sbRev?.broll_matches_json, []);
  const rawMissing = parseJsonSafe<any[]>(sbRev?.missing_footage_json, []);

  const nameByAsset = new Map<string, string>(
    mediaRows.map((m: any) => [String(m.asset_id), String(m.original_name || m.asset_id)]),
  );

  const allShots: any[] = [];
  for (const seq of Array.isArray(hierarchy?.sequences) ? hierarchy.sequences : []) {
    for (const scn of Array.isArray(seq?.scenes) ? seq.scenes : []) {
      for (const sh of Array.isArray(scn?.shots) ? scn.shots : []) {
        allShots.push(sh);
      }
    }
  }
  const shotById = new Map<string, any>(allShots.map((s) => [String(s.id), s]));

  const cutDecisions: EditPlanPayload['cutDecisions'] = rawCuts
    .slice(0, 36)
    .map((c: any) => {
      if (c?.action === 'trim_silence' && Array.isArray(c.removedRangeSec)) {
        const st = Math.max(0, Number(c.removedRangeSec[0] ?? 0));
        const en = Math.max(st, Number(c.removedRangeSec[1] ?? st));
        return {
          kind: 'trim_silence' as const,
          shotId: null,
          assetId: String(c.assetId || ''),
          assetName: nameByAsset.get(String(c.assetId || ''))?.slice(0, 200),
          startSec: st,
          endSec: en,
          durationSec: Number((en - st).toFixed(2)),
          reason: String(c.reason || 'Removed silence interval').slice(0, 300),
        };
      }
      const st = Math.max(0, Number(c?.inSec ?? 0));
      const en = Math.max(st, Number(c?.outSec ?? st));
      return {
        kind: (c?.kind === 'pace_slice' ? 'pace_slice' : 'keep') as 'keep' | 'pace_slice',
        shotId: c?.shotId ? String(c.shotId) : null,
        assetId: String(c?.assetId || ''),
        assetName: nameByAsset.get(String(c?.assetId || ''))?.slice(0, 200),
        startSec: st,
        endSec: en,
        durationSec: Number((en - st).toFixed(2)),
        reason: String(c?.reason || 'Retained source shot').slice(0, 300),
      };
    })
    .filter((c) => c.assetId.length > 0);

  const brollMatches: EditPlanPayload['brollMatches'] = rawBrollMatches
    .slice(0, 24)
    .map((bm: any, idx: number) => {
      const sh = bm?.shotId ? shotById.get(String(bm.shotId)) : allShots[Number(bm?.shotOrder ?? idx + 1) - 1];
      return {
        shotId: String(bm?.shotId || sh?.id || `shot-${idx + 1}`),
        shotOrder: Math.max(1, Number(bm?.shotOrder ?? sh?.order ?? idx + 1)),
        shotTitle: String(bm?.shotTitle || sh?.title || `Shot ${idx + 1}`).slice(0, 200),
        targetInSec: Math.max(0, Number(sh?.inSec ?? bm?.targetInSec ?? 0)),
        targetOutSec: Math.max(0, Number(sh?.outSec ?? bm?.targetOutSec ?? 2.5)),
        brollAssetId: bm?.brollAssetId ? String(bm.brollAssetId) : null,
        brollName: bm?.brollName ? String(bm.brollName).slice(0, 200) : null,
        brollInSec: Math.max(0, Number(bm?.brollInSec ?? sh?.brollInSec ?? 0)),
        brollOutSec: Math.max(0, Number(bm?.brollOutSec ?? sh?.brollOutSec ?? 2.5)),
        relevanceScore: Math.max(0, Math.min(10, Number(bm?.relevanceScore ?? 7.5))),
        reason: String(bm?.reason || 'Matched B-roll cutaway').slice(0, 300),
        alternatives: (Array.isArray(bm?.alternatives) ? bm.alternatives : []).slice(0, 6).map((alt: any) => ({
          assetId: String(alt.assetId || ''),
          name: String(alt.name || alt.assetId || 'Clip').slice(0, 200),
          score: Math.max(0, Math.min(10, Number(alt.score ?? 5))),
          reason: String(alt.reason || 'Alternative cutaway').slice(0, 260),
          suggestedInSec: Math.max(0, Number(alt.suggestedInSec ?? 0)),
          suggestedOutSec: Math.max(0.25, Number(alt.suggestedOutSec ?? 2.5)),
        })),
      };
    })
    .filter((bm) => bm.shotId.length > 0);

  const brollAssets: EditPlanPayload['brollAssets'] = mediaRows
    .filter((m: any) => m.media_role === 'b_roll' || m.media_role === 'image_graphic')
    .slice(0, 24)
    .map((m: any) => {
      const pr = parseJsonSafe<Record<string, any>>(m.probe_json, {});
      return {
        assetId: String(m.asset_id),
        name: String(m.original_name || m.asset_id).slice(0, 200),
        mediaRole: String(m.media_role || 'b_roll').slice(0, 40),
        durationSec:
          typeof pr.duration === 'number' ? Number(pr.duration) : typeof m.duration === 'number' ? Number(m.duration) : null,
      };
    });

  const stylesList = Array.isArray(params.editController.stylesList) ? params.editController.stylesList : [];
  const selStyleRev = params.editController.selectedStyleDetail?.revisions?.[0] ?? null;
  const styPacing = parseJsonSafe<Record<string, any>>(selStyleRev?.pacing_rules_json, {});
  const styTrans = parseJsonSafe<Record<string, any>>(selStyleRev?.transition_rules_json, {});
  const styColor = parseJsonSafe<Record<string, any>>(selStyleRev?.color_grade_json, {});
  const styAudio = parseJsonSafe<Record<string, any>>(selStyleRev?.audio_mix_rules_json, {});

  const voiceCount = mediaRows.filter(
    (m: any) =>
      m.media_role === 'voiceover' ||
      ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(String(m.media_role)),
  ).length;
  const musicCount = mediaRows.filter((m: any) => m.media_role === 'music').length;
  const sfxCount = mediaRows.filter((m: any) => m.media_role === 'sound_effect').length;
  const audioNotes: string[] = [];
  if (musicCount === 0) audioNotes.push('No separate music bed uploaded; dialogue/SFX normalize to target LUFS.');
  if (voiceCount > 0 && musicCount > 0) audioNotes.push('Sidechain music ducking enabled under spoken speech segments.');
  if (sfxCount > 0) audioNotes.push(`${sfxCount} SFX stem(s) available for transition hits.`);

  const briefClarifications = parseJsonSafe<any[]>(activeBriefRow?.clarification_questions_json, []);

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-plan-${params.projectId}`,
    type: 'edit_plan',
    revision: Math.max(1, params.revision),
    status: rawMissing.length > 0 || !sbRev ? 'needs_input' : 'ready',
    title: activeBriefRow
      ? `Edit Director Plan · ${String(activeBriefRow.title).slice(0, 110)}`
      : `Edit Director Plan · ${String(params.projectTitle || 'Edit Project').slice(0, 110)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      brief: activeBriefRow
        ? {
            id: String(activeBriefRow.id),
            title: String(activeBriefRow.title || 'Edit Brief').slice(0, 160),
            editingGoal: String(activeBriefRow.editing_goal || '').slice(0, 2000),
            targetPlatform: String(activeBriefRow.target_platform || 'youtube_shorts').slice(0, 60),
            aspectRatio: String(activeBriefRow.aspect_ratio || params.aspectRatio || '9:16').slice(0, 16),
            targetDurationSec: Math.max(2, Math.min(600, Number(activeBriefRow.target_duration_sec ?? 45))),
            captionStyle: String(activeBriefRow.caption_style || 'bold_clean').slice(0, 80),
            colorDirection: String(activeBriefRow.color_direction || 'neutral_balanced').slice(0, 80),
            audioDirection: String(activeBriefRow.audio_direction || 'voice_forward_ducking').slice(0, 80),
            styleRecipeId: activeBriefRow.style_recipe_id ? String(activeBriefRow.style_recipe_id) : null,
            status: String(activeBriefRow.status || 'draft').slice(0, 40),
            clarificationQuestions: (Array.isArray(briefClarifications) ? briefClarifications : [])
              .slice(0, 10)
              .map((q) => String(q).slice(0, 320)),
          }
        : null,
      activeStyleName: params.editController.selectedStyleDetail?.style?.name
        ? String(params.editController.selectedStyleDetail.style.name).slice(0, 160)
        : null,
      availableStyles: stylesList
        .filter((s: any) => !s.is_archived)
        .slice(0, 16)
        .map((s: any) => ({ id: String(s.id), name: String(s.name || 'Saved Recipe').slice(0, 160) })),
      storyboardSummary:
        sbRow && sbRev
          ? {
              storyboardId: String(sbRow.id),
              revisionId: String(sbRev.id),
              revisionNumber: Math.max(1, Number(sbRev.revision_number ?? 1)),
              status: String(sbRow.status || 'draft').slice(0, 40),
              contentHash: String(sbRev.content_hash || ''),
              sourceMode: String(sbRev.source_mode || hierarchy?.sourceMode || 'multi_clip').slice(0, 40),
              aspectRatio: String(hierarchy?.aspectRatio || activeBriefRow?.aspect_ratio || params.aspectRatio || '9:16').slice(0, 16),
              resolution: String(hierarchy?.resolution || '720x1280').slice(0, 32),
              totalDurationSec: Math.max(0, Number(hierarchy?.totalDurationSec ?? 0)),
              shotsCount: Math.max(0, Number(hierarchy?.shotsCount ?? allShots.length)),
            }
          : null,
      cutDecisions,
      brollMatches,
      brollAssets,
      audioPlan: {
        voicePriority: Boolean(styAudio.voicePriority ?? true),
        targetLufs: Math.max(-60, Math.min(0, Number(styAudio.targetLufs ?? -14))),
        maxTruePeakDbtp: Math.max(-30, Math.min(0, Number(styAudio.maxTruePeakDbtp ?? -1))),
        duckingDb: Math.max(-48, Math.min(0, Number(styAudio.duckingDb ?? -16))),
        voiceCount,
        musicCount,
        sfxCount,
        notes: audioNotes.slice(0, 8),
      },
      visualPlan: {
        aspectRatio: String(hierarchy?.aspectRatio || activeBriefRow?.aspect_ratio || params.aspectRatio || '9:16').slice(0, 16),
        colorDirection: String(activeBriefRow?.color_direction || 'neutral_balanced').slice(0, 80),
        captionStyle: String(activeBriefRow?.caption_style || 'bold_clean').slice(0, 80),
        avgShotSec: Math.max(0.1, Number(styPacing.avgShotSec ?? 2.5)),
        primaryTransition: String(styTrans.primary || 'cut').slice(0, 40),
        paletteHexes: (Array.isArray(styColor.palette) ? styColor.palette : [])
          .slice(0, 8)
          .map((p: any) => String(p.hex || '#141413').slice(0, 16)),
      },
      missingFootage: (Array.isArray(rawMissing) ? rawMissing : []).slice(0, 12).map((m) => String(m).slice(0, 320)),
      actions: [
        {
          actionId: 'generate_edit_plan',
          label: sbRev ? 'Regenerate Edit Plan & Cuts' : 'Generate Edit Plan',
          params: { projectId: params.projectId },
          disabled: mediaRows.length === 0,
          variant: 'primary',
        },
      ],
    },
  };
}

export function buildEditStoryboardArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  aspectRatio?: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_storyboard', EditStoryboardPayload> {
  const mediaRows = Array.isArray(params.editController.mediaData?.media)
    ? params.editController.mediaData.media
    : [];
  const sbRow = params.editController.sbData?.storyboard ?? null;
  const revs = Array.isArray(params.editController.sbData?.revisions) ? params.editController.sbData.revisions : [];
  const sbRev = params.editController.activeStoryboardRev ?? revs[0] ?? null;
  const hierarchy = parseJsonSafe<Record<string, any>>(sbRev?.hierarchy_json, {});
  const lockedIds = (parseJsonSafe<any[]>(sbRev?.locked_node_ids_json, []) || []).map(String).slice(0, 60);
  const lockedSet = new Set(lockedIds);

  const mediaByAsset = new Map<string, any>();
  const thumbByAsset = new Map<string, string | null>();
  for (const m of mediaRows) {
    const aid = String(m.asset_id);
    mediaByAsset.set(aid, m);
    const tps = parseJsonSafe<string[]>(m.thumbnail_paths_json, []);
    thumbByAsset.set(
      aid,
      tps.length > 0
        ? `/api/edit/projects/${encodeURIComponent(params.projectId)}/media/${encodeURIComponent(String(m.id))}/thumbnail/0`
        : null,
    );
  }

  let tlCursor = 0;
  let totalShotsCount = 0;
  const sequences: EditStoryboardPayload['sequences'] = (Array.isArray(hierarchy?.sequences) ? hierarchy.sequences : [])
    .slice(0, 8)
    .map((sq: any, sqIdx: number) => ({
      id: String(sq.id || `eseq-${sqIdx + 1}`),
      order: Math.max(1, Number(sq.order ?? sqIdx + 1)),
      title: String(sq.title || `Sequence ${sqIdx + 1}`).slice(0, 200),
      scenes: (Array.isArray(sq.scenes) ? sq.scenes : []).slice(0, 20).map((sc: any, scIdx: number) => {
        const scId = String(sc.id || `escn-${scIdx + 1}`);
        const scLocked = lockedSet.has(scId) || Boolean(sc.locked);
        let scDur = 0;
        const shots = (Array.isArray(sc.shots) ? sc.shots : []).slice(0, 40).map((sh: any) => {
          totalShotsCount++;
          const shId = String(sh.id || `esht-${totalShotsCount}`);
          const speed = Math.max(0.5, Math.min(2.0, Number(sh.speedFactor ?? 1)));
          const inSec = Math.max(0, Number(sh.inSec ?? 0));
          const outSec = Math.max(inSec + 0.1, Number(sh.outSec ?? inSec + 2));
          const dur = Math.max(0.1, Number(sh.durationSec ?? Number(((outSec - inSec) / speed).toFixed(3))));
          const startTl = Number(tlCursor.toFixed(3));
          tlCursor += dur;
          scDur += dur;
          const trVal = sh.transition === 'crossfade' || sh.transition === 'slide' || sh.transition === 'wipe' ? sh.transition : 'cut';
          const camVal =
            sh.cameraMotion === 'zoom_in' ||
            sh.cameraMotion === 'zoom_out' ||
            sh.cameraMotion === 'pan_left' ||
            sh.cameraMotion === 'pan_right'
              ? sh.cameraMotion
              : 'static';
          const bAssetId = sh.brollOverlayAssetId ? String(sh.brollOverlayAssetId) : null;
          const bName = bAssetId ? String(mediaByAsset.get(bAssetId)?.original_name || bAssetId).slice(0, 200) : null;
          return {
            id: shId,
            order: Math.max(1, Number(sh.order ?? totalShotsCount)),
            title: String(sh.title || `Shot ${totalShotsCount}`).slice(0, 200),
            assetId: String(sh.assetId || ''),
            originalName: String(sh.originalName || mediaByAsset.get(String(sh.assetId || ''))?.original_name || sh.assetId || 'Clip').slice(0, 200),
            mediaRole: String(sh.mediaRole || mediaByAsset.get(String(sh.assetId || ''))?.media_role || 'raw_footage').slice(0, 40),
            inSec,
            outSec,
            timelineStartSec: startTl,
            durationSec: dur,
            speedFactor: speed,
            transition: trVal as 'cut' | 'crossfade' | 'slide' | 'wipe',
            cameraMotion: camVal as 'static' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right',
            brollOverlayAssetId: bAssetId,
            brollOverlayName: bName,
            brollInSec: typeof sh.brollInSec === 'number' ? Math.max(0, sh.brollInSec) : undefined,
            brollOutSec: typeof sh.brollOutSec === 'number' ? Math.max(0, sh.brollOutSec) : undefined,
            captionText: String(sh.captionText || '').slice(0, 320),
            audioGainDb: Math.max(-48, Math.min(24, Number(sh.audioGainDb ?? 0))),
            locked: lockedSet.has(shId) || scLocked || Boolean(sh.locked),
            thumbnailUrl: thumbByAsset.get(String(sh.assetId || '')) ?? null,
          };
        });
        return {
          id: scId,
          order: Math.max(1, Number(sc.order ?? scIdx + 1)),
          title: String(sc.title || `Scene ${scIdx + 1}`).slice(0, 200),
          durationSec: Number(scDur.toFixed(3)),
          locked: scLocked,
          notes: String(sc.notes || '').slice(0, 500),
          shots,
        };
      }),
    }));

  const approvedRevId = sbRow?.approved_revision_id ? String(sbRow.approved_revision_id) : null;
  const curRevId = sbRev?.id ? String(sbRev.id) : null;
  const approvalObj = params.editController.sbData?.latestApproval ?? null;
  const matchesCurrentApproval =
    Boolean(curRevId && approvedRevId && curRevId === approvedRevId) &&
    Boolean(approvalObj && approvalObj.approval_status === 'approved' && approvalObj.storyboard_hash === sbRev?.content_hash);
  const status: EditStoryboardPayload['status'] = matchesCurrentApproval
    ? 'approved'
    : approvedRevId && curRevId && approvedRevId !== curRevId
      ? 'needs_reapproval'
      : 'draft';

  const ratioNorm: '9:16' | '16:9' | '1:1' =
    hierarchy?.aspectRatio === '16:9' || hierarchy?.aspectRatio === '1:1'
      ? hierarchy.aspectRatio
      : params.aspectRatio === '16:9' || params.aspectRatio === '1:1'
        ? params.aspectRatio
        : '9:16';

  const srcModeNorm: EditStoryboardPayload['sourceMode'] =
    hierarchy?.sourceMode === 'native_project' || hierarchy?.sourceMode === 'flattened_video'
      ? hierarchy.sourceMode
      : 'multi_clip';

  const latestGraph = params.editController.sbData?.latestGraph ?? null;
  const dagNodes = parseJsonSafe<any[]>(latestGraph?.nodes_json, []);

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-storyboard-${params.projectId}`,
    type: 'edit_storyboard',
    revision: Math.max(1, params.revision),
    status: !sbRev || totalShotsCount === 0 ? 'needs_input' : 'ready',
    title: sbRev
      ? `Edit Storyboard · v${sbRev.revision_number} (${status === 'approved' ? 'Approved' : status === 'needs_reapproval' ? 'Re-Approval Needed' : 'Draft'})`
      : `Edit Storyboard · ${String(params.projectTitle || 'Edit Project').slice(0, 90)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      storyboardId: sbRow?.id ? String(sbRow.id) : null,
      currentRevisionId: curRevId,
      approvedRevisionId: approvedRevId,
      revisionNumber: Math.max(1, Number(sbRev?.revision_number ?? 1)),
      status,
      contentHash: String(sbRev?.content_hash || ''),
      sourceMode: srcModeNorm,
      aspectRatio: ratioNorm,
      resolution: String(hierarchy?.resolution || (ratioNorm === '16:9' ? '1280x720' : ratioNorm === '1:1' ? '1080x1080' : '720x1280')),
      fps: Math.max(1, Math.min(120, Math.round(Number(hierarchy?.fps ?? 30)))),
      totalDurationSec: Number(tlCursor.toFixed(3)),
      shotsCount: totalShotsCount,
      lockedNodeIds: lockedIds,
      sequences,
      revisions: revs.slice(0, 20).map((r: any) => ({
        id: String(r.id),
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        editSource: String(r.edit_source || 'generated').slice(0, 40),
        changeSummary: String(r.change_summary || '').slice(0, 240),
        contentHash: String(r.content_hash || ''),
        approvedAt: r.approved_at ? String(r.approved_at).slice(0, 64) : null,
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
      })),
      mediaAssets: mediaRows.slice(0, 30).map((m: any) => {
        const pr = parseJsonSafe<Record<string, any>>(m.probe_json, {});
        return {
          assetId: String(m.asset_id),
          mediaId: String(m.id),
          originalName: String(m.original_name || m.asset_id).slice(0, 200),
          mediaRole: String(m.media_role || 'raw_footage').slice(0, 40),
          durationSec: typeof pr.duration === 'number' ? Number(pr.duration) : typeof m.duration === 'number' ? Number(m.duration) : null,
          thumbnailUrl: thumbByAsset.get(String(m.asset_id)) ?? null,
        };
      }),
      latestApproval: approvalObj
        ? {
            id: String(approvalObj.id),
            manifestId: String(approvalObj.manifest_id),
            manifestHash: String(approvalObj.manifest_hash || ''),
            storyboardRevisionId: String(approvalObj.storyboard_revision_id),
            storyboardHash: String(approvalObj.storyboard_hash || ''),
            approvedByEmail: String(approvalObj.approved_by_email || ''),
            note: String(approvalObj.note || '').slice(0, 400),
            createdAt: approvalObj.created_at ? String(approvalObj.created_at).slice(0, 64) : undefined,
          }
        : null,
      dagSummary: latestGraph
        ? {
            graphHash: String(latestGraph.graph_hash || ''),
            nodesCount: Array.isArray(dagNodes) ? dagNodes.length : 0,
            status: String(latestGraph.status || 'compiled').slice(0, 40),
          }
        : null,
      actions: sbRev
        ? [
            {
              actionId: 'approve_edit_storyboard',
              label: status === 'approved' ? `Manifest Approved (v${sbRev.revision_number})` : `Approve v${sbRev.revision_number} & Lock Manifest`,
              params: {
                projectId: params.projectId,
                storyboardRevisionId: curRevId,
                storyboardHash: String(sbRev.content_hash || ''),
              },
              disabled: status === 'approved' || totalShotsCount === 0,
              variant: 'primary',
            },
          ]
        : [
            {
              actionId: 'generate_edit_plan',
              label: 'Generate Initial Storyboard',
              params: { projectId: params.projectId },
              disabled: mediaRows.length === 0,
              variant: 'primary',
            },
          ],
    },
  };
}

export function buildEditExecutionArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  existingWorkerStatus?: EditExecutionPayload['workerStatus'];
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_execution', EditExecutionPayload> {
  const sbRow = params.editController.sbData?.storyboard ?? null;
  const sbRev = params.editController.activeStoryboardRev ?? params.editController.sbData?.revisions?.[0] ?? null;
  const man = params.editController.sbData?.latestManifest ?? null;
  const apr = params.editController.sbData?.latestApproval ?? null;
  const latestGraph = params.editController.sbData?.latestGraph ?? null;
  const jobRows = Array.isArray(params.editController.jobs) ? params.editController.jobs : [];

  const manOps = parseJsonSafe<any[]>(man?.operations_json, []);
  const manAudio = parseJsonSafe<Record<string, any>>(man?.audio_plan_json, {});
  const dagNodesRaw = parseJsonSafe<any[]>(latestGraph?.nodes_json, []);

  const isActiveApproved =
    Boolean(man && apr) &&
    apr?.approval_status === 'approved' &&
    apr?.manifest_id === man?.id &&
    apr?.manifest_hash === man?.manifest_hash &&
    sbRow?.approved_revision_id === man?.storyboard_revision_id &&
    sbRow?.current_revision_id === man?.storyboard_revision_id;

  const ws: EditExecutionPayload['workerStatus'] =
    params.existingWorkerStatus ??
    (params.editController as any).workerStatus ?? {
      workerEnabled: false,
      cloudConfigured: false,
      ffmpegAvailable: false,
      message: 'Render worker status unavailable.',
    };

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-execution-${params.projectId}`,
    type: 'edit_execution',
    revision: Math.max(1, params.revision),
    status: !isActiveApproved || !ws.workerEnabled ? 'needs_input' : 'ready',
    title: `Deterministic Edit Execution · ${String(params.projectTitle || 'Edit Project').slice(0, 100)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      workerStatus: ws,
      approvedManifest:
        isActiveApproved && man && apr
          ? {
              manifestId: String(man.id),
              approvalId: String(apr.id),
              manifestHash: String(man.manifest_hash || ''),
              storyboardHash: String(apr.storyboard_hash || ''),
              revisionNumber:
                sbRev?.id === man.storyboard_revision_id
                  ? Math.max(1, Number(sbRev.revision_number ?? 1))
                  : null,
              aspectRatio: String(man.aspect_ratio || '9:16').slice(0, 16),
              resolution: String(man.resolution || '720x1280').slice(0, 32),
              operationsCount: Array.isArray(manOps) ? manOps.length : 0,
              hasMusicStem: Boolean(manAudio?.musicAssetId),
              hasVoiceoverStem: Boolean(manAudio?.voiceoverAssetId),
            }
          : null,
      dagNodes: (() => {
        const cacheEntries: any[] = Array.isArray((params.editController as any).cacheStatus?.entries)
          ? (params.editController as any).cacheStatus.entries
          : [];
        const warmSet = new Set(cacheEntries.map((e: any) => `${String(e.node_type)}:${String(e.input_fingerprint)}`));
        return (Array.isArray(dagNodesRaw) ? dagNodesRaw : []).slice(0, 36).map((n: any) => {
          const nType = String(n.type || 'node').slice(0, 60);
          const nFp = String(n.inputFingerprint || '').slice(0, 128);
          const isWarm = warmSet.has(`${nType}:${nFp}`);
          return {
            id: String(n.id || ''),
            type: nType,
            shotId: n.shotId ? String(n.shotId) : null,
            dependencyIds: Array.isArray(n.dependencyIds) ? n.dependencyIds.slice(0, 36).map(String) : undefined,
            inputFingerprint: nFp,
            state: String(n.state || (isWarm ? 'cached' : 'pending')).slice(0, 40),
            cacheHit: typeof n.cacheHit === 'boolean' ? n.cacheHit : isWarm,
          };
        });
      })(),
      cacheSummary: (() => {
        const cacheEntries: any[] = Array.isArray((params.editController as any).cacheStatus?.entries)
          ? (params.editController as any).cacheStatus.entries
          : [];
        const warmSet = new Set(cacheEntries.map((e: any) => `${String(e.node_type)}:${String(e.input_fingerprint)}`));
        const nodes = (Array.isArray(dagNodesRaw) ? dagNodesRaw : []).slice(0, 36);
        const warmNodes = nodes.filter((n: any) => Boolean(n.cacheHit) || warmSet.has(`${String(n.type)}:${String(n.inputFingerprint)}`));
        return {
          totalCachedEntries: Number((params.editController as any).cacheStatus?.totalCachedEntries ?? cacheEntries.length),
          warmDagNodesCount: warmNodes.length,
          shotsCachedCount: warmNodes.filter((n: any) => n.type === 'extract_trim_shot').length,
          composeCached: warmNodes.some((n: any) => n.type === 'compose_video'),
          audioCached: warmNodes.some((n: any) => n.type === 'audio_mix'),
          estimatedSavingsPct: nodes.length > 0 ? Math.round((warmNodes.length / nodes.length) * 100) : 0,
        };
      })(),
      jobs: jobRows.slice(0, 10).map((j: any) => {
        const cached = parseJsonSafe<any[]>(j.cached_node_ids_json, []);
        const processed = parseJsonSafe<any[]>(j.affected_node_ids_json, []);
        return {
          id: String(j.id),
          jobKind: String(j.job_kind || 'full_edit').slice(0, 40),
          status: String(j.status || 'queued').slice(0, 40),
          progressPct: Math.max(0, Math.min(100, Number(j.progress_pct ?? 0))),
          currentStage: String(j.current_stage || j.status || 'queued').slice(0, 60),
          repairAttempts: Math.max(0, Number(j.repair_attempts ?? 0)),
          cachedNodesCount: Array.isArray(cached) ? cached.length : 0,
          processedNodesCount: Array.isArray(processed) ? processed.length : 0,
          outputDurationSec: typeof j.output_duration_sec === 'number' ? Number(j.output_duration_sec) : null,
          downloadUrl: j.downloadUrl ? String(j.downloadUrl).slice(0, 500) : null,
          errorMessage: j.error_message ? String(j.error_message).slice(0, 400) : null,
          createdAt: j.created_at ? String(j.created_at).slice(0, 64) : undefined,
        };
      }),
      actions:
        isActiveApproved && man && apr
          ? [
              {
                actionId: 'execute_edit_job',
                label: 'Execute Approved Edit Manifest',
                params: {
                  projectId: params.projectId,
                  manifestId: String(man.id),
                  approvalId: String(apr.id),
                },
                disabled: !ws.workerEnabled,
                variant: 'primary',
              },
            ]
          : undefined,
    },
  };
}

export function buildEditQaPreviewArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  existingOriginalSources?: EditQaPreviewPayload['originalSources'];
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_qa_preview', EditQaPreviewPayload> {
  const sbRev = params.editController.activeStoryboardRev ?? params.editController.sbData?.revisions?.[0] ?? null;
  const man = params.editController.sbData?.latestManifest ?? null;
  const apr = params.editController.sbData?.latestApproval ?? null;
  const jobRows = Array.isArray(params.editController.jobs) ? params.editController.jobs : [];
  const latestJobRow = jobRows[0] ?? null;

  const techRaw = parseJsonSafe<Record<string, any>>(latestJobRow?.technical_qa_json ?? latestJobRow?.technicalQa, {});
  const edRaw = parseJsonSafe<Record<string, any>>(latestJobRow?.editorial_qa_json ?? latestJobRow?.editorialQa, {});

  const verdictRaw = String(
    edRaw?.verdictState ||
      (latestJobRow?.status === 'verified_draft' ? 'PASS' : latestJobRow?.status === 'failed' ? 'FAIL' : 'NEEDS_REVIEW'),
  );
  const verdictState: 'PASS' | 'PASS_WITH_WARNINGS' | 'NEEDS_REVIEW' | 'FAIL' | 'BLOCKED' =
    verdictRaw === 'PASS' ||
    verdictRaw === 'PASS_WITH_WARNINGS' ||
    verdictRaw === 'FAIL' ||
    verdictRaw === 'BLOCKED'
      ? verdictRaw
      : 'NEEDS_REVIEW';

  const isVerifiedDraft = Boolean(
    latestJobRow &&
      latestJobRow.status === 'verified_draft' &&
      Boolean(latestJobRow.qa_passed) &&
      verdictState !== 'FAIL' &&
      verdictState !== 'BLOCKED',
  );

  const techChecksObj = (techRaw?.checks && typeof techRaw.checks === 'object' ? techRaw.checks : {}) as Record<string, boolean>;
  const mappedTechChecks = Object.entries(techChecksObj).slice(0, 16).map(([k, v]) => ({
    key: String(k).slice(0, 60),
    label: String(k).replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim().slice(0, 140),
    pass: Boolean(v),
    detail: Boolean(v) ? 'Passed strict media probe' : 'Failed strict check',
  }));

  const manOps = parseJsonSafe<any[]>(man?.operations_json, []);
  const sceneMarkers: EditQaPreviewPayload['sceneMarkers'] = (Array.isArray(manOps) ? manOps : [])
    .slice(0, 40)
    .map((op: any, idx: number) => ({
      shotId: String(op.shotId || `shot-${idx + 1}`),
      order: idx + 1,
      title: `Shot ${idx + 1}`,
      startSec: Math.max(0, Number(op.timelineStartSec ?? 0)),
      endSec: Math.max(0.1, Number(op.timelineEndSec ?? 0)),
    }));

  const origSources =
    (Array.isArray((params.editController as any).originalSources) && (params.editController as any).originalSources.length > 0
      ? (params.editController as any).originalSources
      : params.existingOriginalSources) || [];

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-qa-preview-${params.projectId}`,
    type: 'edit_qa_preview',
    revision: Math.max(1, params.revision),
    status: !latestJobRow || !isVerifiedDraft ? 'needs_input' : 'ready',
    title: isVerifiedDraft
      ? `VERIFIED_DRAFT Preview & QA · ${String(params.projectTitle || 'Edit').slice(0, 80)}`
      : latestJobRow
        ? `QA Gate Blocked (${verdictState}) · Diagnostic Report`
        : `QA & Verified Preview · ${String(params.projectTitle || 'Edit').slice(0, 80)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      latestJob: latestJobRow
        ? {
            id: String(latestJobRow.id),
            jobKind: String(latestJobRow.job_kind || 'full_edit').slice(0, 40),
            status: String(latestJobRow.status || 'queued').slice(0, 40),
            isVerifiedDraft,
            isDiagnosticPreviewOnly: !isVerifiedDraft,
            qaPassed: Boolean(latestJobRow.qa_passed),
            verdictState,
            repairAttempts: Math.max(0, Number(latestJobRow.repair_attempts ?? 0)),
            progressPct: Math.max(0, Math.min(100, Number(latestJobRow.progress_pct ?? 0))),
            currentStage: String(latestJobRow.current_stage || latestJobRow.status || 'queued').slice(0, 60),
            outputDurationSec: typeof latestJobRow.output_duration_sec === 'number' ? Number(latestJobRow.output_duration_sec) : null,
            outputChecksum: latestJobRow.output_checksum ? String(latestJobRow.output_checksum).slice(0, 128) : null,
            downloadUrl: isVerifiedDraft && latestJobRow.downloadUrl ? String(latestJobRow.downloadUrl).slice(0, 500) : null,
            errorMessage: latestJobRow.error_message ? String(latestJobRow.error_message).slice(0, 400) : null,
            userAccepted: Boolean(edRaw?.userAccepted),
            acceptedAt: edRaw?.acceptedAt ? String(edRaw.acceptedAt).slice(0, 64) : null,
            acceptedNote: edRaw?.acceptedNote ? String(edRaw.acceptedNote).slice(0, 400) : null,
            createdAt: latestJobRow.created_at ? String(latestJobRow.created_at).slice(0, 64) : undefined,
          }
        : null,
      technicalQa: latestJobRow
        ? {
            pass: Boolean(techRaw?.pass),
            durationSec: typeof techRaw?.durationSec === 'number' ? Number(techRaw.durationSec) : null,
            width: typeof techRaw?.width === 'number' ? Math.round(techRaw.width) : null,
            height: typeof techRaw?.height === 'number' ? Math.round(techRaw.height) : null,
            videoCodec: techRaw?.videoCodec ? String(techRaw.videoCodec).slice(0, 48) : null,
            audioCodec: techRaw?.audioCodec ? String(techRaw.audioCodec).slice(0, 48) : null,
            integratedLoudness: typeof techRaw?.integratedLoudness === 'number' ? Number(techRaw.integratedLoudness) : null,
            truePeak: typeof techRaw?.truePeak === 'number' ? Number(techRaw.truePeak) : null,
            freezeCount: Array.isArray(techRaw?.freezeIntervals) ? techRaw.freezeIntervals.length : 0,
            blackCount: Array.isArray(techRaw?.blackIntervals) ? techRaw.blackIntervals.length : Number(edRaw?.blackIntervalsCount ?? 0),
            longSilenceCount: Array.isArray(techRaw?.silenceIntervals) ? techRaw.silenceIntervals.length : Number(edRaw?.longSilenceCount ?? 0),
            checks: mappedTechChecks,
            failures: (Array.isArray(techRaw?.failures) ? techRaw.failures : []).slice(0, 12).map((f) => String(f).slice(0, 320)),
          }
        : null,
      editorialQa: latestJobRow
        ? {
            passed: Boolean(edRaw?.passed),
            verdictState,
            checks: (Array.isArray(edRaw?.checks) ? edRaw.checks : []).slice(0, 16).map((c: any) => ({
              name: String(c?.name || 'check').slice(0, 80),
              pass: Boolean(c?.pass),
              detail: String(c?.detail || '').slice(0, 260),
            })),
            warnings: (Array.isArray(edRaw?.warnings) ? edRaw.warnings : []).slice(0, 12).map((w) => String(w).slice(0, 320)),
            repairSuggestion: edRaw?.repairSuggestion ? String(edRaw.repairSuggestion).slice(0, 320) : null,
          }
        : null,
      diagnosticVsVerifiedNote:
        'Only rendered MP4 outputs passing every mandatory Technical QA (codec, resolution, duration, loudness/true peak, black/freeze bounds) and Editorial QA check are promoted to VERIFIED_DRAFT. Diagnostic previews or failed runs cannot be exported.',
      sceneMarkers,
      originalSources: origSources.slice(0, 12),
      manifestInfo: man
        ? {
            manifestId: String(man.id),
            approvalId: apr?.id ? String(apr.id) : null,
            manifestHash: String(man.manifest_hash || ''),
            revisionNumber:
              sbRev?.id === man.storyboard_revision_id
                ? Math.max(1, Number(sbRev.revision_number ?? 1))
                : null,
            storyboardHash: String(apr?.storyboard_hash || ''),
            aspectRatio: String(man.aspect_ratio || '9:16').slice(0, 16),
            resolution: String(man.resolution || '720x1280').slice(0, 32),
          }
        : null,
      actions: isVerifiedDraft
        ? [
            {
              actionId: 'accept_verified_draft',
              label: edRaw?.userAccepted ? 'Draft Accepted' : 'Accept Verified Draft',
              params: { projectId: params.projectId, jobId: String(latestJobRow.id) },
              disabled: Boolean(edRaw?.userAccepted),
              variant: 'primary',
            },
          ]
        : undefined,
    },
  };
}

export function buildEditTimelineProposalsArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  activeSelection?: EditTimelineProposalsPayload['activeSelection'];
  existingWorkerEnabled?: boolean;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_timeline_proposals', EditTimelineProposalsPayload> {
  const tlData = (params.editController as any).tlData ?? {};
  const tlRow = tlData?.timeline ?? null;
  const tlRevs: any[] = Array.isArray(tlData?.revisions) ? tlData.revisions : [];
  const tlProps: any[] = Array.isArray(tlData?.proposals) ? tlData.proposals : [];

  const latestTlRev =
    tlRevs.find((r: any) => tlRow?.current_revision_id && String(r.id) === String(tlRow.current_revision_id)) ??
    tlRevs[0] ??
    null;
  const legacyTl = parseJsonSafe<Record<string, any>>(latestTlRev?.timeline_json ?? latestTlRev?.timelineData, {});
  const rawTracks = parseJsonSafe<any[]>(latestTlRev?.tracks_json ?? legacyTl?.tracks, []);
  const rawClips = parseJsonSafe<any[]>(latestTlRev?.clips_json ?? legacyTl?.clips, []);
  const rawCaptions = parseJsonSafe<any[]>(latestTlRev?.captions_json ?? legacyTl?.captions, []);
  const captionByShot = new Map<string, string>();
  for (const ca of Array.isArray(rawCaptions) ? rawCaptions : []) {
    const sid = ca?.shotId ? String(ca.shotId) : ca?.clipId ? String(ca.clipId) : '';
    if (sid && !captionByShot.has(sid)) captionByShot.set(sid, String(ca?.text || ''));
  }

  const curRevId = tlRow?.current_revision_id
    ? String(tlRow.current_revision_id)
    : latestTlRev?.id
      ? String(latestTlRev.id)
      : null;
  const curRevNum = Math.max(1, Number(latestTlRev?.revision_number ?? 1));
  const canUndo = Boolean(latestTlRev?.parent_revision_id);
  const canRedo = Boolean(
    latestTlRev?.edit_source === 'undo' ||
      (curRevId && tlRevs.some((r: any) => String(r.parent_revision_id || '') === curRevId)),
  );
  const workerEnabled = Boolean(
    (params.editController as any).workerStatus?.workerEnabled ?? params.existingWorkerEnabled,
  );

  const mappedClips: NonNullable<EditTimelineProposalsPayload['timeline']>['clips'] = (
    Array.isArray(rawClips) ? rawClips : []
  )
    .slice(0, 60)
    .map((c: any, idx: number) => {
      const cId = String(c.id || c.clipId || `clip-${idx + 1}`);
      const startSec =
        typeof c.timelineStartMs === 'number'
          ? Math.max(0, c.timelineStartMs / 1000)
          : Math.max(0, Number(c.timelineStartSec ?? c.startSec ?? 0));
      const endSec =
        typeof c.timelineEndMs === 'number'
          ? Math.max(startSec + 0.1, c.timelineEndMs / 1000)
          : Math.max(startSec + 0.1, Number(c.timelineEndSec ?? c.endSec ?? startSec + 2));
      const speed = Math.max(0.5, Math.min(2.0, Number(c.speedFactor ?? 1)));
      const trVal =
        c.transition === 'crossfade' || c.transition === 'slide' || c.transition === 'wipe' ? c.transition : 'cut';
      const camVal =
        c.cameraMotion === 'zoom_in' ||
        c.cameraMotion === 'zoom_out' ||
        c.cameraMotion === 'pan_left' ||
        c.cameraMotion === 'pan_right'
          ? c.cameraMotion
          : 'static';
      return {
        clipId: cId,
        shotId: c.shotId ? String(c.shotId) : cId,
        sceneId: c.sceneId ? String(c.sceneId) : null,
        title: String(c.label || c.title || `Shot ${c.shotOrder ?? idx + 1}`).slice(0, 200),
        assetId: String(c.assetId || ''),
        mediaRole: String(c.mediaRole || 'raw_footage').slice(0, 40),
        inSec: Math.max(0, Number(c.inSec ?? 0)),
        outSec: Math.max(0.1, Number(c.outSec ?? endSec - startSec)),
        timelineStartSec: Number(startSec.toFixed(3)),
        timelineEndSec: Number(endSec.toFixed(3)),
        speedFactor: speed,
        transition: trVal,
        cameraMotion: camVal,
        audioGainDb: Math.max(-48, Math.min(24, Number(c.audioGainDb ?? 0))),
        brollOverlayAssetId: c.brollOverlayAssetId ? String(c.brollOverlayAssetId) : null,
        captionText: String(c.captionText ?? captionByShot.get(cId) ?? '').slice(0, 320),
        locked: Boolean(c.locked),
      };
    });

  const allClipTrimNodes = mappedClips.map((c) => `node_trim_${c.clipId}`);
  const mappedProposals: EditTimelineProposalsPayload['proposals'] = tlProps.slice(0, 20).map((p: any) => {
    const ops = parseJsonSafe<any[]>(p.operations_json, []);
    const selCtx = parseJsonSafe<Record<string, any>>(p.target_selection_json ?? p.selection_context_json, {});
    const aff = parseJsonSafe<any[]>(p.estimated_affected_nodes_json ?? p.affected_node_ids_json, []);
    const warns = parseJsonSafe<any[]>(p.conflict_warnings_json, []);
    const rawStatus = String(p.status || 'proposed');
    const status: 'proposed' | 'pending' | 'applied' | 'rejected' | 'superseded' | 'reverted' =
      rawStatus === 'applied' ||
      rawStatus === 'rejected' ||
      rawStatus === 'superseded' ||
      rawStatus === 'pending' ||
      rawStatus === 'reverted'
        ? rawStatus
        : 'proposed';
    const targetClipIds = Array.from(
      new Set(
        ops.map((o: any) => (o?.clipId ? String(o.clipId) : o?.targetClipId ? String(o.targetClipId) : '')).filter(Boolean),
      ),
    ).slice(0, 40);
    const affectedNodeIds = (Array.isArray(aff) ? aff : []).slice(0, 40).map(String);
    const affSet = new Set(affectedNodeIds);
    const explicitPres = parseJsonSafe<any[]>(p.preserved_node_ids_json, []);
    const preservedNodeIds =
      Array.isArray(explicitPres) && explicitPres.length > 0
        ? explicitPres.slice(0, 60).map(String)
        : allClipTrimNodes.filter((nId) => !affSet.has(nId)).slice(0, 60);

    const parts: string[] = [];
    if (Array.isArray(selCtx?.clipIds) && selCtx.clipIds.length > 0) parts.push(`${selCtx.clipIds.length} clip(s)`);
    if (Array.isArray(selCtx?.sceneIds) && selCtx.sceneIds.length > 0) parts.push(`${selCtx.sceneIds.length} scene(s)`);
    if (Array.isArray(selCtx?.trackIds) && selCtx.trackIds.length > 0) parts.push(`track ${selCtx.trackIds.join(', ')}`);
    const trStart = selCtx?.timeRangeSec?.start ?? selCtx?.timeRangeSec?.startSec;
    const trEnd = selCtx?.timeRangeSec?.end ?? selCtx?.timeRangeSec?.endSec;
    if (typeof trStart === 'number' && typeof trEnd === 'number') {
      parts.push(`${Number(trStart).toFixed(1)}s-${Number(trEnd).toFixed(1)}s`);
    }
    const opTypes = Array.from(
      new Set((Array.isArray(ops) ? ops : []).map((o: any) => String(o?.type || '').replace(/_/g, ' ')).filter(Boolean)),
    );
    const fallbackSummary =
      opTypes.length > 0
        ? `${opTypes.join(', ')} on ${targetClipIds.length || mappedClips.length} clip(s)`
        : String(p.instruction || p.instruction_text || 'Timeline proposal');

    return {
      id: String(p.id),
      status,
      instruction: String(p.instruction || p.instruction_text || '').slice(0, 600),
      summary: String(p.summary || p.change_summary || fallbackSummary).slice(0, 400),
      selectionSummary: parts.length > 0 ? parts.join(' · ').slice(0, 240) : null,
      operationsCount: Array.isArray(ops) ? ops.length : 0,
      affectedNodeIds,
      preservedNodeIds,
      targetClipIds,
      warnings: (Array.isArray(warns) ? warns : []).slice(0, 8).map((w) => String(w).slice(0, 280)),
      createdAt: p.created_at ? String(p.created_at).slice(0, 64) : undefined,
    };
  });

  const tlDurationSec =
    typeof tlRow?.duration_ms === 'number'
      ? Math.max(0, tlRow.duration_ms / 1000)
      : Math.max(
          0,
          Number(
            legacyTl?.totalDurationSec ??
              mappedClips.reduce((m, c) => Math.max(m, c.timelineEndSec), 0),
          ),
        );

  const tlActions: EditTimelineProposalsPayload['actions'] = [];
  if (tlRow?.id) {
    if (canUndo) {
      tlActions.push({
        actionId: 'undo_timeline_revision',
        label: 'Undo Last Edit',
        params: { projectId: params.projectId, timelineId: String(tlRow.id) },
        variant: 'secondary',
      });
    }
    if (canRedo) {
      tlActions.push({
        actionId: 'redo_timeline_revision',
        label: 'Redo Edit',
        params: { projectId: params.projectId, timelineId: String(tlRow.id) },
        variant: 'secondary',
      });
    }
  }

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-tl-proposals-${params.projectId}`,
    type: 'edit_timeline_proposals',
    revision: Math.max(1, params.revision),
    status: mappedProposals.some((p) => p.status === 'proposed' || p.status === 'pending') ? 'needs_input' : 'ready',
    title: `Post-Render Timeline & Reversible Edits · ${String(params.projectTitle || 'Edit Project').slice(0, 90)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      timeline: tlRow
        ? {
            id: String(tlRow.id),
            aspectRatio: String(tlRow.aspect_ratio || legacyTl?.aspectRatio || '9:16').slice(0, 16),
            resolution: String(tlRow.resolution || legacyTl?.resolution || '720x1280').slice(0, 32),
            fps: Math.max(1, Math.min(120, Number(tlRow.fps ?? legacyTl?.fps ?? 30))),
            totalDurationSec: Number(tlDurationSec.toFixed(3)),
            currentRevisionId: curRevId,
            revisionNumber: curRevNum,
            tracks: ((Array.isArray(rawTracks) && rawTracks.length > 0)
              ? rawTracks
              : [
                  { id: 'trk_v1_main', category: 'video', name: 'V1 Main Edit' },
                  { id: 'trk_v2_broll', category: 'video', name: 'V2 B-Roll Overlay' },
                  { id: 'trk_a1_speech', category: 'audio', name: 'A1 Speech & Mix' },
                  { id: 'trk_t1_captions', category: 'text', name: 'T1 Captions' },
                ]
            )
              .slice(0, 12)
              .map((t: any, i: number) => ({
                id: String(t.id || `trk_${i + 1}`).slice(0, 80),
                kind: String(t.kind || t.category || 'video').slice(0, 40),
                label: String(t.label || t.name || `Track ${i + 1}`).slice(0, 120),
              })),
            clips: mappedClips,
          }
        : null,
      activeSelection: params.activeSelection ?? null,
      proposals: mappedProposals,
      revisions: tlRevs.slice(0, 20).map((r: any) => ({
        id: String(r.id),
        revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
        editSource: String(r.edit_source || 'initial_render').slice(0, 40),
        changeSummary: String(r.summary || r.change_summary || '').slice(0, 240),
        parentRevisionId: r.parent_revision_id ? String(r.parent_revision_id) : null,
        createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
      })),
      canUndo,
      canRedo,
      workerEnabled,
      actions: tlActions.length > 0 ? tlActions : undefined,
    },
  };
}

export function buildEditIntelligenceArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_intelligence', EditIntelligencePayload> {
  const intel = (params.editController as any).intelligenceData ?? {};
  const sbHier = params.editController.storyboardHierarchy ?? {};
  const shots: any[] = Array.isArray((sbHier as any)?.sequences)
    ? (sbHier as any).sequences.flatMap((sq: any) =>
        (Array.isArray(sq.scenes) ? sq.scenes : []).flatMap((sc: any) => (Array.isArray(sc.shots) ? sc.shots : [])),
      )
    : [];
  const firstShot = shots[0] ?? null;
  const rawRf = String(firstShot?.reframeMode || 'letterbox');
  const activeReframeMode: EditIntelligencePayload['activeReframeMode'] =
    rawRf === 'smart_crop_center' || rawRf === 'subject_left' || rawRf === 'subject_right' ? rawRf : 'letterbox';
  const rawFx = String(firstShot?.effectPreset || 'none');
  const activeEffectPreset: EditIntelligencePayload['activeEffectPreset'] =
    rawFx === 'cinematic_warm' || rawFx === 'cool_contrast' || rawFx === 'soft_glow' || rawFx === 'film_grain'
      ? rawFx
      : 'none';

  const ba = intel?.beatAnalysis ?? {
    available: false,
    bpm: null,
    confidence: 0,
    beatsSec: [],
    reason: 'Refresh intelligence or upload audio/video to analyze real rhythm beats.',
  };

  const pacingIssues: EditIntelligencePayload['pacingIssues'] = (
    Array.isArray(intel?.pacingIssues) ? intel.pacingIssues : []
  ).slice(0, 12);

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-intelligence-${params.projectId}`,
    type: 'edit_intelligence',
    revision: Math.max(1, params.revision),
    status: pacingIssues.some((p) => p.severity === 'warning') ? 'needs_input' : 'ready',
    title: `Edit Intelligence · ${String(params.projectTitle || 'Edit Project').slice(0, 100)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      takeGroups: (Array.isArray(intel?.takeGroups) ? intel.takeGroups : []).slice(0, 8),
      unusedRecommendations: (Array.isArray(intel?.unusedRecommendations) ? intel.unusedRecommendations : []).slice(0, 10),
      pacingIssues,
      beatAnalysis: {
        available: Boolean(ba.available),
        bpm: typeof ba.bpm === 'number' ? ba.bpm : null,
        confidence: Math.max(0, Math.min(1, Number(ba.confidence ?? 0))),
        beatsSec: Array.isArray(ba.beatsSec) ? ba.beatsSec.slice(0, 120).map(Number) : [],
        sourceAssetId: ba.sourceAssetId ? String(ba.sourceAssetId) : null,
        sourceName: ba.sourceName ? String(ba.sourceName).slice(0, 200) : null,
        reason: ba.reason ? String(ba.reason).slice(0, 240) : undefined,
      },
      shortsCandidates: (Array.isArray(intel?.shortsCandidates) ? intel.shortsCandidates : []).slice(0, 8),
      activeReframeMode,
      activeEffectPreset,
      hasStoryboard: shots.length > 0,
    },
  };
}

const DEFAULT_CLIENT_PLATFORMS: EditExportsPayload['platforms'] = [
  { platform: 'youtube', configVersion: '2026.1', aspectRatio: '16:9', resolution: '1920x1080', maxDurationSec: 43200, cropStrategy: 'smart_center', safeZoneLabel: 'Top 5% · Bottom 8%' },
  { platform: 'youtube_shorts', configVersion: '2026.1', aspectRatio: '9:16', resolution: '1080x1920', maxDurationSec: 180, cropStrategy: 'smart_center', safeZoneLabel: 'Top 12% · Bottom 22%' },
  { platform: 'instagram_reels', configVersion: '2026.1', aspectRatio: '9:16', resolution: '1080x1920', maxDurationSec: 90, cropStrategy: 'smart_center', safeZoneLabel: 'Top 14% · Bottom 24%' },
  { platform: 'tiktok', configVersion: '2026.1', aspectRatio: '9:16', resolution: '1080x1920', maxDurationSec: 600, cropStrategy: 'smart_center', safeZoneLabel: 'Top 12% · Bottom 24%' },
  { platform: 'facebook', configVersion: '2026.1', aspectRatio: '1:1', resolution: '1080x1080', maxDurationSec: 240, cropStrategy: 'smart_center', safeZoneLabel: 'Top 8% · Bottom 12%' },
  { platform: 'linkedin', configVersion: '2026.1', aspectRatio: '16:9', resolution: '1920x1080', maxDurationSec: 600, cropStrategy: 'smart_center', safeZoneLabel: 'Top 6% · Bottom 10%' },
  { platform: 'pinterest', configVersion: '2026.1', aspectRatio: '9:16', resolution: '1080x1920', maxDurationSec: 900, cropStrategy: 'smart_center', safeZoneLabel: 'Top 10% · Bottom 16%' },
  { platform: 'snapchat', configVersion: '2026.1', aspectRatio: '9:16', resolution: '1080x1920', maxDurationSec: 180, cropStrategy: 'smart_center', safeZoneLabel: 'Top 14% · Bottom 18%' },
  { platform: 'x', configVersion: '2026.1', aspectRatio: '16:9', resolution: '1280x720', maxDurationSec: 140, cropStrategy: 'smart_center', safeZoneLabel: 'Top 6% · Bottom 10%' },
];

export function buildEditExportsArtifactFromController(params: {
  projectId: string;
  projectTitle: string;
  editController: EditWorkspaceController;
  revision: number;
  existingId?: string;
  defaultOpen?: boolean;
}): GenerativeArtifactEnvelope<'edit_exports', EditExportsPayload> {
  const rel = (params.editController as any).reliabilityData ?? {};
  const ws = params.editController.workerStatus ?? {
    workerEnabled: false,
    cloudConfigured: false,
    ffmpegAvailable: false,
    message: 'Render worker disabled.',
  };
  const jobRows: any[] = Array.isArray(params.editController.jobs) ? params.editController.jobs : [];
  const latestFailed = jobRows.find((j) => String(j.status) === 'failed') ?? null;
  const latestActive =
    jobRows.find((j) =>
      ['validating', 'preparing', 'processing_nodes', 'composing', 'mastering', 'qa_checking', 'uploading'].includes(
        String(j.status),
      ),
    ) ?? null;
  const verifiedDraftReady = jobRows.some(
    (j) => String(j.status) === 'verified_draft' && Boolean(j.qa_passed) && Boolean(j.output_checksum),
  );
  const expRows: any[] = Array.isArray(params.editController.exportsData?.exports)
    ? params.editController.exportsData.exports
    : [];
  const apiPlatforms: any[] = Array.isArray(params.editController.exportsData?.platforms)
    ? params.editController.exportsData.platforms
    : [];
  const audit = rel?.audit ?? {
    readyForProductionExport: verifiedDraftReady && Boolean(ws.workerEnabled) && Boolean(ws.ffmpegAvailable),
    tenantIsolationVerified: true,
    rightsConfirmedAll: true,
    approvedManifestActive: Boolean(params.editController.sbData?.latestApproval?.approval_status === 'approved'),
    verifiedDraftReady,
    workerConfigured: Boolean(ws.workerEnabled),
    ffmpegAvailable: Boolean(ws.ffmpegAvailable),
    staleJobsCount: 0,
    failedJobsCount: jobRows.filter((j) => String(j.status) === 'failed').length,
    completedExportsCount: expRows.filter((e) => String(e.status) === 'completed').length,
    blockers: verifiedDraftReady ? [] : ['Verified draft render required before export.'],
    warnings: [],
  };

  return {
    schemaVersion: 1,
    id: params.existingId || `gen-edit-exports-${params.projectId}`,
    type: 'edit_exports',
    revision: Math.max(1, params.revision),
    status: !audit.readyForProductionExport || Number(audit.staleJobsCount ?? 0) > 0 ? 'needs_input' : 'ready',
    title: `Platform Exports & Production Readiness · ${String(params.projectTitle || 'Edit Project').slice(0, 85)}`,
    defaultOpen: params.defaultOpen ?? true,
    updatedAt: new Date().toISOString(),
    payload: {
      projectId: params.projectId,
      projectTitle: String(params.projectTitle || 'Edit Project').slice(0, 160),
      readiness: {
        readyForProductionExport: Boolean(audit.readyForProductionExport),
        tenantIsolationVerified: Boolean(audit.tenantIsolationVerified ?? true),
        rightsConfirmedAll: Boolean(audit.rightsConfirmedAll),
        approvedManifestActive: Boolean(audit.approvedManifestActive),
        verifiedDraftReady: Boolean(audit.verifiedDraftReady),
        workerConfigured: Boolean(audit.workerConfigured),
        ffmpegAvailable: Boolean(audit.ffmpegAvailable),
        staleJobsCount: Math.max(0, Number(audit.staleJobsCount ?? 0)),
        failedJobsCount: Math.max(0, Number(audit.failedJobsCount ?? 0)),
        completedExportsCount: Math.max(0, Number(audit.completedExportsCount ?? 0)),
        blockers: (Array.isArray(audit.blockers) ? audit.blockers : []).slice(0, 12).map((b: any) => String(b).slice(0, 260)),
        warnings: (Array.isArray(audit.warnings) ? audit.warnings : []).slice(0, 12).map((w: any) => String(w).slice(0, 260)),
      },
      latestFailedJobId: latestFailed?.id ? String(latestFailed.id) : null,
      latestActiveJobId: latestActive?.id ? String(latestActive.id) : null,
      platforms:
        apiPlatforms.length > 0
          ? apiPlatforms.slice(0, 12).map((p: any) => ({
              platform: p.platform,
              configVersion: String(p.configVersion || '2026.1').slice(0, 32),
              aspectRatio: String(p.aspectRatio || '9:16').slice(0, 16),
              resolution: String(p.resolution || '1080x1920').slice(0, 32),
              maxDurationSec: Math.max(1, Number(p.maxDurationSec ?? 180)),
              cropStrategy: p.cropStrategy === 'scale_pad' ? 'scale_pad' : 'smart_center',
              safeZoneLabel: p.titleSafeZone
                ? `Top ${p.titleSafeZone.topPct}% · Bottom ${p.titleSafeZone.bottomPct}%`
                : 'Title & caption safe zone enforced',
            }))
          : DEFAULT_CLIENT_PLATFORMS,
      exports: expRows.slice(0, 30).map((ex: any) => {
        const qaObj = parseJsonSafe<Record<string, any>>(ex.qa_report_json, {});
        return {
          id: String(ex.id),
          platform: String(ex.platform || 'youtube').slice(0, 40),
          configVersion: String(ex.config_version || '2026.1').slice(0, 32),
          aspectRatio: String(ex.aspect_ratio || '9:16').slice(0, 16),
          resolution: String(ex.resolution || '1080x1920').slice(0, 32),
          cropStrategy: String(ex.crop_strategy || 'smart_center').slice(0, 32),
          status: String(ex.status || 'processing').slice(0, 40),
          outputChecksum: ex.output_checksum ? String(ex.output_checksum).slice(0, 128) : null,
          downloadUrl: ex.status === 'completed' && ex.downloadUrl ? String(ex.downloadUrl).slice(0, 500) : null,
          errorMessage: ex.error_message ? String(ex.error_message).slice(0, 360) : null,
          qaPassed: Boolean(qaObj?.pass || ex.status === 'completed'),
          createdAt: ex.created_at ? String(ex.created_at).slice(0, 64) : undefined,
        };
      }),
    },
  };
}
