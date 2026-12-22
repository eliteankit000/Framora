import { parseJsonSafe } from '../../../lib/api';
import type {
  AspectRatio,
  WorkflowStageStatus,
  WorkspacePanelId,
} from '../../types';
import type { CreateWorkspaceController } from './useCreateWorkspace';
import type { EditWorkspaceController } from './useEditWorkspace';
import type { StyleFoundryController } from '../foundry/useStyleFoundryController';

export type TimelineTrackCategory =
  | 'video'
  | 'audio'
  | 'voiceover'
  | 'music'
  | 'text'
  | 'effects'
  | 'transitions';

export interface NormalizedClip {
  id: string;
  trackId: string;
  category: TimelineTrackCategory;
  label: string;
  startSec: number;
  endSec: number;
  audioUrl?: string | null;
  isMuted?: boolean;
  isLocked?: boolean;
  rawClip?: any;
  metadata?: Record<string, unknown>;
}

export interface NormalizedTrack {
  id: string;
  category: TimelineTrackCategory;
  name: string;
  order: number;
  isMuted: boolean;
  isLocked?: boolean;
  isVisible: boolean;
  canToggleMute: boolean;
  isEditable: boolean;
  readOnlyReason?: string;
  clips: NormalizedClip[];
}

export interface NormalizedTimelineData {
  mode: WorkspacePanelId;
  totalDurationSec: number;
  aspectRatio: AspectRatio;
  timelineId?: string | null;
  hasRealTimelineRecord: boolean;
  canInitializeTimeline: boolean;
  tracks: NormalizedTrack[];
  mediaSource: {
    kind: 'video' | 'storyboard' | 'empty';
    videoUrl?: string | null;
    posterUrl?: string | null;
    storyboardImageUrl?: string | null;
    statusLabel: string;
    detailText?: string;
    isFlattened?: boolean;
    aspectRatio: AspectRatio;
    resolutionLabel?: string;
  };
  storyboardScenes: Array<{
    id: string;
    title: string;
    startSec: number;
    endSec: number;
    narration?: string;
    visualPrompt?: string;
  }>;
}

export interface WorkflowStageItem {
  id: string;
  label: string;
  testId: string;
  status: WorkflowStageStatus;
  detail?: string;
}

const TRACK_CATEGORY_ORDER: Record<TimelineTrackCategory, number> = {
  video: 1,
  audio: 2,
  voiceover: 3,
  music: 4,
  text: 5,
  effects: 6,
  transitions: 7,
};

function mapCreateTrackCategory(trk: any): TimelineTrackCategory {
  const sub = String(trk?.subType || '').toLowerCase();
  const cat = String(trk?.category || '').toLowerCase();
  const name = String(trk?.name || '').toLowerCase();
  if (sub === 'voiceover' || name.includes('voiceover')) return 'voiceover';
  if (sub === 'music' || name.includes('music')) return 'music';
  if (cat === 'audio' || sub === 'sound_effects' || sub === 'ambience') return 'audio';
  if (cat === 'text' || sub === 'subtitles' || sub === 'captions') return 'text';
  if (sub === 'transitions' || name.includes('transition')) return 'transitions';
  if (cat === 'effects') return 'effects';
  return 'video';
}

function mapEditTrackCategory(trk: any): TimelineTrackCategory {
  const id = String(trk?.id || '').toLowerCase();
  const cat = String(trk?.category || '').toLowerCase();
  const name = String(trk?.name || '').toLowerCase();
  if (id.includes('vo') || name.includes('voiceover')) return 'voiceover';
  if (id.includes('music') || name.includes('music')) return 'music';
  if (cat === 'audio' || id.startsWith('trk_a')) return 'audio';
  if (cat === 'text' || id.startsWith('trk_t')) return 'text';
  if (id.includes('trans') || name.includes('transition')) return 'transitions';
  if (cat === 'effects' || id.startsWith('trk_e')) return 'effects';
  return 'video';
}

