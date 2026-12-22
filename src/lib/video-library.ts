import { api, workspaceApi } from './api';
import { editStudioApi } from './edit-mode-api';
import { reverseEngineeringApi } from './reverse-engineering-api';

export type VideoSourceType = 'created' | 'edited' | 'reversed';
export type VideoLibraryFilter = 'all' | VideoSourceType;

export interface UserVideoItem {
  id: string;
  sourceId: string;
  projectId?: string;
  title: string;
  createdAt: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
  videoUrl: string;
  type: VideoSourceType;
  typeLabel: 'Created' | 'Edited' | 'Reversed';
  aspectRatio?: string;
}

export interface ListUserVideosParams {
  limit?: number;
  cursor?: string | null;
  filter?: VideoLibraryFilter;
}

export interface ListUserVideosResult {
  videos: UserVideoItem[];
  nextCursor: string | null;
  hasMore: boolean;
  warnings: string[];
}

function toTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function normalizeJobDurationSec(raw: any): number | null {
  const candidate =
    raw?.duration_sec ??
    raw?.duration ??
    raw?.measured_duration_sec ??
    raw?.target_duration_sec;
  const n = Number(candidate);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function formatVideoDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return '—';
  const rounded = Math.round(sec);
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function formatVideoDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Fetches user-owned MP4 videos from existing authenticated FRAMORA endpoints:
 * - Created: GET /api/render-jobs (completed/output_count > 0 -> /api/render-jobs/:id/output)
 * - Reversed: GET /api/reverse-engineering/styles (latestPreview -> /api/reverse-engineering/previews/:id/media/video)
 * - Edited: cursor-paginated GET /api/projects -> /api/edit/projects/:projectId/jobs & /exports (for loaded page only)
 *
 * Returns partial results if individual capability-gated routes fail; throws only if every available source fails.
 */
export async function listUserVideos(params: ListUserVideosParams = {}): Promise<ListUserVideosResult> {
  const limit = Math.min(40, Math.max(1, params.limit ?? 12));
  const cursor = params.cursor ?? null;
  const filter: VideoLibraryFilter = params.filter ?? 'all';
  const warnings: string[] = [];
  const collected: UserVideoItem[] = [];
  const seenUrls = new Set<string>();

  const pushUnique = (item: UserVideoItem) => {
    if (!item.videoUrl || seenUrls.has(item.videoUrl)) return;
    seenUrls.add(item.videoUrl);
    collected.push(item);
  };

  const wantCreated = filter === 'all' || filter === 'created';
  const wantReversed = filter === 'all' || filter === 'reversed';
  const wantEdited = filter === 'all' || filter === 'edited';

  // Fetch initial non-paginated sources only on first page load; subsequent cursor pages load project-scoped edit outputs.
  const jobsPromise =
    wantCreated && !cursor
      ? api.get<{ jobs: any[] }>(`/api/render-jobs?limit=${Math.min(100, Math.max(limit * 2, 12))}`)
      : Promise.resolve(null);

  const reStylesPromise =
    wantReversed && !cursor ? reverseEngineeringApi.listStyles() : Promise.resolve(null);

  const projectsPromise = wantEdited
    ? workspaceApi.listProjects({ limit, cursor: cursor ?? undefined })
    : Promise.resolve(null);

  const [jobsRes, reRes, projRes] = await Promise.allSettled([
    jobsPromise,
    reStylesPromise,
    projectsPromise,
  ]);

  let attemptedCount = 0;
  let failedCount = 0;

  if (wantCreated && !cursor) {
    attemptedCount++;
    if (jobsRes.status === 'fulfilled' && jobsRes.value) {
      for (const job of jobsRes.value.jobs || []) {
        const hasOutput = job.status === 'completed' || Number(job.output_count ?? 0) > 0;
        if (!hasOutput || !job.id) continue;
        pushUnique({
          id: `render-${job.id}`,
          sourceId: String(job.id),
          projectId: job.project_id ? String(job.project_id) : undefined,
          title: String(job.project_name || 'Created Video').trim() || 'Created Video',
          createdAt: String(job.finished_at || job.updated_at || job.created_at || ''),
          durationSec: normalizeJobDurationSec(job),
          thumbnailUrl: `/api/render-jobs/${encodeURIComponent(String(job.id))}/storyboard`,
          videoUrl: `/api/render-jobs/${encodeURIComponent(String(job.id))}/output`,
          type: 'created',
          typeLabel: 'Created',
        });
      }
    } else if (jobsRes.status === 'rejected') {
      failedCount++;
      warnings.push('Could not load created render outputs');
    }
  }

  if (wantReversed && !cursor) {
    attemptedCount++;
    if (reRes.status === 'fulfilled' && reRes.value) {
      for (const style of reRes.value.styles || []) {
        const prev = style.latestPreview;
        if (!prev?.id) continue;
        const isReady =
          prev.status === 'completed' ||
          prev.status === 'ready' ||
          Boolean(prev.video_storage_key);
        if (!isReady) continue;
        pushUnique({
          id: `re-preview-${prev.id}`,
          sourceId: String(prev.id),
          projectId: style.project_id ? String(style.project_id) : undefined,
          title: String(style.display_name || style.name || 'Reversed Style Preview').trim() || 'Reversed Style Preview',
          createdAt: String(prev.completed_at || prev.created_at || style.updated_at || ''),
          durationSec: normalizeJobDurationSec(prev),
          thumbnailUrl: prev.poster_storage_key
            ? `/api/reverse-engineering/previews/${encodeURIComponent(String(prev.id))}/media/poster`
            : null,
          videoUrl: `/api/reverse-engineering/previews/${encodeURIComponent(String(prev.id))}/media/video`,
          type: 'reversed',
          typeLabel: 'Reversed',
          aspectRatio: prev.aspect_ratio ? String(prev.aspect_ratio) : undefined,
        });
      }
    } else if (reRes.status === 'rejected') {
      const status = (reRes.reason as any)?.status;
      if (status !== 403 && status !== 404) {
        failedCount++;
        warnings.push('Could not load reverse-engineered preview videos');
      }
    }
  }

  let nextCursor: string | null = null;
  if (wantEdited) {
    attemptedCount++;
    if (projRes.status === 'fulfilled' && projRes.value) {
      const projects = projRes.value.projects || [];
      nextCursor = projRes.value.nextCursor ?? null;
      const editPageTargets = projects.slice(0, limit);
      const editLists = await Promise.allSettled(
        editPageTargets.map(async (p) => {
          const [jobsOut, exportsOut] = await Promise.allSettled([
            editStudioApi.listJobs(p.id),
            editStudioApi.listExports(p.id),
          ]);
          return { p, jobsOut, exportsOut };
        }),
      );
      for (const entry of editLists) {
        if (entry.status !== 'fulfilled') continue;
        const { p, jobsOut, exportsOut } = entry.value;
        const projectTitle = String(p.title || p.name || 'Edited Video').trim() || 'Edited Video';
        if (exportsOut.status === 'fulfilled') {
          for (const exp of exportsOut.value.exports || []) {
            if (!exp.downloadUrl) continue;
            pushUnique({
              id: `edit-export-${exp.id}`,
              sourceId: String(exp.id),
              projectId: p.id,
              title: projectTitle,
              createdAt: String(exp.completed_at || exp.created_at || p.updated_at || ''),
              durationSec: normalizeJobDurationSec(exp) ?? p.target_duration_sec ?? null,
              thumbnailUrl: null,
              videoUrl: String(exp.downloadUrl),
              type: 'edited',
              typeLabel: 'Edited',
              aspectRatio: exp.aspect_ratio || p.aspect_ratio,
            });
          }
        }
        if (jobsOut.status === 'fulfilled') {
          for (const job of jobsOut.value.jobs || []) {
            if (!job.downloadUrl) continue;
            pushUnique({
              id: `edit-job-${job.id}`,
              sourceId: String(job.id),
              projectId: p.id,
              title: projectTitle,
              createdAt: String(job.finished_at || job.updated_at || job.created_at || p.updated_at || ''),
              durationSec: normalizeJobDurationSec(job) ?? p.target_duration_sec ?? null,
              thumbnailUrl: null,
              videoUrl: String(job.downloadUrl),
              type: 'edited',
              typeLabel: 'Edited',
              aspectRatio: p.aspect_ratio,
            });
          }
        }
      }
    } else if (projRes.status === 'rejected') {
      failedCount++;
      warnings.push('Could not load project edit outputs');
    }
  }

  if (attemptedCount > 0 && failedCount === attemptedCount && collected.length === 0) {
    throw new Error(warnings[0] || 'Unable to load your videos');
  }

  collected.sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt));

  return {
    videos: collected,
    nextCursor,
    hasMore: Boolean(nextCursor),
    warnings,
  };
}
