import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { EditExportsPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';

const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YouTube (16:9)',
  youtube_shorts: 'YouTube Shorts (9:16)',
  instagram_reels: 'Instagram Reels (9:16)',
  tiktok: 'TikTok (9:16)',
  facebook: 'Facebook (1:1)',
  linkedin: 'LinkedIn (16:9)',
  pinterest: 'Pinterest (9:16)',
  snapchat: 'Snapchat (9:16)',
  x: 'X (16:9)',
};

export const EditExportsArtifactView: React.FC<
  GenerativeArtifactViewProps<EditExportsPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(['youtube_shorts', 'instagram_reels', 'tiktok']);
  const [cropStrategy, setCropStrategy] = useState<'smart_center' | 'scale_pad'>('smart_center');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const togglePlatform = (p: string) => {
    setSelectedPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const runAct = async (key: string, actionId: string, params: Record<string, any>) => {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await onAction(actionId, params);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const r = payload.readiness;

  return (
    <div data-testid="edit-exports-artifact" className="space-y-3 text-xs text-zinc-200">
      {/* Operational Readiness & Security Header */}
      <div className="space-y-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Share2 className="h-3.5 w-3.5 text-[#D97757]" />
            <span className="font-semibold text-white">Platform Exports &amp; Readiness · {payload.projectTitle}</span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                r.readyForProductionExport
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              }`}
            >
              {r.readyForProductionExport ? 'PRODUCTION READY' : 'PRECONDITIONS REQUIRED'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {r.staleJobsCount > 0 && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void runAct('recover', 'recover_stale_edit_jobs', { projectId: payload.projectId })}
                className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10.5px] text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Recover {r.staleJobsCount} Stale Job(s)
              </button>
            )}
            {payload.latestFailedJobId && (
              <button
                type="button"
                disabled={!r.workerConfigured || busyKey !== null}
                onClick={() =>
                  void runAct('retry', 'retry_edit_job', {
                    projectId: payload.projectId,
                    jobId: payload.latestFailedJobId!,
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.1] disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                Retry Failed Job
              </button>
            )}
            {payload.latestActiveJobId && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() =>
                  void runAct('cancel', 'cancel_edit_job', {
                    projectId: payload.projectId,
                    jobId: payload.latestActiveJobId!,
                  })
                }
                className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[10.5px] text-rose-200 hover:bg-rose-500/25 cursor-pointer"
              >
                <XCircle className="h-3 w-3" />
                Cancel Active Job
              </button>
            )}
          </div>
        </div>

        {/* Compliance Scorecard Badges */}
        <div className="flex flex-wrap gap-1.5 text-[10.5px] font-mono">
          {[
            { label: 'Tenant Isolated', ok: r.tenantIsolationVerified },
            { label: 'Usage Rights Confirmed', ok: r.rightsConfirmedAll },
            { label: 'Approved Manifest Lock', ok: r.approvedManifestActive },
            { label: 'Verified Draft QA', ok: r.verifiedDraftReady },
            { label: 'FFmpeg Worker Active', ok: r.workerConfigured && r.ffmpegAvailable },
          ].map((chk) => (
            <span
              key={chk.label}
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${
                chk.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-white/[0.08] bg-white/[0.02] text-zinc-400'
              }`}
            >
              {chk.ok ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <AlertTriangle className="h-3 w-3 text-amber-400" />}
              {chk.label}
            </span>
          ))}
        </div>

        {r.blockers.length > 0 && (
          <div className="space-y-0.5 rounded border border-amber-500/25 bg-amber-500/[0.05] px-2.5 py-1.5 text-[10.5px] text-amber-200">
            {r.blockers.map((b, i) => (
              <div key={i}>• {b}</div>
            ))}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Multi-Platform Selector + Batch Export */}
      <div className="space-y-2 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <ShieldCheck className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Multi-Platform Adaptation &amp; Safe-Zone Targets</span>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={cropStrategy}
              onChange={(e) => setCropStrategy(e.target.value === 'scale_pad' ? 'scale_pad' : 'smart_center')}
              className="rounded border border-white/[0.1] bg-black/40 px-2 py-1 text-[10.5px] text-zinc-200 focus:border-[#D97757] focus:outline-none"
            >
              <option value="smart_center">Smart Crop Center (Fill)</option>
              <option value="scale_pad">Scale + Pad (Fit Full)</option>
            </select>
            <button
              type="button"
              disabled={!r.readyForProductionExport || selectedPlatforms.length === 0 || busyKey !== null}
              onClick={() =>
                void runAct('batch-export', 'create_platform_export', {
                  projectId: payload.projectId,
                  platforms: selectedPlatforms,
                  cropStrategy,
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[#D97757] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#c86747] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              {busyKey === 'batch-export' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Share2 className="h-3 w-3" />}
              Export Selected ({selectedPlatforms.length})
            </button>
          </div>
        </div>

        <div className="grid gap-1.5 sm:grid-cols-3">
          {payload.platforms.map((p) => {
            const active = selectedPlatforms.includes(p.platform);
            return (
              <button
                key={p.platform}
                type="button"
                onClick={() => togglePlatform(p.platform)}
                className={`flex flex-col items-start gap-0.5 rounded border p-2 text-left transition cursor-pointer ${
                  active
                    ? 'border-[#D97757] bg-[#D97757]/15 text-white'
                    : 'border-white/[0.07] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1 font-medium text-zinc-100">
                  <span>{PLATFORM_LABELS[p.platform] || p.platform}</span>
                  {active ? <Check className="h-3 w-3 text-[#D97757]" /> : null}
                </div>
                <div className="text-[10px] font-mono text-zinc-400">
                  {p.resolution} · max {p.maxDurationSec}s
                </div>
                <div className="text-[10px] text-zinc-500">{p.safeZoneLabel}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Export History */}
      <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
        <div className="text-[11px] font-medium text-zinc-300">
          Verified Social Exports History ({payload.exports.length})
        </div>
        {payload.exports.length === 0 ? (
          <div className="rounded border border-dashed border-white/[0.08] px-3 py-2 text-[10.5px] text-zinc-400">
            No social exports generated yet. Select platforms above once a VERIFIED_DRAFT exists.
          </div>
        ) : (
          <div className="space-y-1">
            {payload.exports.map((ex) => (
              <div
                key={ex.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/[0.06] bg-black/25 px-2.5 py-1.5 text-[10.5px]"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[9.5px] font-mono uppercase ${
                      ex.status === 'completed'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : ex.status === 'failed'
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                          : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {ex.status}
                  </span>
                  <span className="font-medium text-zinc-100">{PLATFORM_LABELS[ex.platform] || ex.platform}</span>
                  <span className="font-mono text-zinc-400">
                    {ex.resolution} · {ex.cropStrategy}
                  </span>
                  {ex.outputChecksum ? (
                    <span className="font-mono text-[10px] text-zinc-500">sha256:{ex.outputChecksum.slice(0, 10)}</span>
                  ) : null}
                  {ex.errorMessage ? <span className="text-rose-300">· {ex.errorMessage}</span> : null}
                </div>
                {ex.status === 'completed' && ex.downloadUrl ? (
                  <a
                    href={ex.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Download className="h-3 w-3" />
                    Download MP4
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