export function getWorkflowStagesForMode(
  mode: WorkspacePanelId,
  opts: {
    createController?: CreateWorkspaceController;
    editController?: EditWorkspaceController;
    reController?: StyleFoundryController;
  },
): WorkflowStageItem[] {
  if (mode === 'create') {
    const c = opts.createController;
    const brandCount = c?.brandProfiles?.length ?? 0;
    const ideaCount = c?.researchData?.ideas?.length ?? 0;
    const scriptApproved = Boolean(c?.scriptsData?.revisions?.[0]?.is_approved);
    const hasScript = (c?.scriptsData?.scripts?.length ?? 0) > 0;
    const voSessions = c?.voiceData?.sessions ?? [];
    const voDone = voSessions.some((s: any) => s.status === 'completed' || s.status === 'approved' || Boolean(s.audio_url));
    const assetsCount = c?.assetsData?.assets?.length ?? 0;
    const charCount = c?.assetsData?.characters?.length ?? 0;
    const sbApproved = Boolean(c?.activeStoryboardRev?.is_approved);
    const hasSb = Boolean(c?.activeStoryboardRev);
    const hasCompletedRender = Boolean(
      c?.renderJobs?.some((j: any) => j.status === 'completed' && Number(j.output_count || 0) > 0),
    );
    const exportsCount = c?.exportsData?.exports?.length ?? 0;

    return [
      {
        id: 'overview',
        label: 'Overview & Brief',
        testId: 'create-canvas-tab-overview',
        status: c?.contextData?.brandProfile ? 'completed' : brandCount > 0 || ideaCount > 0 ? 'in_progress' : 'pending',
        detail: ideaCount > 0 ? `${ideaCount} ideas` : brandCount > 0 ? `${brandCount} brand` : undefined,
      },
      {
        id: 'script',
        label: 'Script',
        testId: 'create-canvas-tab-script',
        status: scriptApproved ? 'completed' : hasScript ? 'in_progress' : 'pending',
        detail: hasScript ? `${c?.scriptsData?.scripts?.[0]?.actual_count || 0}w` : undefined,
      },
      {
        id: 'audio',
        label: 'Audio',
        testId: 'create-canvas-tab-audio',
        status: voDone ? 'completed' : voSessions.length > 0 ? 'in_progress' : 'pending',
        detail: voSessions.length > 0 ? `${voSessions.length} VO` : undefined,
      },
      {
        id: 'assets',
        label: 'Assets & Characters',
        testId: 'create-canvas-tab-assets',
        status: assetsCount > 0 && charCount > 0 ? 'completed' : assetsCount > 0 || charCount > 0 ? 'in_progress' : 'pending',
        detail: assetsCount > 0 ? `${assetsCount} files` : undefined,
      },
      {
        id: 'storyboard',
        label: 'Storyboard',
        testId: 'create-canvas-tab-storyboard',
        status: sbApproved ? 'completed' : hasSb ? 'in_progress' : 'pending',
        detail: c?.activeStoryboardRev ? `v${c.activeStoryboardRev.revision_number ?? 1}` : undefined,
      },
      {
        id: 'preview',
        label: 'Previewer',
        testId: 'create-canvas-tab-preview',
        status: hasCompletedRender ? 'completed' : c?.activeTimeline || hasSb ? 'in_progress' : 'pending',
        detail: c?.timelineClips?.length ? `${c.timelineClips.length} clips` : undefined,
      },
      {
        id: 'render',
        label: 'Render & Exports',
        testId: 'create-canvas-tab-render',
        status: exportsCount > 0 || hasCompletedRender ? 'completed' : c?.videoState?.approval ? 'in_progress' : 'pending',
        detail: exportsCount > 0 ? `${exportsCount} out` : undefined,
      },
    ];
  }

  if (mode === 'edit') {
    const e = opts.editController;
    const mediaCount = e?.mediaData?.media?.length ?? 0;
    const segCount = e?.mediaData?.segments?.length ?? 0;
    const clipsCount = e?.timelineClips?.length ?? 0;
    const manifestApproved = Boolean(e?.sbData?.latestApproval);
    const hasSb = Boolean(e?.activeStoryboardRev);
    const stylesCount = e?.stylesList?.length ?? 0;
    const revCount = e?.tlData?.revisions?.length ?? 0;
    const propCount = e?.timelineProposals?.length ?? 0;
    const verifiedDraft = Boolean(
      e?.latestJob && (e.latestJob.status === 'verified_draft' || e.latestJob.status === 'completed') && e.latestJob.output_url,
    );
    const exportsCount = e?.exportsData?.exports?.length ?? 0;

    return [
      {
        id: 'preview',
        label: 'Previewer',
        testId: 'edit-canvas-tab-preview',
        status: verifiedDraft ? 'completed' : mediaCount > 0 || hasSb ? 'in_progress' : 'pending',
        detail: verifiedDraft ? 'Verified' : undefined,
      },
      {
        id: 'media',
        label: 'Media & Search',
        testId: 'edit-canvas-tab-media',
        status: segCount > 0 ? 'completed' : mediaCount > 0 ? 'in_progress' : 'pending',
        detail: mediaCount > 0 ? `${mediaCount} src` : undefined,
      },
      {
        id: 'timeline',
        label: 'Inspector & Cuts',
        testId: 'edit-canvas-tab-timeline',
        status: clipsCount > 0 ? 'completed' : 'pending',
        detail: clipsCount > 0 ? `${clipsCount} clips` : undefined,
      },
      {
        id: 'storyboard',
        label: 'Storyboard',
        testId: 'edit-canvas-tab-storyboard',
        status: manifestApproved ? 'completed' : hasSb ? 'in_progress' : 'pending',
        detail: e?.activeStoryboardRev ? `v${e.activeStoryboardRev.revision_number ?? 1}` : undefined,
      },
      {
        id: 'styles',
        label: 'Styles',
        testId: 'edit-canvas-tab-styles',
        status: e?.contextData?.activeStyleRecipe || stylesCount > 0 ? 'completed' : 'pending',
        detail: stylesCount > 0 ? `${stylesCount}` : undefined,
      },
      {
        id: 'changes',
        label: 'Changes',
        testId: 'edit-canvas-tab-changes',
        status: revCount > 1 ? 'completed' : revCount > 0 || propCount > 0 ? 'in_progress' : 'pending',
        detail: revCount > 0 ? `v${revCount}` : undefined,
      },
      {
        id: 'render',
        label: 'Render & Exports',
        testId: 'edit-canvas-tab-render',
        status: exportsCount > 0 || verifiedDraft ? 'completed' : manifestApproved ? 'in_progress' : 'pending',
        detail: exportsCount > 0 ? `${exportsCount} out` : undefined,
      },
    ];
  }

  // Reverse Engineering (Assumption 4A: 6 structured stages preserving all existing studio & QA tabs)
  const r = opts.reController;
  const sourcesCount = (r?.setDetail?.sources || []).filter((s: any) => s.lifecycle_state !== 'removed').length;
  const revNum = r?.styleDetail?.currentRevision?.revision_number ?? 0;
  const latestPrev = r?.styleDetail?.latestPreview;
  const approvalForRev = Boolean(
    r?.progressData?.approval && r.progressData.approval.revision_id === r?.styleDetail?.currentRevision?.id,
  );
  const myCount = r?.myStyles?.length ?? 0;

  return [
    {
      id: 'create',
      label: 'Style Studio & Inputs',
      testId: 're-canvas-tab-create',
      status: r?.styleDetail?.style ? 'completed' : r?.job || sourcesCount > 0 ? 'in_progress' : 'pending',
      detail: sourcesCount > 0 ? `${sourcesCount} ref` : undefined,
    },
    {
      id: 'scenes',
      label: 'Sources & AST',
      testId: 're-canvas-tab-scenes',
      status: r?.styleDetail?.currentRevision?.edit_ast_json && sourcesCount > 0 ? 'completed' : sourcesCount > 0 ? 'in_progress' : 'pending',
      detail: revNum > 0 ? `AST v${revNum}` : undefined,
    },
    {
      id: 'training',
      label: 'Refine & Revisions',
      testId: 're-canvas-tab-training',
      status: revNum > 1 ? 'completed' : r?.pendingProposal ? 'in_progress' : 'pending',
      detail: revNum > 0 ? `v${revNum}` : undefined,
    },
    {
      id: 'preview',
      label: 'Previewer',
      testId: 're-canvas-tab-preview',
      status: latestPrev?.qa_passed ? 'completed' : latestPrev ? 'in_progress' : 'pending',
      detail: latestPrev ? `${latestPrev.target_duration_sec || 10}s` : undefined,
    },
    {
      id: 'test-lab',
      label: 'Test Lab & QA',
      testId: 're-canvas-tab-test-lab',
      status: approvalForRev && latestPrev?.qa_passed ? 'completed' : r?.progressData?.coverage ? 'in_progress' : 'pending',
      detail: latestPrev?.qa_passed ? 'QA PASS' : undefined,
    },
    {
      id: 'my-styles',
      label: 'My Styles',
      testId: 're-canvas-tab-my-styles',
      status: myCount > 0 ? 'completed' : 'pending',
      detail: myCount > 0 ? `${myCount}` : undefined,
    },
  ];
}

