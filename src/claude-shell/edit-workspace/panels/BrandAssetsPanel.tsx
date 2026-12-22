import React, { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { editStudioApi, workspaceApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface BrandAssetsPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const BrandAssetsPanel: React.FC<BrandAssetsPanelProps> = ({
  projectId,
  editController,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [role, setRole] = useState<'logo_watermark' | 'font_file' | 'image_graphic'>('logo_watermark');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const brandRows = useMemo(
    () =>
      mediaRows.filter((m: any) =>
        ['logo_watermark', 'font_file', 'image_graphic'].includes(String(m.media_role || '')),
      ),
    [mediaRows],
  );

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !projectId) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const kind = role === 'font_file' ? 'broll' : 'reference_image';
        const up = await workspaceApi.uploadAsset(file, { projectId, kind });
        await editStudioApi.registerMedia(projectId, {
          assetId: up.asset.id,
          mediaRole: role,
          sourceOrigin: 'uploaded',
          rightsConfirmed,
        });
        onRecordEvent?.({ kind: 'success', source: 'Brand Assets', title: `Added ${file.name} (${role})` });
      }
      await editController.refresh();
      onToast?.('Brand asset added', 'Available for export watermarks and caption styling.', 'success');
    } catch (err: any) {
      onToast?.('Upload failed', err?.message || 'Unable to upload brand asset', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleRights = async (mediaId: string, nextValue: boolean) => {
    setBusyId(mediaId);
    try {
      await editStudioApi.updateMedia(projectId, mediaId, { rightsConfirmed: nextValue });
      await editController.refresh();
    } catch (err: any) {
      onToast?.('Update failed', err?.message || 'Unable to update rights', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid="ew-brand-assets-panel" className="space-y-4">
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="ew-brand-role" className="text-[11px] font-mono text-[var(--cc-muted)]">Asset Type</label>
          <select
            id="ew-brand-role"
            value={role}
            onChange={(e) => setRole(e.target.value as 'logo_watermark' | 'font_file' | 'image_graphic')}
            className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
          >
            <option value="logo_watermark">Logo / Watermark</option>
            <option value="image_graphic">Brand Graphic / Overlay</option>
            <option value="font_file">Font File</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(e) => setRightsConfirmed(e.target.checked)}
              className="accent-[var(--cc-accent)]"
            />
            <span>Licensed for commercial use</span>
          </label>

          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/*,.ttf,.otf,.woff2"
            onChange={(e) => {
              void handleUpload(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45"
          >
            {uploading ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload size={13} aria-hidden="true" />}
            <span>Upload brand asset</span>
          </button>
        </div>

        <p className="text-[10.5px] text-[var(--cc-muted)]">
          Edit Mode stores brand assets as tenant-isolated media roles (logo/watermark, font file, graphic overlay). Watermarks are placed safely inside platform title-safe margins.
        </p>
      </div>

      {brandRows.length === 0 ? (
        <div className="p-6 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-1.5">
          <Sparkles size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
          <p className="text-[12.5px] font-medium text-[var(--cc-text)]">No brand assets uploaded yet</p>
          <p className="text-[11.5px] text-[var(--cc-muted)]">
            Upload a logo, watermark, font file, or graphic overlay above. Brand colour/rule management lives inside Edit Brief / Style Recipe rules.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {brandRows.map((a: any) => (
            <div
              key={a.id}
              className="p-3 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2 text-[11.5px]"
            >
              <div className="min-w-0">
                <div className="font-medium text-[var(--cc-text)] truncate">{a.original_name || a.asset_id}</div>
                <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">{a.media_role} · {a.inspection_status || 'pending'}</div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--cc-border)]">
                <button
                  type="button"
                  disabled={busyId === a.id}
                  onClick={() => void handleToggleRights(a.id, !a.rights_confirmed)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border text-[10.5px] cursor-pointer ${
                    a.rights_confirmed
                      ? 'border-[var(--cc-success)]/45 bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
                      : 'border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]'
                  }`}
                >
                  {a.rights_confirmed ? <CheckCircle2 size={11} aria-hidden="true" /> : <ShieldCheck size={11} aria-hidden="true" />}
                  <span>{a.rights_confirmed ? 'Licensed' : 'Confirm license'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSendPromptToComposer(`Use brand asset "${a.original_name || a.asset_id}" safely within platform title-safe zones.`)}
                  className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer"
                >
                  Apply via Composer
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
