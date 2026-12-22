import React, { useMemo } from 'react';
import { CheckCircle2, Image, Layers } from 'lucide-react';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';

export interface GraphicsPanelProps {
  editController: EditWorkspaceController;
  onOpenBrandAssets: () => void;
  onSendPromptToComposer: (prompt: string) => void;
}

const GRAPHICS_CAPABILITIES = [
  { id: 'caption_banner', label: 'Single-Line Caption Banner Overlay', supported: true, note: 'Pillow PNG overlay at 78% Y safe zone (max 120 chars)' },
  { id: 'watermark', label: 'Export Watermark / Logo', supported: true, note: 'Corner placement inside title-safe margins during export' },
  { id: 'broll_pip', label: 'B-roll Cutaway / PiP Image Overlay', supported: true, note: 'Supported cutaway / picture-in-picture overlay stage' },
  { id: 'lower_thirds', label: 'Animated Lower-Third Templates', supported: false, note: 'Not yet registered in editing-engine.ts' },
  { id: 'cta_cards', label: 'Multi-Element CTA / Callout Cards', supported: false, note: 'Not yet registered in editing-engine.ts' },
] as const;

export const GraphicsPanel: React.FC<GraphicsPanelProps> = ({
  editController,
  onOpenBrandAssets,
  onSendPromptToComposer,
}) => {
  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const graphicAssets = useMemo(
    () =>
      mediaRows.filter((m: any) =>
        ['logo_watermark', 'image_graphic'].includes(String(m.media_role || '')),
      ),
    [mediaRows],
  );

  return (
    <div data-testid="ew-graphics-panel" className="space-y-4">
      <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--cc-muted)]">
        <span>Safe zones: keep logos, text, and overlays inside a 10% title-safe inset for Shorts / Reels / TikTok UI chrome.</span>
        <button
          type="button"
          onClick={onOpenBrandAssets}
          className="text-[var(--cc-accent)] hover:underline cursor-pointer shrink-0"
        >
          Manage Brand Assets
        </button>
      </div>

      {/* Capability Registry */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {GRAPHICS_CAPABILITIES.map((cap) => (
          <div
            key={cap.id}
            className={`p-3 rounded-[var(--radius-sm,9px)] border text-[11.5px] space-y-1 ${
              cap.supported
                ? 'border-[var(--cc-border)] bg-[var(--cc-page)]'
                : 'border-[var(--cc-border)]/60 bg-[var(--cc-sidebar)] opacity-75'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--cc-text)]">{cap.label}</span>
              <span
                className={`inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                  cap.supported
                    ? 'bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
                    : 'bg-[var(--cc-card)] text-[var(--cc-muted)]'
                }`}
              >
                {cap.supported && <CheckCircle2 size={10} aria-hidden="true" />}
                {cap.supported ? 'Supported' : 'Unavailable'}
              </span>
            </div>
            <div className="text-[10.5px] text-[var(--cc-muted)]">{cap.note}</div>
          </div>
        ))}
      </div>

      {/* Available graphic / watermark assets */}
      <div className="space-y-2">
        <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
          <Layers size={11.5} aria-hidden="true" />
          <span>Project Graphic Assets ({graphicAssets.length})</span>
        </div>
        {graphicAssets.length === 0 ? (
          <div className="p-5 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-1">
            <Image size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
            <p className="text-[12px] text-[var(--cc-text)] font-medium">No logo or overlay assets uploaded yet</p>
            <p className="text-[11px] text-[var(--cc-muted)]">Upload logos or PNG overlays in Brand Assets to reference them in exports and Composer prompts.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {graphicAssets.map((g: any) => (
              <div
                key={g.id}
                className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex items-center justify-between gap-2 text-[11.5px]"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--cc-text)] truncate">{g.original_name || g.asset_id}</div>
                  <div className="text-[10px] font-mono text-[var(--cc-muted)]">{g.media_role}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onSendPromptToComposer(`Add graphic "${g.original_name || g.asset_id}" inside the title-safe zone.`)}
                  className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer shrink-0"
                >
                  Place via Composer
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
