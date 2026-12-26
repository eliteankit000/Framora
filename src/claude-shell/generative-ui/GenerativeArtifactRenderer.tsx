import React from 'react';
import { dispatchGenerativeAction, type GenerativeActionHandlers, type GenerativeActionParams } from './actions';
import { getGenerativeArtifactDefinition, parseGenerativeArtifacts } from './registry';
import type { StyleFoundryController } from '../components/foundry/useStyleFoundryController';
import type { ArtifactSelection } from '../chat/selectionClient';

export interface GenerativeArtifactRendererProps {
  rawArtifacts: unknown;
  handlers?: GenerativeActionHandlers;
  reController?: StyleFoundryController;
  isLatestReMessage?: boolean;
  activeSelections?: ArtifactSelection[];
  onChangeArtifactSelection?: (artifactId: string, next: ArtifactSelection | null) => void;
  onApprovalDecide?: (approvalId: string, optionId: string, revisionId: string, contentHash: string) => void;
}

export const GenerativeArtifactRenderer: React.FC<GenerativeArtifactRendererProps> = ({
  rawArtifacts,
  handlers,
  reController,
  isLatestReMessage = false,
  activeSelections,
  onChangeArtifactSelection,
  onApprovalDecide,
}) => {
  const items = parseGenerativeArtifacts(rawArtifacts);
  if (items.length === 0) return null;

  const handleAction = async (actionId: string, params?: GenerativeActionParams) => {
    await dispatchGenerativeAction(actionId, params, handlers);
  };

  return (
    <div data-testid="generative-ui-artifacts-list" className="space-y-2.5 min-w-0">
      {items.map((item, idx) => {
        if (item.kind === 'fallback_text') {
          return (
            <div
              key={`${item.id}-${idx}`}
              data-testid={`generative-fallback-${item.reason}`}
              className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] px-3 py-2.5 text-[12px] space-y-1 min-w-0"
            >
              <div className="font-semibold text-[var(--cc-text)] break-words">
                {item.title}
              </div>
              <p className="text-[11.5px] text-[var(--cc-muted)] whitespace-pre-wrap break-words leading-relaxed">
                {item.text}
              </p>
            </div>
          );
        }

        const { artifact } = item;
        const def = getGenerativeArtifactDefinition(artifact.type);
        if (!def) {
          return (
            <div
              key={artifact.id}
              data-testid="generative-fallback-unknown_type"
              className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-card)] px-3 py-2.5 text-[12px] min-w-0"
            >
              <div className="font-semibold text-[var(--cc-text)] break-words">{artifact.title}</div>
            </div>
          );
        }

        const Component = def.Component;
        return (
          <Component
            key={artifact.id}
            artifact={artifact}
            onAction={handleAction}
            actionHandlers={handlers}
            isExpanded={artifact.status === 'needs_input' || Boolean(artifact.defaultOpen)}
            isModal={false}
            onOpenModal={() => {}}
            reController={reController}
            isPrimaryArtifact={isLatestReMessage}
            activeSelections={activeSelections}
            onChangeArtifactSelection={onChangeArtifactSelection}
            onApprovalDecide={onApprovalDecide}
          />
        );
      })}
    </div>
  );
};
