import React from 'react';
import { Download } from 'lucide-react';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';

export interface ExportsDockProps {
  editController: EditWorkspaceController;
  onOpenExports?: () => void;
}

export const ExportsDock: React.FC<ExportsDockProps> = ({ editController, onOpenExports }) => {
  const exportsList = Array.isArray(editController.exportsData?.exports)
    ? editController.exportsData.exports
    : [];
  const platformsCount = Array.isArray(editController.exportsData?.platforms)
    ? editController.exportsData.platforms.length
    : 0;

  return (
    <div data-testid="ew-exports-dock" className="h-full overflow-y-auto claude-scroll p-3 space-y-2 text-[11.5px]">
      <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--cc-muted)]">
        <span>Platform Exports ({exportsList.length}) · {platformsCount} configured target(s)</span>
        {onOpenExports && (
          <button
            type="button"
            onClick={onOpenExports}
            className="text-[var(--cc-accent)] hover:underline cursor-pointer"
          >
            Open Exports View
          </button>
        )}
      </div>
      {exportsList.length === 0 ? (
        <p className="text-[var(--cc-muted)] py-2">
          No platform exports queued or generated yet. Export requires a QA-passing VERIFIED_DRAFT.
        </p>
      ) : (
        <div className="space-y-1">
          {exportsList.slice(0, 8).map((exp: any) => (
            <div
              key={exp.id}
              className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex items-center justify-between gap-2"
            >
              <span className="font-medium text-[11.5px]">{exp.platform || exp.id}</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10.5px] text-[var(--cc-muted)]">{exp.status || exp.qa_status}</span>
                {exp.downloadUrl && (
                  <a
                    href={exp.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-[10px] text-[var(--cc-accent)] hover:underline"
                  >
                    <Download size={10} aria-hidden="true" />
                    MP4
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
