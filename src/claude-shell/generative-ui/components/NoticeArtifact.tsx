import React from 'react';
import { AlertCircle, CheckCircle2, Info, Sparkles } from 'lucide-react';
import type { NoticeArtifactPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

export const NoticeArtifactView: React.FC<GenerativeArtifactViewProps<NoticeArtifactPayload>> = ({
  artifact,
  onAction,
}) => {
  const { text, severity = 'info', action } = artifact.payload;

  const icon =
    severity === 'action_required' || severity === 'warning' ? (
      <AlertCircle size={14} className="text-amber-400" />
    ) : severity === 'success' ? (
      <CheckCircle2 size={14} className="text-emerald-400" />
    ) : (
      <Info size={14} style={{ color: 'var(--cc-accent)' }} />
    );

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={icon}
      defaultExpanded={artifact.defaultOpen ?? true}
    >
      {() => (
        <div className="space-y-2.5 text-[12px]">
          <p className="text-[var(--cc-text)] leading-relaxed whitespace-pre-wrap break-words">
            {text}
          </p>
          {action && (
            <button
              type="button"
              disabled={action.disabled}
              data-testid={`notice-action-${action.actionId}`}
              onClick={() => void onAction(action.actionId, action.params)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 disabled:opacity-45 cursor-pointer"
            >
              <Sparkles size={12} style={{ color: 'var(--cc-accent)' }} />
              <span>{action.label}</span>
            </button>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
