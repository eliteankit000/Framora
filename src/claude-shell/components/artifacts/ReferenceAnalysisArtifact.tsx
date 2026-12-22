import React from 'react';
import { ScanSearch } from 'lucide-react';
import type { ReferenceAnalysisArtifact } from '../../types/artifacts';
import type { StyleFoundryController } from '../foundry/useStyleFoundryController';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const ReferenceAnalysisArtifactView: React.FC<{
  artifact: ReferenceAnalysisArtifact;
  reController?: StyleFoundryController;
}> = ({ artifact, reController }) => {
  const sources = (reController?.setDetail?.sources || []).filter((s: any) => s.lifecycle_state !== 'removed');
  const count = sources.length > 0 ? sources.length : artifact.data.sourcesCount;

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<ScanSearch size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${count} sources · ${artifact.data.measuredCapabilitiesCount} measured`}
      compactSummary={
        <span className="truncate block">
          Evidence provenance from {count} reference resource(s)
          {artifact.data.coveragePct !== null && artifact.data.coveragePct !== undefined
            ? ` · ${artifact.data.coveragePct}% coverage`
            : ''}
        </span>
      }
    >
      {() => (
        <div className="space-y-2.5 text-[12px]">
          <div className="text-[11px] text-[var(--cc-muted)]">
            Every extracted property remains bound to uploaded reference resources with zero silent fabrication.
          </div>
          {sources.length > 0 ? (
            <div className="space-y-1">
              {sources.map((src: any) => (
                <div
                  key={src.id}
                  className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between text-[11px]"
                >
                  <span className="font-medium text-[var(--cc-text)] truncate">{src.user_label || src.filename}</span>
                  <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                    {src.resource_type || 'video'} · {src.source_role || 'overall'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-[var(--cc-muted)]">
              Attach reference files via `+` in chat to add additional sources to this style.
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