export function buildTimelineForMode(
  mode: WorkspacePanelId,
  aspectRatio: AspectRatio,
  targetDurationSec: number,
  opts: {
    createController?: CreateWorkspaceController;
    editController?: EditWorkspaceController;
    reController?: StyleFoundryController;
  },
): NormalizedTimelineData {
  if (mode === 'create') {
    const c = opts.createController;
    const completedRender =
      c?.renderJobs?.find((j: any) => j.status === 'completed' && Number(j.output_count || 0) > 0) || null;
    const sbHierarchy = c?.storyboardHierarchy;
    const rawScenes: any[] = [];
    if (sbHierarchy?.sequences) {
      for (const seq of sbHierarchy.sequences) {
        for (const sc of seq.scenes || []) rawScenes.push(sc);
      }
    } else if (Array.isArray(c?.videoState?.revision?.scenes_json)) {
      rawScenes.push(...c.videoState.revision.scenes_json);
    } else {
      rawScenes.push(...parseJsonSafe<any[]>(c?.videoState?.revision?.scenes_json, []));
    }

    let sbCursor = 0;
    const storyboardScenes = rawScenes.map((sc: any, idx: number) => {
      const dur = Math.max(1, Number(sc.durationSec || sc.durationSeconds || 4));
      const startSec = sbCursor;
      sbCursor += dur;
      return {
        id: sc.id || `scene-${idx + 1}`,
        title: sc.title || `Scene ${sc.shotNumber || idx + 1}`,
        startSec,
        endSec: sbCursor,
        narration: sc.narrationText || sc.narration,
        visualPrompt: sc.visualPrompt,
      };
    });

    const tracksMap = new Map<string, NormalizedTrack>();
    const hasRealTimeline = Boolean(c?.activeTimeline);
    const voUrl = c?.voiceData?.sessions?.find((vs: any) => vs.audio_url)?.audio_url || null;

    if (hasRealTimeline && Array.isArray(c?.timelineTracks)) {
      for (const trk of c.timelineTracks) {
        const category = mapCreateTrackCategory(trk);
        tracksMap.set(trk.id, {
          id: trk.id,
          category,
          name: trk.name || category,
          order: trk.order ?? TRACK_CATEGORY_ORDER[category],
          isMuted: Boolean(trk.muted),
          isLocked: Boolean(trk.locked),
          isVisible: trk.visible !== false,
          canToggleMute: true,
          isEditable: true,
          clips: [],
        });
      }
      for (const clp of c.timelineClips || []) {
        const trk = tracksMap.get(clp.trackId);
        const category = trk?.category ?? 'video';
        const item: NormalizedClip = {
          id: clp.id,
          trackId: clp.trackId,
          category,
          label: clp.label || 'Clip',
          startSec: Math.max(0, Number(clp.startMs || 0) / 1000),
          endSec: Math.max(0.15, Number(clp.endMs || 1000) / 1000),
          audioUrl: category === 'voiceover' ? voUrl : null,
          isMuted: Boolean(clp.properties?.muted),
          isLocked: Boolean(trk?.isLocked),
          rawClip: clp,
          metadata: { ...(clp.properties || {}), groupId: clp.groupId ?? null, keyframes: clp.keyframes ?? [] },
        };
        if (trk) trk.clips.push(item);
      }
    } else if (storyboardScenes.length > 0) {
      tracksMap.set('sb_video', {
        id: 'sb_video',
        category: 'video',
        name: 'Storyboard Scenes',
        order: 1,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        readOnlyReason: 'Initialize timeline to persist clip edits',
        clips: storyboardScenes.map((s) => ({
          id: s.id,
          trackId: 'sb_video',
          category: 'video',
          label: s.title,
          startSec: s.startSec,
          endSec: s.endSec,
        })),
      });
      if (voUrl || storyboardScenes.some((s) => s.narration)) {
        tracksMap.set('sb_vo', {
          id: 'sb_vo',
          category: 'voiceover',
          name: 'Voiceover Script',
          order: 3,
          isMuted: false,
          isVisible: true,
          canToggleMute: false,
          isEditable: false,
          readOnlyReason: 'Initialize timeline to edit audio clips',
          clips: storyboardScenes
            .filter((s) => s.narration)
            .map((s) => ({
              id: `vo_${s.id}`,
              trackId: 'sb_vo',
              category: 'voiceover',
              label: String(s.narration).slice(0, 36),
              startSec: s.startSec,
              endSec: s.endSec,
              audioUrl: voUrl,
            })),
        });
      }
    }

    const tracks = Array.from(tracksMap.values()).sort((a, b) => a.order - b.order);
    const maxClipEnd = tracks.reduce(
      (maxT, t) => Math.max(maxT, t.clips.reduce((mc, clp) => Math.max(mc, clp.endSec), 0)),
      0,
    );
    const totalDurationSec = Math.max(1, maxClipEnd || sbCursor || targetDurationSec);

    return {
      mode: 'create',
      totalDurationSec,
      aspectRatio,
      timelineId: c?.activeTimeline?.id ?? null,
      hasRealTimelineRecord: hasRealTimeline,
      canInitializeTimeline: !hasRealTimeline && Boolean(c?.activeStoryboardRev),
      tracks,
      storyboardScenes,
      mediaSource: completedRender
        ? {
            kind: 'video',
            videoUrl: `/api/render-jobs/${encodeURIComponent(completedRender.id)}/output`,
            statusLabel: `Verified Render · Job ${String(completedRender.id).slice(0, 8)} · QA Passed`,
            aspectRatio,
          }
        : storyboardScenes.length > 0
          ? {
              kind: 'storyboard',
              statusLabel: 'Storyboard Composition Preview (Cloud render not submitted yet)',
              detailText: c?.capabilities?.providers?.cloudRenderConfigured
                ? 'Approve production plan & submit cloud render in Render & Exports.'
                : 'Playhead previews real storyboard scene cards synchronized to timeline.',
              aspectRatio,
            }
          : {
              kind: 'empty',
              statusLabel: 'No Storyboard or Cloud Render Yet',
              detailText: 'Generate a script and storyboard in earlier stages to inspect timeline and composition.',
              aspectRatio,
            },
    };
  }

  if (mode === 'edit') {
    const e = opts.editController;
    const verifiedDraft =
      e?.latestJob && (e.latestJob.status === 'verified_draft' || e.latestJob.status === 'completed') && e.latestJob.output_url
        ? e.latestJob
        : null;
    const primarySource =
      e?.mediaData?.media?.find((m: any) => m.media_role === 'raw_footage' || m.media_role === 'flattened_video') ||
      e?.mediaData?.media?.[0] ||
      null;
    const hasFlattenedOnly = Boolean(
      e?.mediaData?.media?.some((m: any) => m.source_origin === 'external_flattened') &&
        e?.mediaData?.media?.every((m: any) => m.source_origin !== 'framora_native'),
    );

    const activeRev = e?.activeTimelineRev;
    const rawTracks = activeRev ? parseJsonSafe<any[]>(activeRev.tracks_json, []) : [];
    const rawCaptions = activeRev ? parseJsonSafe<any[]>(activeRev.captions_json, []) : [];
    const clips = e?.timelineClips || [];

    const tracksMap = new Map<string, NormalizedTrack>();
    if (e?.activeTimeline && rawTracks.length > 0) {
      for (const trk of rawTracks) {
        const category = mapEditTrackCategory(trk);
        tracksMap.set(trk.id, {
          id: trk.id,
          category,
          name: trk.name || category,
          order: TRACK_CATEGORY_ORDER[category],
          isMuted: false,
          isVisible: true,
          canToggleMute: false,
          isEditable: true,
          clips: [],
        });
      }
      for (const clp of clips) {
        const trk = tracksMap.get(clp.trackId);
        const item: NormalizedClip = {
          id: clp.id,
          trackId: clp.trackId,
          category: trk?.category ?? 'video',
          label: clp.label || 'Shot',
          startSec: Number(clp.timelineStartMs || 0) / 1000,
          endSec: Math.max(0.35, Number(clp.timelineEndMs || 1000) / 1000),
          audioUrl: verifiedDraft?.output_url || (primarySource?.asset_id ? `/api/storage/download/${encodeURIComponent(primarySource.asset_id)}` : null),
          rawClip: clp,
        };
        if (trk) trk.clips.push(item);
        if (clp.brollOverlayAssetId && tracksMap.has('trk_v2_broll')) {
          tracksMap.get('trk_v2_broll')!.clips.push({
            id: `${clp.id}_broll`,
            trackId: 'trk_v2_broll',
            category: 'video',
            label: 'B-Roll Cutaway',
            startSec: item.startSec,
            endSec: Math.min(item.endSec, item.startSec + 2.5),
            rawClip: clp,
          });
        }
      }
      for (const cap of rawCaptions) {
        const targetTrack = tracksMap.get(cap.trackId || 'trk_t1_captions');
        if (targetTrack) {
          targetTrack.clips.push({
            id: cap.id,
            trackId: targetTrack.id,
            category: 'text',
            label: cap.text || 'Caption',
            startSec: Number(cap.startMs || 0) / 1000,
            endSec: Math.max(0.35, Number(cap.endMs || 1000) / 1000),
          });
        }
      }
    } else if (e?.storyboardHierarchy?.sequences) {
      const sbShots: NormalizedClip[] = [];
      let cur = 0;
      for (const seq of e.storyboardHierarchy.sequences) {
        for (const sc of seq.scenes || []) {
          for (const sh of sc.shots || []) {
            const dur = Math.max(0.5, Number(sh.durationSec || 2));
            sbShots.push({
              id: sh.id,
              trackId: 'em_sb_video',
              category: 'video',
              label: sh.title || 'Shot',
              startSec: cur,
              endSec: cur + dur,
            });
            cur += dur;
          }
        }
      }
      if (sbShots.length > 0) {
        tracksMap.set('em_sb_video', {
          id: 'em_sb_video',
          category: 'video',
          name: 'Edit Storyboard Shots',
          order: 1,
          isMuted: false,
          isVisible: true,
          canToggleMute: false,
          isEditable: false,
          readOnlyReason: 'Approve & execute edit job to populate interactive selection timeline',
          clips: sbShots,
        });
      }
    }

    const tracks = Array.from(tracksMap.values()).sort((a, b) => a.order - b.order);
    const maxClipEnd = tracks.reduce(
      (maxT, t) => Math.max(maxT, t.clips.reduce((mc, clp) => Math.max(mc, clp.endSec), 0)),
      0,
    );
    const storyboardScenes = (tracksMap.get('trk_v1_main')?.clips || tracksMap.get('em_sb_video')?.clips || []).map((c) => ({
      id: c.id,
      title: c.label,
      startSec: c.startSec,
      endSec: c.endSec,
    }));

    return {
      mode: 'edit',
      totalDurationSec: Math.max(1, maxClipEnd || targetDurationSec),
      aspectRatio,
      timelineId: e?.activeTimeline?.id ?? null,
      hasRealTimelineRecord: Boolean(e?.activeTimeline),
      canInitializeTimeline: false,
      tracks,
      storyboardScenes,
      mediaSource: verifiedDraft
        ? {
            kind: 'video',
            videoUrl: verifiedDraft.output_url,
            statusLabel: `Verified Edit Draft · ${verifiedDraft.status} · QA Passed`,
            isFlattened: hasFlattenedOnly,
            aspectRatio,
          }
        : primarySource?.asset_id
          ? {
              kind: 'video',
              videoUrl: `/api/storage/download/${encodeURIComponent(primarySource.asset_id)}`,
              statusLabel: `Raw Source Footage Preview (${primarySource.original_name || primarySource.media_role})`,
              detailText: 'Approve manifest & execute edit job to render final edited output.',
              isFlattened: hasFlattenedOnly,
              aspectRatio,
            }
          : {
              kind: 'empty',
              statusLabel: 'No Footage Uploaded Yet',
              detailText: 'Upload primary video footage in Media & Search or Composer to preview and inspect.',
              aspectRatio,
            },
    };
  }

  // Reverse Engineering Mode
  const r = opts.reController;
  const latestPrev = r?.styleDetail?.latestPreview || null;
  const ast = r?.styleDetail?.currentRevision?.edit_ast_json || null;
  const previewRatio = (['9:16', '16:9', '1:1', '4:5'].includes(latestPrev?.aspect_ratio)
    ? latestPrev.aspect_ratio
    : aspectRatio) as AspectRatio;
  const durSec = Math.max(
    1,
    Number(latestPrev?.measured_duration_sec || latestPrev?.target_duration_sec || targetDurationSec || 10),
  );
  const videoUrl = latestPrev?.id
    ? `/api/reverse-engineering/previews/${encodeURIComponent(latestPrev.id)}/media/video`
    : null;
  const storyboardImageUrl = latestPrev?.id
    ? `/api/reverse-engineering/previews/${encodeURIComponent(latestPrev.id)}/media/storyboard`
    : null;

  const tracks: NormalizedTrack[] = [];
  if (ast) {
    const segCount = Math.max(3, Math.min(6, Math.round((ast.pacing?.cutsPerMin || 18) / 4)));
    const segDur = Number((durSec / segCount).toFixed(2));
    const visualClips: NormalizedClip[] = [];
    const transitionClips: NormalizedClip[] = [];
    for (let i = 0; i < segCount; i++) {
      const startSec = Number((i * segDur).toFixed(2));
      const endSec = Number(Math.min(durSec, (i + 1) * segDur).toFixed(2));
      visualClips.push({
        id: `re_v_${i + 1}`,
        trackId: 're_video',
        category: 'video',
        label: `Style Segment ${i + 1} (${ast.pacing?.tempo || 'moderate'})`,
        startSec,
        endSec,
      });
      if (i > 0) {
        transitionClips.push({
          id: `re_tr_${i}`,
          trackId: 're_transitions',
          category: 'transitions',
          label: String(ast.transitions?.primary || 'cut'),
          startSec: Math.max(0, startSec - 0.25),
          endSec: Math.min(durSec, startSec + 0.25),
        });
      }
    }

    tracks.push(
      {
        id: 're_video',
        category: 'video',
        name: 'Visual Style Segments',
        order: 1,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        readOnlyReason: 'Compiled from EditAST (modify in Refine & Revisions)',
        clips: visualClips,
      },
      {
        id: 're_vo',
        category: 'voiceover',
        name: 'Voice / Narration Timing',
        order: 3,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        clips: [
          {
            id: 're_vo_bed',
            trackId: 're_vo',
            category: 'voiceover',
            label: `Speech Pace · ${ast.voice?.speakingWpm || 145} WPM`,
            startSec: 0,
            endSec: durSec,
            audioUrl: videoUrl,
          },
        ],
      },
      {
        id: 're_music',
        category: 'music',
        name: 'Music Tempo Grid',
        order: 4,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        clips: [
          {
            id: 're_music_bed',
            trackId: 're_music',
            category: 'music',
            label: `${ast.music?.bpm || 120} BPM · ${ast.music?.mood || 'editorial'}`,
            startSec: 0,
            endSec: durSec,
            audioUrl: videoUrl,
          },
        ],
      },
      {
        id: 're_text',
        category: 'text',
        name: 'Captions & Typography',
        order: 5,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        clips: [
          {
            id: 're_cap_1',
            trackId: 're_text',
            category: 'text',
            label: `${ast.captions?.position || 'bottom'} · ${ast.typography?.fontFamily || 'Sans'}`,
            startSec: 0.4,
            endSec: Math.max(1.4, durSec - 0.5),
          },
        ],
      },
      {
        id: 're_effects',
        category: 'effects',
        name: 'Color & Effects',
        order: 6,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        clips: [
          {
            id: 're_fx_grade',
            trackId: 're_effects',
            category: 'effects',
            label: `LUT / Grade (sat ${ast.colorGrade?.saturationBoost ?? 1}x)`,
            startSec: 0,
            endSec: durSec,
          },
        ],
      },
    );
    if (transitionClips.length > 0) {
      tracks.push({
        id: 're_transitions',
        category: 'transitions',
        name: 'Transitions',
        order: 7,
        isMuted: false,
        isVisible: true,
        canToggleMute: false,
        isEditable: false,
        clips: transitionClips,
      });
    }
  }

  return {
    mode: 'reverse_engineering',
    totalDurationSec: durSec,
    aspectRatio: previewRatio,
    timelineId: latestPrev?.id ?? null,
    hasRealTimelineRecord: Boolean(ast),
    canInitializeTimeline: false,
    tracks: tracks.sort((a, b) => a.order - b.order),
    storyboardScenes: (tracks[0]?.clips || []).map((c) => ({
      id: c.id,
      title: c.label,
      startSec: c.startSec,
      endSec: c.endSec,
    })),
    mediaSource: latestPrev
      ? {
          kind: 'video',
          videoUrl,
          posterUrl: `/api/reverse-engineering/previews/${encodeURIComponent(latestPrev.id)}/media/poster`,
          storyboardImageUrl,
          statusLabel: `${latestPrev.target_duration_sec || 10}s ${previewRatio} Original-Asset Style Demo · ${latestPrev.qa_passed ? 'QA PASS' : 'QA PENDING'}`,
          resolutionLabel: latestPrev.width && latestPrev.height ? `${latestPrev.width}×${latestPrev.height}` : undefined,
          aspectRatio: previewRatio,
        }
      : {
          kind: 'empty',
          statusLabel: 'No Style Demo Rendered Yet',
          detailText: 'Analyze references or render a 10–30s style sample in Style Studio / Chat Artifact.',
          aspectRatio: previewRatio,
        },
  };
}

