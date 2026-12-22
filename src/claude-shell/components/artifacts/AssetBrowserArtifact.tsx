import React, { useRef, useState } from 'react';
import { Eye, FolderOpen, Loader2, Search, Trash2, Upload, X } from 'lucide-react';
import { api, workspaceApi } from '../../../lib/api';
import type { AssetBrowserArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const AssetBrowserArtifactView: React.FC<{
  artifact: AssetBrowserArtifact;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  onActionCompleted?: (title: string, detail: string) => void;
}> = ({ artifact, createController, editController, onActionCompleted }) => {
  const isEdit = artifact.data.domain === 'edit';
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<{ id: string; name: string; mime?: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const liveAssets = isEdit
    ? (editController?.mediaData?.media || []).map((m: any) => ({
        id: String(m.asset_id || m.id),
        name: String(m.original_name || m.filename || m.id),
        kind: String(m.media_role || 'media'),
        mime: m.mime,
        status: String(m.inspection_status || 'ready'),
        durationSec: typeof m.duration_sec === 'number' ? m.duration_sec : null,
        width: typeof m.width === 'number' ? m.width : null,
        height: typeof m.height === 'number' ? m.height : null,
        isFlattened: Boolean(m.is_flattened_warning),
      }))
    : (createController?.assetsData?.assets || []).map((a: any) => ({
        id: String(a.id),
        name: String(a.original_name || a.name || a.id),
        kind: String(a.kind || 'other'),
        mime: a.mime,
        status: String(a.status || 'ready'),
        durationSec: typeof a.duration === 'number' ? a.duration : null,
        width: typeof a.width === 'number' ? a.width : null,
        height: typeof a.height === 'number' ? a.height : null,
        isFlattened: false,
      }));

  const assets = liveAssets.length > 0 ? liveAssets : artifact.data.assets;
  const searchMatches =
    (isEdit && editController?.searchMatches?.length ? editController.searchMatches : null) ||
    artifact.data.searchMatches ||
    [];

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const f = files[0];
      if (isEdit && editController) {
        await editController.uploadAndRegisterMedia(f, f.type.startsWith('image/') ? 'image_graphic' : 'raw_footage');
      } else {
        await workspaceApi.uploadAsset(f, { projectId: artifact.projectId, kind: 'broll' });
        await createController?.refresh();
      }
      onActionCompleted?.('Asset uploaded', `${f.name} stored privately.`);
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (assetId: string) => {
    setDeletingId(assetId);
    try {
      await api.del(`/api/assets/${encodeURIComponent(assetId)}`);
      setConfirmDeleteId(null);
      await (isEdit ? editController?.refresh() : createController?.refresh());
      onActionCompleted?.('Asset deleted', 'Removed from private project storage.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<FolderOpen size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${assets.length} files`}
      onRefresh={() => (isEdit ? editController?.refresh() : createController?.refresh())}
      refreshing={Boolean(isEdit ? editController?.loading : createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {assets.length} private project assets
          {searchMatches.length > 0 ? ` · ${searchMatches.length} matched clips` : ''}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                void handleUpload(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
              >
                {uploading ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
                <span>Upload Private Asset</span>
              </button>
              {isEdit && editController && (
                <button
                  type="button"
                  disabled={editController.busyAction === 'analyze-media' || assets.length === 0}
                  onClick={() => void editController.analyzeProjectMedia()}
                  className="cc-btn-accent inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11px] disabled:opacity-45 cursor-pointer"
                >
                  <Search size={11} />
                  <span>Inspect Footage Telemetry</span>
                </button>
              )}
            </div>
          </div>

          {assets.length === 0 ? (
            <div className="p-3 rounded-md border border-dashed border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)]">
              No project assets yet. Upload video clips, audio, or images above or via Chat `+`.
            </div>
          ) : (
            <div className="space-y-1.5">
              {assets.map((a) => (
                <div
                  key={a.id}
                  className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--cc-text)] truncate">{a.name}</div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                      {a.kind} · {a.status}
                      {a.width && a.height ? ` · ${a.width}×${a.height}` : ''}
                      {a.durationSec ? ` · ${a.durationSec.toFixed(1)}s` : ''}
                      {a.isFlattened ? ' · flattened video' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewAsset({ id: a.id, name: a.name, mime: a.mime })}
                      title="Inspect private preview"
                      className="p-1.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                    >
                      <Eye size={12} />
                    </button>
                    {confirmDeleteId === a.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deletingId === a.id}
                          onClick={() => void handleDelete(a.id)}
                          className="px-2 py-0.5 rounded-control bg-rose-600 text-white text-[10px] font-medium cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(a.id)}
                        title="Delete asset"
                        className="p-1.5 rounded-sm border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {searchMatches.length > 0 && (
            <div className="p-2.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1">
              <div className="text-[10.5px] font-mono uppercase text-[var(--cc-accent)]">
                Moment Search Matches ({searchMatches.length})
              </div>
              {searchMatches.slice(0, 5).map((hit: any, idx: number) => (
                <div key={idx} className="flex justify-between text-[11px] text-[var(--cc-text)]">
                  <span className="truncate">{hit.originalName} ({Number(hit.startSec).toFixed(1)}s–{Number(hit.endSec).toFixed(1)}s)</span>
                  <span className="font-mono text-[var(--cc-muted)] shrink-0">{hit.matchReason}</span>
                </div>
              ))}
            </div>
          )}

          {previewAsset && (
            <div className="p-3 rounded-md border border-[var(--cc-border-strong)] bg-[var(--cc-page)] space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium truncate">{previewAsset.name}</span>
                <button type="button" onClick={() => setPreviewAsset(null)} className="text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer">
                  <X size={13} />
                </button>
              </div>
              {previewAsset.mime?.startsWith('audio/') ? (
                <audio controls src={`/api/assets/${encodeURIComponent(previewAsset.id)}/file`} className="w-full" />
              ) : previewAsset.mime?.startsWith('image/') ? (
                <img
                  src={`/api/assets/${encodeURIComponent(previewAsset.id)}/file`}
                  alt={previewAsset.name}
                  className="max-h-56 mx-auto rounded-media object-contain bg-black"
                />
              ) : (
                <video
                  controls
                  playsInline
                  src={`/api/assets/${encodeURIComponent(previewAsset.id)}/file`}
                  className="w-full max-h-56 rounded-media bg-black"
                />
              )}
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
