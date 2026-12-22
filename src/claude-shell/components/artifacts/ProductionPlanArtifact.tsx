import React from 'react';
import { AlertTriangle, CheckCircle2, Film, Loader2, Lock, ShieldCheck, Unlock } from 'lucide-react';
import type { ProductionPlanArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const ProductionPlanArtifactView: React.FC<{
  artifact: ProductionPlanArtifact;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  defaultExpanded?: boolean;
}> = ({ artifact, createController, editController, defaultExpanded = true }) => {
  const isEdit = artifact.data.domain === 'edit';
  const liveRev = isEdit ? editController?.activeStoryboardRev : createController?.videoState?.revision;
  const liveApproval = isEdit ? editController?.sbData?.latestApproval : createController?.videoState?.approval;

  const currentHash = liveRev?.content_hash ?? artifact.data.planHash;
  const revNumber = Number(liveRev?.revision_number ?? artifact.data.revisionNumber ?? 1);

  const liveApproved = isEdit
    ? Boolean(
        liveApproval &&
          liveRev &&
          liveApproval.storyboard_revision_id === liveRev.id &&
          liveApproval.approval_status === 'approved',
      )
    : Boolean(
        liveApproval &&
          liveRev &&
          liveApproval.plan_revision_id === liveRev.id &&
          liveApproval.plan_hash === liveRev.content_hash &&
          liveApproval.approval_status === 'approved',
      );

  const staleWarning = isEdit
    ? Boolean(liveApproval && liveRev && liveApproval.storyboard_revision_id !== liveRev.id)
    : Boolean(
        liveApproval &&
          liveRev &&
          (liveApproval.plan_revision_id !== liveRev.id || liveApproval.plan_hash !== liveRev.content_hash),
      );

  const cloudConfigured = isEdit
    ? Boolean(editController?.capabilities?.providers?.ffmpegAvailable ?? artifact.data.cloudRenderConfigured)
    : Boolean(createController?.capabilities?.providers?.cloudRenderConfigured ?? artifact.data.cloudRenderConfigured);

  const busy = isEdit ? editController?.busyAction : createController?.busyAction;

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      defaultExpanded={defaultExpanded}
      icon={<ShieldCheck size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={
        liveApproved
          ? `Approved · ${String(currentHash || '').slice(0, 8)}`
          : staleWarning
            ? 'Approval Invalidated (Plan Changed)'
            : `Awaiting Approval · Rev #${revNumber}`
      }
      badgeTone={liveApproved ? 'success' : staleWarning ? 'danger' : 'warn'}
      onRefresh={() => (isEdit ? editController?.refresh() : createController?.refresh())}
      refreshing={Boolean(isEdit ? editController?.loading : createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {liveApproved
            ? 'Exact plan hash approved. Cloud render unlocked when worker is configured.'
            : 'Explicit user approval on exact plan revision hash required before cloud render.'}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
              <span className="text-[var(--cc-text)]">Revision #{revNumber} · {artifact.data.aspectRatio}</span>
              <span className="text-[var(--cc-muted)]">hash: {String(currentHash || 'pending').slice(0, 12)}</span>
            </div>
            {artifact.data.summaryLines.map((line, i) => (
              <div key={i} className="text-[11px] text-[var(--cc-muted)]">
                • {line}
              </div>
            ))}
          </div>

          {staleWarning && (
            <div className="p-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[11px] flex items-center gap-2">
              <AlertTriangle size={13} className="shrink-0" />
              <span>Plan changed after prior approval. Previous approval is invalidated; review and approve the new hash below.</span>
            </div>
          )}

          {!cloudConfigured && (
            <div className="p-2.5 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-300 text-[11px] flex items-center gap-2">
              <AlertTriangle size={13} className="shrink-0" />
              <span>Cloud render worker is not configured in this environment (cloud rendering fails closed until configured).</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="artifact-approve-plan-btn"
              disabled={liveApproved || !liveRev || busy === 'approve-plan' || busy === 'approve-manifest'}
              onClick={() =>
                void (isEdit ? editController?.compileAndApproveManifest() : createController?.approveProductionPlan())
              }
              className="cc-btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-control text-[11.5px] font-medium disabled:opacity-45 cursor-pointer"
            >
              {busy === 'approve-plan' || busy === 'approve-manifest' ? (
                <Loader2 size={12} className="animate-spin" />
              ) : liveApproved ? (
                <CheckCircle2 size={12} />
              ) : (
                <Unlock size={12} />
              )}
              <span>{liveApproved ? 'Current Plan Hash Approved' : 'Approve Exact Plan Hash'}</span>
            </button>

            {!isEdit && createController && (
              <button
                type="button"
                data-testid="artifact-preflight-btn"
                disabled={!liveRev || busy === 'preflight'}
                onClick={() => void createController.runPreflight()}
                className="px-3 py-1.5 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11.5px] text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
              >
                Run Render Preflight QA
              </button>
            )}

            <button
              type="button"
              data-testid="artifact-submit-render-btn"
              disabled={!liveApproved || !cloudConfigured || busy === 'render' || busy === 'exec-edit'}
              onClick={() =>
                void (isEdit ? editController?.executeApprovedEdit() : createController?.submitCloudRender())
              }
              title={
                !liveApproved
                  ? 'Approve current plan hash first'
                  : !cloudConfigured
                    ? 'Cloud render worker unconfigured'
                    : 'Submit approved cloud render'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-[11.5px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] disabled:opacity-45 cursor-pointer"
            >
              {!liveApproved ? <Lock size={12} /> : <Film size={12} />}
              <span>{isEdit ? 'Execute Approved Edit' : 'Submit Cloud Render'}</span>
            </button>
          </div>
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
