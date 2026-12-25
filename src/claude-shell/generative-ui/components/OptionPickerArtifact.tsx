import React from 'react';
import { ListChecks } from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import { SelectionList } from '../SelectionList';
import type { GenerativeArtifactViewProps } from '../types';
import type { ArtifactSelection, SelectionItemType } from '../../chat/selectionClient';

export interface OptionPickerItem {
  id: string;
  label: string;
  description?: string;
  tag?: string;
}

export interface OptionPickerPayload {
  itemType: SelectionItemType;
  multiSelect?: boolean;
  promptHint?: string;
  options: OptionPickerItem[];
}

export interface OptionPickerContextProps {
  activeSelections?: ArtifactSelection[];
  onChangeArtifactSelection?: (artifactId: string, next: ArtifactSelection | null) => void;
}

/**
 * Selection-only Option Picker artifact (ideas, writing styles, voices, ratios, export profiles).
 * Zero upload controls, zero text inputs, zero editors, zero mutating buttons.
 */
export const OptionPickerArtifactView: React.FC<
  GenerativeArtifactViewProps<OptionPickerPayload> & OptionPickerContextProps
> = ({ artifact, activeSelections = [], onChangeArtifactSelection }) => {
  const { payload } = artifact;
  const currentSel = activeSelections.find((s) => s.sourceArtifactId === artifact.id);
  const selectedIds = currentSel?.itemIds ?? [];
  const multiSelect = payload.multiSelect ?? true;

  const handleChangeSelectedIds = (nextIds: string[]) => {
    if (!onChangeArtifactSelection) return;
    if (nextIds.length === 0) {
      onChangeArtifactSelection(artifact.id, null);
      return;
    }
    const chosenLabels = payload.options
      .filter((o) => nextIds.includes(o.id))
      .map((o) => o.label);
    const label =
      chosenLabels.length === 1
        ? chosenLabels[0]
        : `${chosenLabels.length} ${payload.itemType === 'option' ? 'options' : `${payload.itemType}s`}`;
    onChangeArtifactSelection(artifact.id, {
      id: currentSel?.id || `sel-${artifact.id}`,
      sourceArtifactId: artifact.id,
      sourceArtifactRevision: artifact.revision,
      itemType: payload.itemType,
      itemIds: nextIds,
      ranges: [],
      label: label.slice(0, 120),
      status: 'active',
      stale: false,
      createdAt: currentSel?.createdAt || new Date().toISOString(),
    });
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<ListChecks size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={
        selectedIds.length > 0
          ? `${selectedIds.length} selected · ${payload.options.length} choices`
          : `${payload.options.length} choices · select and message to continue`
      }
      copyText={payload.options.map((o, i) => `${i + 1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`).join('\n')}
      testId="generative-artifact-option_picker"
    >
      <div className="space-y-2">
        {payload.promptHint && (
          <p className="text-[11.5px] text-[var(--cc-muted)]">{payload.promptHint}</p>
        )}
        <SelectionList
          artifactId={artifact.id}
          label={artifact.title}
          items={payload.options.map((o) => ({
            id: o.id,
            label: o.label,
            detail: o.description,
            meta: o.tag,
          }))}
          selectedIds={selectedIds}
          multiSelect={multiSelect}
          onChangeSelectedIds={handleChangeSelectedIds}
        />
      </div>
    </GenerativeArtifactFrame>
  );
};
