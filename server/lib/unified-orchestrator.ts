import { now, uid, withTransaction, type TxClient } from '../db.ts';
import type { AssistantResponder, ResponderContext, ResponderResult } from './assistant-responder.ts';
import { sanitizeServerArtifacts, type ServerConversationArtifact } from './artifact-contracts.ts';
import { resolveCreateModeAccessTx } from './create-mode/access.ts';
import { CreateModeResponder } from './create-mode/orchestrator.ts';
import { resolveEditModeAccessTx } from './edit-mode/access.ts';
import { EditModeResponder } from './edit-mode/orchestrator.ts';
import { resolveReverseEngineeringAccessTx } from './reverse-engineering/access.ts';
import { ReverseEngineeringResponder } from './reverse-engineering/orchestrator.ts';
import { CLOUD_RENDER_WORKER_CONFIGURED, RENDERING_UNAVAILABLE_MESSAGE } from './render-capability.ts';
import { RealResponder } from './scene-planner/real-responder.ts';

export type UnifiedIntentCategory =
  | 'GENERAL_CHAT'
  | 'PROJECT_CREATE'
  | 'IDEA_RESEARCH'
  | 'SCRIPT_CREATE'
  | 'SCRIPT_EDIT'
  | 'AUDIO_GENERATE'
  | 'ASSET_CREATE'
  | 'ASSET_MANAGE'
  | 'REFERENCE_ANALYZE'
  | 'STYLE_CREATE'
  | 'STORYBOARD_CREATE'
  | 'STORYBOARD_EDIT'
  | 'TIMELINE_EDIT'
  | 'VIDEO_PREVIEW'
  | 'PRODUCTION_PLAN_CREATE'
  | 'PRODUCTION_PLAN_EDIT'
  | 'RENDER_REQUEST'
  | 'QA_REQUEST'
  | 'EXPORT_REQUEST';

export type UnifiedDomain = 'create' | 'edit' | 'reverse_engineering' | 'general';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface UnifiedClassificationResult {
  domain: UnifiedDomain;
  unifiedIntents: UnifiedIntentCategory[];
}

export function classifyUnifiedPrompt(
  prompt: string,
  signals: {
    hasEditMedia?: boolean;
    hasEditAttachments?: boolean;
    hasRefAttachments?: boolean;
    hasSelectionClips?: boolean;
    hasReActiveStyle?: boolean;
  },
): UnifiedClassificationResult {
  const lower = (prompt || '').toLowerCase();
  const intents: UnifiedIntentCategory[] = [];
  const push = (i: UnifiedIntentCategory) => {
    if (!intents.includes(i)) intents.push(i);
  };

  if (/\b(new project|create project|start project)\b/.test(lower)) push('PROJECT_CREATE');
  if (/\b(trend|trending|ideas?|topic|niche|research)\b/.test(lower)) push('IDEA_RESEARCH');
  if (/\b(rewrite|shorten|expand|improve hook|edit script|revise script)\b/.test(lower)) push('SCRIPT_EDIT');
  else if (/\b(script|narration|hook|dialogue|write)\b/.test(lower)) push('SCRIPT_CREATE');
  if (/\b(voiceover|voice-over|voice|narrate|audio|tts|music|soundtrack|lufs)\b/.test(lower)) push('AUDIO_GENERATE');
  if (/\b(character|avatar|person|hero)\b/.test(lower)) push('ASSET_CREATE');
  if (/\b(upload|footage|clip|assets?|b-roll|broll|media library|best shots)\b/.test(lower)) push('ASSET_MANAGE');
  if (/\b(reverse|reference|analyze style|analyse style|pattern|14-domain|style recipe|typography|lighting|show capabilities|what data is missing)\b/.test(lower)) {
    push('REFERENCE_ANALYZE');
  }
  if (/\b(style|preset|aesthetic|look)\b/.test(lower) && /\b(build|create|save|refine|apply|tweak|extract)\b/.test(lower)) {
    push('STYLE_CREATE');
  }
  if (/\b(modify scene|scene \d+|darker|brighter|reorder scene|duplicate scene|edit storyboard)\b/.test(lower)) {
    push('STORYBOARD_EDIT');
  } else if (/\b(storyboard|shots?|scenes?)\b/.test(lower)) {
    push('STORYBOARD_CREATE');
  }
  if (/\b(timeline|trim|cut|split|move scene|silence|subtitles?|captions?|pacing|undo|redo|sync)\b/.test(lower)) {
    push('TIMELINE_EDIT');
  }
  if (/\b(preview|playback|watch|demo|10s|15s|30s sample)\b/.test(lower)) {
    push('VIDEO_PREVIEW');
  }
  if (/\b(modify plan|update plan|edit plan|change plan)\b/.test(lower)) {
    push('PRODUCTION_PLAN_EDIT');
  } else if (/\b(production plan|plan|compile)\b/.test(lower)) {
    push('PRODUCTION_PLAN_CREATE');
  }
  if (/\b(render|final video|build video|generate video)\b/.test(lower)) {
    push('RENDER_REQUEST');
  }
  if (/\b(qa|verify|check quality|preflight|audit|validation)\b/.test(lower)) {
    push('QA_REQUEST');
  }
  if (/\b(exports?|exporting|shorts|reels|tiktok|youtube|download)\b/.test(lower)) {
    push('EXPORT_REQUEST');
  }
  if (intents.length === 0) {
    push('GENERAL_CHAT');
  }

  let domain: UnifiedDomain = 'create';
  const hasEditSignals =
    Boolean(signals.hasSelectionClips) ||
    Boolean(signals.hasEditAttachments) ||
    /\b(edit my|uploaded footage|my footage|raw footage|best shots|remove unnecessary|silences?|short-form version|shorts version|repurpose)\b/.test(
      lower,
    ) ||
    (Boolean(signals.hasEditMedia) && /\b(cut|trim|subtitles?|captions?|pacing|clip|b-roll|undo|redo|timeline)\b/.test(lower));
  const hasReIntent =
    !hasEditSignals &&
    (intents.includes('REFERENCE_ANALYZE') ||
      (intents.includes('STYLE_CREATE') && (signals.hasRefAttachments || signals.hasReActiveStyle)));

  if (hasReIntent) {
    domain = 'reverse_engineering';
  } else if (hasEditSignals) {
    domain = 'edit';
  } else if (intents.length === 1 && intents[0] === 'GENERAL_CHAT' && !signals.hasEditMedia) {
    domain = 'create';
  }

  return { domain, unifiedIntents: intents };
}

export async function buildArtifactsForStructuredResultTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    conversationId: string;
    domain: UnifiedDomain;
    unifiedIntents: UnifiedIntentCategory[];
    structuredParts?: Record<string, any> | null;
  },
): Promise<ServerConversationArtifact[]> {
  const artifacts: ServerConversationArtifact[] = [];
  const timestamp = now();
  const pid = params.projectId;
  const cid = params.conversationId;
  const executed = (params.structuredParts?.executedResults || {}) as Record<string, any>;

  const proj = await tx.get<any>(
    `SELECT id, aspect_ratio FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [pid, params.userId],
  );
  const ratio = (proj?.aspect_ratio || '9:16') as '9:16' | '16:9' | '1:1' | '4:5';
  const canCreateEdit = params.domain !== 'reverse_engineering';

  const needsScript =
    params.unifiedIntents.some((i) => i === 'SCRIPT_CREATE' || i === 'SCRIPT_EDIT' || i === 'IDEA_RESEARCH') ||
    Boolean(executed.script);
  const needsAudio = params.unifiedIntents.includes('AUDIO_GENERATE');
  const needsChar = params.unifiedIntents.includes('ASSET_CREATE') || params.unifiedIntents.includes('CHARACTER_GALLERY' as any);
  const hasGenerativeMediaIntake =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some(
      (a: any) => a?.type === 'media_intake' || a?.type === 'footage_analysis' || a?.type === 'media_search',
    );
  const hasGenerativeEditPlan =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'edit_plan');
  const hasGenerativeEditStoryboard =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'edit_storyboard');
  const hasGenerativeEditExecution =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'edit_execution');
  const hasGenerativeEditQaPreview =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'edit_qa_preview');
  const hasGenerativeEditTimeline =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'edit_timeline_proposals');
  const hasGenerativeEditExports =
    Array.isArray(params.structuredParts?.generativeArtifacts) &&
    params.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'edit_exports');
  const needsAssets =
    !hasGenerativeMediaIntake &&
    (params.unifiedIntents.some((i) => i === 'ASSET_MANAGE' || i === 'ASSET_CREATE') ||
      Boolean(executed.analyzedMedia) ||
      Boolean(executed.searchMatches));
  const needsStoryboard =
    !(params.domain === 'edit' && hasGenerativeEditStoryboard) &&
    !(params.domain === 'edit' && hasGenerativeEditPlan && !params.unifiedIntents.includes('STORYBOARD_EDIT')) &&
    (params.unifiedIntents.some((i) => i === 'STORYBOARD_CREATE' || i === 'STORYBOARD_EDIT') ||
      Boolean(executed.storyboard) ||
      (Array.isArray(params.structuredParts?.scenes) && params.structuredParts!.scenes.length > 0));
  const needsTimeline =
    !(params.domain === 'edit' && hasGenerativeEditTimeline) &&
    (params.unifiedIntents.includes('TIMELINE_EDIT') || Boolean(executed.proposal));
  const needsPlan =
    params.domain !== 'edit' &&
    params.unifiedIntents.some((i) =>
      i === 'PRODUCTION_PLAN_CREATE' ||
      i === 'PRODUCTION_PLAN_EDIT' ||
      i === 'RENDER_REQUEST' ||
      i === 'STORYBOARD_CREATE' ||
      i === 'SCRIPT_CREATE',
    );
  const needsPreview =
    params.unifiedIntents.some((i) => i === 'VIDEO_PREVIEW' || i === 'RENDER_REQUEST') ||
    Boolean(params.structuredParts?.styleArtifact?.latestPreview);
  const needsQa = params.unifiedIntents.some((i) => i === 'QA_REQUEST' || i === 'RENDER_REQUEST');
  const needsExport =
    !(params.domain === 'edit' && hasGenerativeEditExports) &&
    params.unifiedIntents.includes('EXPORT_REQUEST');

  // 1. Script Editor Artifact
  if (needsScript) {
    const latestScript = await tx.get<any>(
      `SELECT id, title, content, actual_count, target_count, version FROM scripts WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
      [pid, params.userId],
    );
    const rev = latestScript
      ? await tx.get<any>(
          `SELECT id, revision_number, qa_status, is_approved, writing_style_id, segments_json, actual_word_count, target_word_count
           FROM cm_script_revisions WHERE script_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 1`,
          [latestScript.id, params.userId],
        )
      : null;

    if (latestScript || executed.script) {
      const segsRaw = rev
        ? safeJson<any[]>(rev.segments_json, [])
        : Array.isArray(executed.script?.segments)
          ? executed.script.segments
          : [];
      artifacts.push({
        id: `art-script-${latestScript?.id || executed.script?.scriptId || uid('sc')}`,
        type: 'SCRIPT_EDITOR',
        projectId: pid,
        conversationId: cid,
        title: `Script Editor · ${latestScript?.title || executed.script?.title || 'Draft'}`,
        summary: `Revision v${rev?.revision_number ?? executed.script?.revisionNumber ?? 1}`,
        sourceRevisionId: rev?.id ?? null,
        currentRevisionId: rev?.id ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'create' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint: `/api/create/scripts?projectId=${encodeURIComponent(pid)}`,
          revisionEntity: 'cm_script_revisions',
        },
        data: {
          scriptId: latestScript?.id ?? executed.script?.scriptId ?? null,
          title: String(latestScript?.title ?? executed.script?.title ?? 'Script Draft'),
          revisionNumber: Number(rev?.revision_number ?? executed.script?.revisionNumber ?? 1),
          wordCount: Number(rev?.actual_word_count ?? latestScript?.actual_count ?? executed.script?.actualCount ?? 0),
          targetCount: Number(rev?.target_word_count ?? latestScript?.target_count ?? executed.script?.targetCount ?? 150),
          qaStatus: String(rev?.qa_status ?? executed.script?.qaStatus ?? 'NEEDS_REVISION'),
          isApproved: Boolean(rev?.is_approved),
          writingStyleId: rev?.writing_style_id ?? null,
          segments: segsRaw.map((s: any, idx: number) => ({
            id: String(s.id || `seg-${idx + 1}`),
            type: String(s.type || 'body'),
            text: String(s.text || ''),
            speaker: s.speaker ? String(s.speaker) : undefined,
            durationSec: typeof s.durationSec === 'number' ? s.durationSec : undefined,
          })),
          contentText: typeof latestScript?.content === 'string' ? latestScript.content : undefined,
        },
      });
    }
  }

  // 2. Audio Player & Settings Artifacts
  if (needsAudio) {
    const vo = await tx.get<any>(
      `SELECT id, status, voice_id, voice_name, model_id, measured_duration_sec, combined_asset_id, segments_json
       FROM cm_voiceover_sessions WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
      [pid, params.userId],
    );
    artifacts.push({
      id: `art-audio-settings-${pid}`,
      type: 'AUDIO_SETTINGS',
      projectId: pid,
      conversationId: cid,
      title: 'Voiceover & Audio Settings',
      summary: vo?.voice_name ? `Voice: ${vo.voice_name}` : 'Select voice provider & model',
      sourceRevisionId: vo?.id ?? null,
      currentRevisionId: vo?.id ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
      interactionState: 'compact',
      permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'create' },
      persistence: {
        strategy: 'backend_revision',
        hydrateEndpoint: `/api/create/voiceover/sessions?projectId=${encodeURIComponent(pid)}`,
        revisionEntity: 'cm_voiceover_sessions',
      },
      data: {
        selectedVoiceId: vo?.voice_id || null,
        selectedModelId: vo?.model_id || 'eleven_multilingual_v2',
        availableVoices: [],
        availableModels: [
          { id: 'eleven_multilingual_v2', label: 'Multilingual v2 (Expressive Narration)' },
          { id: 'eleven_turbo_v2_5', label: 'Turbo v2.5 (Low-Latency)' },
          { id: 'eleven_flash_v2_5', label: 'Flash v2.5 (Fast Preview)' },
          { id: 'eleven_v3', label: 'Eleven v3 (Dialogue & Audio Tags)' },
        ],
        targetDurationSec: vo?.measured_duration_sec ? Number(vo.measured_duration_sec) : undefined,
      },
    });
    if (vo) {
      const voSegs = safeJson<any[]>(vo.segments_json, []);
      artifacts.push({
        id: `art-audio-player-${vo.id}`,
        type: 'AUDIO_PLAYER',
        projectId: pid,
        conversationId: cid,
        title: `Voiceover Track · ${vo.voice_name || 'Narration'}`,
        summary: `Status: ${vo.status} · ${Number(vo.measured_duration_sec || 0).toFixed(1)}s`,
        sourceRevisionId: vo.id,
        currentRevisionId: vo.id,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'create' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint: `/api/create/voiceover/sessions?projectId=${encodeURIComponent(pid)}`,
        },
        data: {
          sessionId: vo.id,
          status: String(vo.status || 'draft'),
          voiceId: vo.voice_id || null,
          voiceName: vo.voice_name || null,
          modelId: vo.model_id || null,
          measuredDurationSec: Number(vo.measured_duration_sec || 0),
          audioUrl: vo.combined_asset_id ? `/api/assets/${encodeURIComponent(vo.combined_asset_id)}/file` : null,
          alignedSegmentsCount: voSegs.length,
        },
      });
    }
  }

  // 3. Character Gallery Artifact
  if (needsChar) {
    const chars = await tx.all<any>(
      `SELECT id, name, status, current_revision_id FROM cm_characters WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 12`,
      [params.userId, pid],
    );
    const vStyle = await tx.get<any>(
      `SELECT id, name FROM cm_visual_style_profiles WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 1`,
      [params.userId, pid],
    );
    artifacts.push({
      id: `art-characters-${pid}`,
      type: 'CHARACTER_GALLERY',
      projectId: pid,
      conversationId: cid,
      title: `Character & Visual Consistency (${chars.length})`,
      summary: vStyle?.name ? `Visual style: ${vStyle.name}` : 'Manage reusable character profiles',
      sourceRevisionId: null,
      currentRevisionId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      interactionState: 'compact',
      permissions: { canEdit: true, canApprove: false, canExport: false, modeDomain: 'create' },
      persistence: {
        strategy: 'backend_revision',
        hydrateEndpoint: `/api/create/characters?projectId=${encodeURIComponent(pid)}`,
      },
      data: {
        characters: chars.map((c: any) => ({
          id: String(c.id),
          name: String(c.name || 'Character'),
          role: 'character',
          status: String(c.status || 'draft'),
        })),
        visualStyleId: vStyle?.id ?? null,
        visualStyleName: vStyle?.name ?? null,
      },
    });
  }

  // 4. Asset Browser Artifact
  if (needsAssets) {
    const rawAssets = await tx.all<any>(
      `SELECT id, original_name, kind, mime, status, size, duration, width, height FROM project_assets WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 20`,
      [pid, params.userId],
    );
    artifacts.push({
      id: `art-assets-${pid}`,
      type: 'ASSET_BROWSER',
      projectId: pid,
      conversationId: cid,
      title: `Project Assets (${rawAssets.length})`,
      summary: 'Private tenant-isolated project assets',
      sourceRevisionId: null,
      currentRevisionId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      interactionState: 'compact',
      permissions: {
        canEdit: canCreateEdit,
        canApprove: false,
        canExport: false,
        canDelete: true,
        modeDomain: params.domain === 'edit' ? 'edit' : 'create',
      },
      persistence: {
        strategy: 'backend_revision',
        hydrateEndpoint:
          params.domain === 'edit'
            ? `/api/edit/projects/${encodeURIComponent(pid)}/media`
            : `/api/create/assets?projectId=${encodeURIComponent(pid)}`,
      },
      data: {
        domain: params.domain === 'edit' ? 'edit' : 'create',
        assets: rawAssets.map((a: any) => ({
          id: String(a.id),
          name: String(a.original_name || a.id),
          kind: String(a.kind || 'other'),
          mime: a.mime ? String(a.mime) : undefined,
          status: a.status ? String(a.status) : 'ready',
          sizeBytes: typeof a.size === 'number' ? a.size : undefined,
          durationSec: typeof a.duration === 'number' ? a.duration : null,
          width: typeof a.width === 'number' ? a.width : null,
          height: typeof a.height === 'number' ? a.height : null,
        })),
        searchMatches: Array.isArray(executed.searchMatches) ? executed.searchMatches : undefined,
      },
    });
  }

  // 5. Storyboard Artifact
  if (needsStoryboard) {
    if (params.domain === 'edit') {
      const sb = await tx.get<any>(
        `SELECT id, status, current_revision_id, approved_revision_id FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [pid, params.userId],
      );
      const rev = sb?.current_revision_id
        ? await tx.get<any>(`SELECT id, revision_number, hierarchy_json FROM em_edit_storyboard_revisions WHERE id = ?`, [sb.current_revision_id])
        : null;
      const hier = safeJson<any>(rev?.hierarchy_json, {});
      const scenes: any[] = [];
      let cursor = 0;
      for (const seq of hier?.sequences || []) {
        for (const sc of seq.scenes || []) {
          const d = Number(sc.durationSec || 4);
          scenes.push({
            id: String(sc.id || uid('sc')),
            sceneNumber: scenes.length + 1,
            title: String(sc.title || `Scene ${scenes.length + 1}`),
            durationSec: d,
            startSec: cursor,
            endSec: cursor + d,
            visualPrompt: sc.purpose || sc.description || undefined,
            narration: sc.narrationText || undefined,
            cameraDirection: sc.cameraDirection || undefined,
            transition: sc.transition || undefined,
          });
          cursor += d;
        }
      }
      if (sb || scenes.length > 0) {
        artifacts.push({
          id: `art-sb-edit-${sb?.id || pid}`,
          type: 'STORYBOARD',
          projectId: pid,
          conversationId: cid,
          title: `Edit Storyboard (${scenes.length} scenes)`,
          summary: rev ? `Revision v${rev.revision_number} · ${sb?.status || 'draft'}` : 'Source-grounded cut plan',
          sourceRevisionId: rev?.id ?? null,
          currentRevisionId: rev?.id ?? null,
          createdAt: timestamp,
          updatedAt: timestamp,
          interactionState: 'compact',
          permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'edit' },
          persistence: {
            strategy: 'backend_revision',
            hydrateEndpoint: `/api/edit/projects/${encodeURIComponent(pid)}/storyboard`,
          },
          data: {
            domain: 'edit',
            storyboardId: sb?.id ?? null,
            revisionNumber: Number(rev?.revision_number ?? 1),
            status: String(sb?.status ?? 'draft'),
            aspectRatio: ratio,
            scenes,
            approvedRevisionId: sb?.approved_revision_id ?? null,
          },
        });
      }
    } else {
      const sb = await tx.get<any>(
        `SELECT id, status, current_revision_id, approved_revision_id FROM cm_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [pid, params.userId],
      );
      const rev = sb?.current_revision_id
        ? await tx.get<any>(`SELECT id, revision_number, hierarchy_json FROM cm_storyboard_revisions WHERE id = ?`, [sb.current_revision_id])
        : null;
      const hier = safeJson<any>(rev?.hierarchy_json, {});
      const scenes: any[] = [];
      let cursor = 0;
      if (hier?.sequences?.length) {
        for (const seq of hier.sequences) {
          for (const sc of seq.scenes || []) {
            const d = Number(sc.durationSec || 5);
            scenes.push({
              id: String(sc.id || uid('sc')),
              sceneNumber: scenes.length + 1,
              title: String(sc.title || `Scene ${scenes.length + 1}`),
              durationSec: d,
              startSec: cursor,
              endSec: cursor + d,
              visualPrompt: sc.visualDescription || sc.visualPrompt || undefined,
              narration: sc.narration || undefined,
              cameraDirection: sc.cameraDirection || undefined,
              transition: sc.transition || undefined,
            });
            cursor += d;
          }
        }
      } else if (Array.isArray(params.structuredParts?.scenes)) {
        for (const sc of params.structuredParts!.scenes) {
          const d = Number(sc.durationSeconds || sc.durationSec || 4);
          scenes.push({
            id: `scene-${sc.shotNumber || sc.sceneNumber || scenes.length + 1}`,
            sceneNumber: Number(sc.shotNumber || sc.sceneNumber || scenes.length + 1),
            title: String(sc.title || `Shot ${scenes.length + 1}`),
            durationSec: d,
            startSec: cursor,
            endSec: cursor + d,
            visualPrompt: sc.visualPrompt || sc.visualDescription || undefined,
            narration: sc.narration || undefined,
            cameraDirection: sc.cameraMotion || sc.cameraDirection || undefined,
          });
          cursor += d;
        }
      }
      artifacts.push({
        id: `art-sb-create-${sb?.id || pid}`,
        type: 'STORYBOARD',
        projectId: pid,
        conversationId: cid,
        title: `Storyboard (${scenes.length} scenes)`,
        summary: rev
          ? `Revision v${rev.revision_number} · ${sb?.status || 'draft'}`
          : scenes.length > 0
            ? 'Interactive scene breakdown'
            : 'Ready to compile storyboard from script or add scenes',
        sourceRevisionId: rev?.id ?? null,
        currentRevisionId: rev?.id ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'create' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint: `/api/create/storyboards?projectId=${encodeURIComponent(pid)}`,
        },
        data: {
          domain: 'create',
          storyboardId: sb?.id ?? null,
          revisionNumber: Number(rev?.revision_number ?? 1),
          status: String(sb?.status ?? 'draft'),
          aspectRatio: ratio,
          scenes,
          approvedRevisionId: sb?.approved_revision_id ?? null,
        },
      });
    }
  }

  // 6. Timeline Editor Artifact & Pending Revision Diff
  if (needsTimeline) {
    if (params.domain === 'edit') {
      const tl = await tx.get<any>(
        `SELECT id, current_revision_id, duration_ms, aspect_ratio FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [pid, params.userId],
      );
      const rev = tl?.current_revision_id
        ? await tx.get<any>(`SELECT clips_json FROM em_timeline_revisions WHERE id = ?`, [tl.current_revision_id])
        : null;
      const clips = safeJson<any[]>(rev?.clips_json, []);
      const propRow = tl
        ? await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM em_edit_proposals WHERE timeline_id = ? AND user_id = ? AND status = 'proposed'`, [tl.id, params.userId])
        : { c: 0 };
      artifacts.push({
        id: `art-timeline-edit-${tl?.id || pid}`,
        type: 'TIMELINE_EDITOR',
        projectId: pid,
        conversationId: cid,
        title: 'Multi-Track Timeline Editor',
        summary: `${clips.length} clips · ${Math.round(Number(tl?.duration_ms || 0) / 1000)}s`,
        sourceRevisionId: tl?.current_revision_id ?? null,
        currentRevisionId: tl?.current_revision_id ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'edit' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint: `/api/edit/projects/${encodeURIComponent(pid)}/timeline`,
        },
        data: {
          domain: 'edit',
          timelineId: tl?.id ?? null,
          revisionId: tl?.current_revision_id ?? null,
          durationMs: Number(tl?.duration_ms ?? 0),
          aspectRatio: (tl?.aspect_ratio || ratio) as any,
          clipCount: clips.length,
          pendingProposalsCount: Number(propRow?.c ?? 0),
        },
      });
    } else {
      const tl = await tx.get<any>(
        `SELECT id, current_revision_id, duration_ms, aspect_ratio FROM cm_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [pid, params.userId],
      );
      const rev = tl?.current_revision_id
        ? await tx.get<any>(`SELECT clips_json FROM cm_timeline_revisions WHERE id = ?`, [tl.current_revision_id])
        : null;
      const clips = safeJson<any[]>(rev?.clips_json, []);
      artifacts.push({
        id: `art-timeline-create-${tl?.id || pid}`,
        type: 'TIMELINE_EDITOR',
        projectId: pid,
        conversationId: cid,
        title: 'Multi-Track Timeline Editor',
        summary: `${clips.length} clips · ${Math.round(Number(tl?.duration_ms || 0) / 1000)}s`,
        sourceRevisionId: tl?.current_revision_id ?? null,
        currentRevisionId: tl?.current_revision_id ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'create' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint: `/api/create/timelines?projectId=${encodeURIComponent(pid)}`,
        },
        data: {
          domain: 'create',
          timelineId: tl?.id ?? null,
          revisionId: tl?.current_revision_id ?? null,
          durationMs: Number(tl?.duration_ms ?? 0),
          aspectRatio: (tl?.aspect_ratio || ratio) as any,
          clipCount: clips.length,
          pendingProposalsCount: 0,
        },
      });
    }
  }

  // 7. Production Plan & Approval Artifact
  if (needsPlan) {
    const plan = await tx.get<any>(
      `SELECT id, current_revision_id, status FROM production_plans WHERE project_id = ? AND owner_user_id = ?`,
      [pid, params.userId],
    );
    const rev = plan?.current_revision_id
      ? await tx.get<any>(
          `SELECT id, revision_number, aspect_ratio, content_hash, validation_status FROM plan_revisions WHERE id = ? AND owner_user_id = ?`,
          [plan.current_revision_id, params.userId],
        )
      : null;
    const approval = rev
      ? await tx.get<any>(
          `SELECT id, approval_status, plan_hash FROM plan_approvals WHERE plan_revision_id = ? AND owner_user_id = ? ORDER BY approved_at DESC LIMIT 1`,
          [rev.id, params.userId],
        )
      : null;

    const approvalStatus =
      approval?.approval_status === 'approved' && approval.plan_hash === rev?.content_hash
        ? 'approved'
        : approval?.approval_status === 'revoked'
          ? 'revoked'
          : 'pending';

    artifacts.push({
      id: `art-plan-${plan?.id || pid}`,
      type: 'PRODUCTION_PLAN',
      projectId: pid,
      conversationId: cid,
      title: `Production Plan & Render Approval · Rev #${rev?.revision_number ?? 1}`,
      summary: approvalStatus === 'approved' ? 'Hash-locked & approved for cloud render' : 'Explicit approval required before rendering',
      sourceRevisionId: rev?.id ?? null,
      currentRevisionId: rev?.id ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
      interactionState: 'compact',
      permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'create' },
      persistence: {
        strategy: 'backend_revision',
        hydrateEndpoint: `/api/projects/${encodeURIComponent(pid)}/video`,
        revisionEntity: 'plan_revisions',
      },
      data: {
        domain: params.domain === 'edit' ? 'edit' : 'create',
        planId: plan?.id ?? null,
        revisionId: rev?.id ?? null,
        revisionNumber: Number(rev?.revision_number ?? 1),
        planHash: rev?.content_hash ?? null,
        aspectRatio: (rev?.aspect_ratio || ratio) as any,
        approvalStatus,
        cloudRenderConfigured: CLOUD_RENDER_WORKER_CONFIGURED,
        blockers: CLOUD_RENDER_WORKER_CONFIGURED ? [] : [RENDERING_UNAVAILABLE_MESSAGE],
        summaryLines: [
          `Plan status: ${plan?.status || 'draft'}`,
          `Validation: ${rev?.validation_status || 'pending'}`,
          approvalStatus === 'approved'
            ? `Approved hash ${String(rev?.content_hash || '').slice(0, 12)}`
            : 'Explicit user approval required on current plan hash',
        ],
      },
    });
  }

  // 8. Video Preview & Render Status Artifacts
  if (needsPreview || needsQa || needsExport) {
    const job = await tx.get<any>(
      `SELECT id, status, progress, error_user FROM render_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
      [pid, params.userId],
    );
    const out = job
      ? await tx.get<any>(`SELECT id, duration, qa_report FROM render_outputs WHERE job_id = ? ORDER BY created_at DESC LIMIT 1`, [job.id])
      : null;

    if (needsPreview && !(params.domain === 'edit' && hasGenerativeEditQaPreview)) {
      const qaObj = safeJson<Record<string, any>>(out?.qa_report, {});
      const qaPassed = Boolean(job?.status === 'completed' && qaObj?.passed !== false);
      artifacts.push({
        id: `art-preview-${job?.id || pid}`,
        type: 'VIDEO_PREVIEW',
        projectId: pid,
        conversationId: cid,
        title: `Video Preview (${ratio})`,
        summary: job?.status === 'completed' ? (qaPassed ? 'Validated render output' : 'Draft output') : 'Ratio-locked interactive preview',
        sourceRevisionId: job?.id ?? null,
        currentRevisionId: job?.id ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: false, canApprove: true, canExport: true, modeDomain: params.domain === 'edit' ? 'edit' : 'create' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint: `/api/projects/${encodeURIComponent(pid)}/video`,
        },
        data: {
          domain: params.domain === 'edit' ? 'edit' : 'create',
          aspectRatio: ratio,
          durationSec: Number(out?.duration || 30),
          previewKind: job?.status === 'completed' && qaPassed ? 'final' : 'draft',
          videoUrl: job?.status === 'completed' && out ? `/api/render-jobs/${encodeURIComponent(job.id)}/output` : null,
          posterUrl: null,
          storyboardImageUrl: null,
          qaPassed,
          renderJobId: job?.id ?? null,
        },
      });
    }

    if (!(params.domain === 'edit' && hasGenerativeEditExecution) && (params.unifiedIntents.includes('RENDER_REQUEST') || job)) {
      if (job || params.unifiedIntents.includes('RENDER_REQUEST')) {
        artifacts.push({
          id: `art-render-${job?.id || pid}`,
          type: 'RENDER_STATUS',
          projectId: pid,
          conversationId: cid,
          title: 'Cloud Render Status',
          summary: job ? `${job.status} (${job.progress ?? 0}%)` : CLOUD_RENDER_WORKER_CONFIGURED ? 'Ready to queue after approval' : 'Cloud render blocked (unconfigured)',
          sourceRevisionId: job?.id ?? null,
          currentRevisionId: job?.id ?? null,
          createdAt: timestamp,
          updatedAt: timestamp,
          interactionState: 'compact',
          permissions: { canEdit: false, canApprove: true, canExport: true, modeDomain: params.domain === 'edit' ? 'edit' : 'create' },
          persistence: {
            strategy: 'backend_revision',
            hydrateEndpoint: job ? `/api/render-jobs/${encodeURIComponent(job.id)}` : `/api/create/render/monitor?projectId=${encodeURIComponent(pid)}`,
          },
          data: {
            domain: params.domain === 'edit' ? 'edit' : 'create',
            jobId: job?.id ?? null,
            status: String(job?.status || (CLOUD_RENDER_WORKER_CONFIGURED ? 'awaiting_approval' : 'blocked')),
            progressPct: Number(job?.progress ?? 0),
            stageLabel: job ? String(job.status) : CLOUD_RENDER_WORKER_CONFIGURED ? 'Awaiting approval' : 'Worker unconfigured',
            cloudRenderConfigured: CLOUD_RENDER_WORKER_CONFIGURED,
            outputUrl: job?.status === 'completed' && out ? `/api/render-jobs/${encodeURIComponent(job.id)}/output` : null,
            errorMessage: job?.error_user ?? (!CLOUD_RENDER_WORKER_CONFIGURED ? RENDERING_UNAVAILABLE_MESSAGE : null),
          },
        });
      }
    }

    if (needsQa && !(params.domain === 'edit' && hasGenerativeEditQaPreview)) {
      artifacts.push({
        id: `art-qa-${pid}`,
        type: 'QA_REPORT',
        projectId: pid,
        conversationId: cid,
        title: 'Production QA & Validation Report',
        summary: job?.status === 'completed' ? 'Output QA recorded' : 'Pre-render readiness checks',
        sourceRevisionId: job?.id ?? null,
        currentRevisionId: job?.id ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: false, canApprove: false, canExport: false, modeDomain: params.domain === 'edit' ? 'edit' : 'create' },
        persistence: { strategy: 'backend_revision' },
        data: {
          domain: params.domain === 'edit' ? 'edit' : 'create',
          overallStatus: CLOUD_RENDER_WORKER_CONFIGURED ? (job?.status === 'completed' ? 'pass' : 'pending') : 'warn',
          checks: [
            {
              id: 'cloud-worker',
              label: 'Cloud Render Worker',
              passed: CLOUD_RENDER_WORKER_CONFIGURED,
              detail: CLOUD_RENDER_WORKER_CONFIGURED ? 'Worker available' : 'Fail-closed: no cloud worker configured',
            },
            {
              id: 'render-output',
              label: 'Output Validation',
              passed: Boolean(out),
              detail: out ? `Validated output (${Number(out.duration || 0).toFixed(1)}s)` : 'No completed output yet',
            },
          ],
          limitations: CLOUD_RENDER_WORKER_CONFIGURED ? [] : [RENDERING_UNAVAILABLE_MESSAGE],
        },
      });
    }

    if (needsExport) {
      const exportsTable = params.domain === 'edit' ? 'em_platform_exports' : 'cm_platform_exports';
      const exRows = await tx.all<any>(
        `SELECT id, platform, aspect_ratio, status, output_asset_id, output_checksum FROM ${exportsTable} WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 10`,
        [pid, params.userId],
      );
      artifacts.push({
        id: `art-export-${pid}`,
        type: 'EXPORT_CARD',
        projectId: pid,
        conversationId: cid,
        title: `Platform Exports (${exRows.length})`,
        summary: 'Prepare social cut variants safely',
        sourceRevisionId: null,
        currentRevisionId: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        interactionState: 'compact',
        permissions: { canEdit: true, canApprove: false, canExport: true, modeDomain: params.domain === 'edit' ? 'edit' : 'create' },
        persistence: {
          strategy: 'backend_revision',
          hydrateEndpoint:
            params.domain === 'edit'
              ? `/api/edit/projects/${encodeURIComponent(pid)}/exports`
              : `/api/create/exports?projectId=${encodeURIComponent(pid)}`,
        },
        data: {
          domain: params.domain === 'edit' ? 'edit' : 'create',
          projectId: pid,
          exports: exRows.map((e: any) => ({
            id: String(e.id),
            platform: String(e.platform),
            aspectRatio: (e.aspect_ratio || ratio) as any,
            status: String(e.status || 'queued'),
            downloadUrl: e.output_asset_id ? `/api/storage/download/${encodeURIComponent(e.output_asset_id)}` : null,
            checksum: e.output_checksum || null,
          })),
          supportedPlatforms: ['youtube', 'youtube_shorts', 'instagram_reels', 'tiktok', 'linkedin'],
        },
      });
    }
  }

  // 9. Reverse Engineering typed fallback ONLY if no Generative UI artifacts were produced
  if (params.domain === 'reverse_engineering' && (!Array.isArray(params.structuredParts?.generativeArtifacts) || params.structuredParts.generativeArtifacts.length === 0)) {
    const sa = params.structuredParts?.styleArtifact;
    artifacts.push({
      id: `art-re-ref-${sa?.styleId || pid}`,
      type: 'REFERENCE_ANALYSIS',
      projectId: pid,
      conversationId: cid,
      title: `Reference Analysis · ${sa?.styleName || '14-Domain Style Lab'}`,
      summary: sa
        ? `${sa.coverage?.overallApplicableCoveragePct ?? 0}% coverage across 14 domains`
        : 'Attach reference media via + to extract evidence-backed properties across 14 domains',
      sourceRevisionId: null,
      currentRevisionId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      interactionState: 'compact',
      permissions: { canEdit: true, canApprove: true, canExport: false, modeDomain: 'reverse_engineering' },
      persistence: { strategy: 'backend_revision' },
      data: {
        analysisSetId: params.structuredParts?.latestSet?.id ?? null,
        styleId: sa?.styleId ?? null,
        styleName: String(sa?.styleName || '14-Domain Style Profile'),
        sourcesCount: Array.isArray(sa?.sources) ? sa.sources.length : 0,
        measuredCapabilitiesCount: Array.isArray(sa?.analyzerCapabilities)
          ? sa.analyzerCapabilities.filter((c: any) => c.state === 'measured').length
          : 0,
        coveragePct: sa?.coverage?.overallApplicableCoveragePct ?? null,
        recurringTraits: [],
        conflictsCount: 0,
      },
    });
  }

  return sanitizeServerArtifacts(artifacts);
}

export class UnifiedOrchestratorResponder implements AssistantResponder {
  async generateResponse(prompt: string, context: ResponderContext): Promise<ResponderResult> {
    // 1. Inspect signals and classify intent with server-side entitlement verification
    const preflight = await withTransaction(
      { tenantId: context.userId, userId: context.userId, roleContext: 'api', purpose: 'unified_intent_classification' },
      async (tx) => {
        const userRow = (await tx.get<{ id: string; email: string; role: 'admin' | 'user' }>(
          `SELECT id, email, role FROM users WHERE id = ?`,
          [context.userId],
        )) ?? { id: context.userId, email: '', role: 'user' as const };

        const [createAccess, editAccess, reAccess] = await Promise.all([
          resolveCreateModeAccessTx(tx, userRow),
          resolveEditModeAccessTx(tx, userRow),
          resolveReverseEngineeringAccessTx(tx, userRow),
        ]);

        const editMediaRow = context.projectId
          ? await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM em_project_media WHERE project_id = ? AND user_id = ?`, [context.projectId, context.userId])
          : { c: 0 };

        const reStyleRow = await tx.get<{ id: string }>(
          `SELECT id FROM re_style_profiles WHERE user_id = ? AND is_archived = FALSE LIMIT 1`,
          [context.userId],
        );

        let hasEditAttachments = false;
        let hasRefAttachments = false;
        if (context.attachments && context.attachments.length > 0) {
          for (const aid of context.attachments) {
            const role = context.attachmentRoles?.[aid];
            if (role === 'raw_footage' || role === 'b_roll') hasEditAttachments = true;
            if (role === 'reference_video' || role === 'reference_image') hasRefAttachments = true;
            const asset = await tx.get<{ kind: string }>(`SELECT kind FROM project_assets WHERE id = ? AND user_id = ?`, [aid, context.userId]);
            if (asset?.kind === 'reference_video' || asset?.kind === 'reference_image') hasRefAttachments = true;
          }
        }

        const classified = classifyUnifiedPrompt(prompt, {
          hasEditMedia: Number(editMediaRow?.c ?? 0) > 0,
          hasEditAttachments,
          hasRefAttachments,
          hasSelectionClips: Boolean(Array.isArray((context.selectionContext as any)?.clipIds) && (context.selectionContext as any).clipIds.length > 0),
          hasReActiveStyle: Boolean(reStyleRow?.id),
        });

        return {
          createAccess,
          editAccess,
          reAccess,
          classified,
        };
      },
    );

    const { domain, unifiedIntents } = preflight.classified;
    let effectiveDomain: UnifiedDomain = domain;
    let baseResult: ResponderResult;

    // 2. Enforce authorization fail-closed & delegate cleanly to domain responder
    if (domain === 'reverse_engineering') {
      if (!preflight.reAccess.authorized) {
        return {
          content: `Reverse Engineering access unavailable: ${preflight.reAccess.reason || 'Verification required.'}`,
          structured_parts: { unifiedIntents, mode: 'blocked', artifacts: [] },
        };
      }
      baseResult = await new ReverseEngineeringResponder().generateResponse(prompt, context);
    } else if (domain === 'edit') {
      if (!preflight.editAccess.authorized) {
        return {
          content: `Edit capability requires workspace access: ${preflight.editAccess.reason || 'Not enabled for this account.'}`,
          structured_parts: { unifiedIntents, mode: 'blocked', artifacts: [] },
        };
      }
      baseResult = await new EditModeResponder().generateResponse(prompt, context);
    } else if (preflight.createAccess.authorized) {
      baseResult = await new CreateModeResponder().generateResponse(prompt, context);
    } else {
      effectiveDomain = 'general';
      baseResult = await new RealResponder().generateResponse(prompt, context);
    }

    // 3. Emit typed validated ConversationArtifacts backed by authoritative DB revisions
    const artifacts = await withTransaction(
      { tenantId: context.userId, userId: context.userId, roleContext: 'api', purpose: 'unified_build_artifacts' },
      (tx) =>
        buildArtifactsForStructuredResultTx(tx, {
          userId: context.userId,
          projectId: context.projectId,
          conversationId: context.conversationId,
          domain: effectiveDomain,
          unifiedIntents,
          structuredParts: (baseResult.structured_parts as Record<string, any>) || null,
        }),
    );

    return {
      ...baseResult,
      structured_parts: {
        ...(baseResult.structured_parts || {}),
        unifiedIntents,
        mode: effectiveDomain === 'general' ? baseResult.structured_parts?.mode : effectiveDomain,
        artifacts,
      },
      metadata: {
        ...(baseResult.metadata || {}),
        unifiedDomain: effectiveDomain,
        unifiedIntents,
      },
    };
  }
}
