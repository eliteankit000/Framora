import React from 'react';
import { Download, Loader2, Share2 } from 'lucide-react';
import type { ExportCardArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const ExportArtifactView: React.FC<{
  artifact: ExportCardArtifact;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  defaultExpanded?: boolean;
}> = ({ artifact, createController, editController, defaultExpanded = false }) => {
  const isEdit = artifact.data.domain === 'edit';
  const liveExports = isEdit
    ? (editController?.exportsData?.exports || []).map((e: any) => ({
        id: String(e.id),
        platform: String(e.platform),
        aspectRatio: e.aspect_ratio || '9:16',
        status: String(e.status || 'queued'),
        downloadUrl: e.downloadUrl || (e.output_asset_id ? `/api/storage/download/${encodeURIComponent(e.output_asset_id)}` : null),
        checksum: e.output_checksum || null,
      }))
    : (createController?.exportsData?.exports || []).map((e: any) => ({
        id: String(e.id),
        platform: String(e.platform),
        aspectRatio: e.aspect_ratio || '9:16',
        status: String(e.status || 'queued'),
        downloadUrl: e.downloadUrl || (e.output_asset_id ? `/api/storage/download/${encodeURIComponent(e.output_asset_id)}` : null),
        checksum: e.output_checksum || null,
      }));

  const exportsList = liveExports.length > 0 ? liveExports : artifact.data.exports;
  const busy = isEdit ? editController?.busyAction : createController?.busyAction;

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      defaultExpanded={defaultExpanded}
      icon={<Share2 size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${exportsList.length} variants`}
      onRefresh={() => (isEdit ? editController?.refresh() : createController?.refresh())}
      refreshing={Boolean(isEdit ? editController?.loading : createController?.loading)}
      compactSummary={
        <span className="truncate block">
          Create safe-zone social exports ({artifact.data.supportedPlatforms.slice(0, 4).join(', ')})
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="flex flex-wrap gap-1.5">
            {artifact.data.supportedPlatforms.map((platform) => (
              <button
                key={platform}
                type="button"
                disabled={busy === `export-${platform}`}
                onClick={() =>
                  void (isEdit ? editController?.createSocialExport(platform) : createController?.createSocialExport(platform))
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer disabled:opacity-45"
              >
                {busy === `export-${platform}` && <Loader2 size={10.5} className="animate-spin" />}
                <span>Prepare {platform.replace(/_/g, ' ')}</span>
              </button>
            ))}
          </div>

          {exportsList.length === 0 ? (
            <div className="p-3 rounded-md border border-dashed border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)]">
              No platform export variants generated yet. Select a target format above cleanly (requires validated composition/render).
            </div>
          ) : (
            <div className="space-y-1.5">
              {exportsList.map((ex) => (
                <div
                  key={ex.id}
                  className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold text-[var(--cc-text)]">
                      {ex.platform} ({ex.aspectRatio})
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                      {ex.status}
                      {ex.checksum ? ` · sha256:${String(ex.checksum).slice(0, 10)}` : ''}
                    </div>
                  </div>
                  {ex.downloadUrl && (
                    <a
                      href={ex.downloadUrl}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]"
                    >
                      <Download size={11} />
                      <span>Download</span>
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