const waveformCache = new Map<string, number[] | null>();

/**
 * Decodes genuine audio amplitude peaks client-side via Web Audio API for real media URLs.
 * Never fabricates fake waveform values when audio decoding fails or no real media URL exists.
 */
export async function decodeAudioPeaks(
  url: string,
  bucketCount = 48,
  signal?: AbortSignal,
): Promise<number[] | null> {
  const key = `${url}::${bucketCount}`;
  if (waveformCache.has(key)) {
    return waveformCache.get(key) ?? null;
  }
  if (typeof window === 'undefined' || (!window.AudioContext && !(window as any).webkitAudioContext)) {
    return null;
  }
  try {
    const res = await fetch(url, { credentials: 'include', signal });
    if (!res.ok) {
      waveformCache.set(key, null);
      return null;
    }
    const buf = await res.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const audioBuffer = await ctx.decodeAudioData(buf);
      const data = audioBuffer.getChannelData(0);
      const step = Math.max(1, Math.floor(data.length / bucketCount));
      const peaks: number[] = [];
      for (let i = 0; i < bucketCount; i++) {
        const start = i * step;
        const end = Math.min(data.length, start + step);
        let peak = 0;
        for (let j = start; j < end; j++) {
          const val = Math.abs(data[j]);
          if (val > peak) peak = val;
        }
        peaks.push(Number(Math.min(1, peak).toFixed(3)));
      }
      waveformCache.set(key, peaks);
      return peaks;
    } finally {
      void ctx.close().catch(() => {});
    }
  } catch {
    waveformCache.set(key, null);
    return null;
  }
}
