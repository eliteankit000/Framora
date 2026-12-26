import type React from 'react';
import type { z } from 'zod';
import type { GenerativeArtifactEnvelope, GenerativeUiAction } from './schema';
import type { GenerativeActionHandlers, GenerativeActionParams } from './actions';
import type { StyleFoundryController } from '../components/foundry/useStyleFoundryController';
import type { ArtifactSelection } from '../chat/selectionClient';

export interface GenerativeArtifactViewProps<TPayload = Record<string, unknown>> {
  artifact: GenerativeArtifactEnvelope<string, TPayload>;
  onAction: (actionId: string, params?: GenerativeActionParams) => Promise<void> | void;
  actionHandlers?: GenerativeActionHandlers;
  isExpanded: boolean;
  isModal: boolean;
  onOpenModal: () => void;
  reController?: StyleFoundryController;
  isPrimaryArtifact?: boolean;
  activeSelections?: ArtifactSelection[];
  onChangeArtifactSelection?: (artifactId: string, next: ArtifactSelection | null) => void;
  onApprovalDecide?: (approvalId: string, optionId: string, revisionId: string, contentHash: string) => void;
}

export type ArtifactViewProps<TPayload = Record<string, unknown>> = GenerativeArtifactViewProps<TPayload>;

export interface GenerativeArtifactDefinition<TPayload = any> {
  type: string;
  schema: z.ZodType<TPayload>;
  Component: React.FC<GenerativeArtifactViewProps<TPayload>>;
  /** Optional custom plain-text/Markdown formatter used by the shared Copy action */
  copyFormatter?: (artifact: GenerativeArtifactEnvelope<string, TPayload>) => string;
  /** Optional subtitle shown in header row next to title */
  summaryText?: (artifact: GenerativeArtifactEnvelope<string, TPayload>) => string;
}

export function renderActionLabel(action: GenerativeUiAction): string {
  return action.label;
}
