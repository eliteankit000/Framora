import React from 'react';
import { Check } from 'lucide-react';
import { useSelectionKeyboard } from './useSelectionKeyboard';

export interface SelectionListItem {
  id: string;
  label: string;
  detail?: string;
  meta?: string;
}

export interface SelectionListProps {
  artifactId: string;
  label: string;
  items: SelectionListItem[];
  selectedIds: string[];
  multiSelect?: boolean;
  onChangeSelectedIds: (nextIds: string[]) => void;
}

/**
 * Reusable selection-only accessible listbox for generative artifacts.
 * Contains zero upload controls, zero text inputs, zero editors, zero mutating controls.
 */
export const SelectionList: React.FC<SelectionListProps> = ({
  artifactId,
  label,
  items,
  selectedIds,
  multiSelect = true,
  onChangeSelectedIds,
}) => {
  const itemIds = items.map((i) => i.id);
  const { activeIndex, setActiveIndex, toggleIndex, handleKeyDown } = useSelectionKeyboard({
    itemIds,
    selectedIds,
    multiSelect,
    onChangeSelectedIds,
  });

  if (items.length === 0) {
    return (
      <div className="text-[12px] text-[var(--cc-muted)] py-2">
        No selectable items available.
      </div>
    );
  }

  return (
    <div
      role="listbox"
      tabIndex={0}
      aria-label={label}
      aria-multiselectable={multiSelect ? 'true' : undefined}
      aria-activedescendant={activeIndex >= 0 ? `${artifactId}-opt-${itemIds[activeIndex]}` : undefined}
      data-testid={`selection-listbox-${artifactId}`}
      onKeyDown={handleKeyDown}
      className="space-y-1.5 rounded-[var(--radius-sm,9px)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-accent)]/60 focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--cc-card)]"
    >
      {items.map((item, idx) => {
        const isSelected = selectedIds.includes(item.id);
        const isActive = idx === activeIndex;
        return (
          <div
            key={item.id}
            id={`${artifactId}-opt-${item.id}`}
            role="option"
            aria-selected={isSelected}
            data-testid={`selection-option-${item.id}`}
            onClick={() => toggleIndex(idx)}
            onMouseEnter={() => setActiveIndex(idx)}
            className={`min-h-[44px] px-3 py-2 rounded-[var(--radius-sm,9px)] border flex items-start justify-between gap-3 cursor-pointer transition-colors ${
              isSelected
                ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]'
                : isActive
                  ? 'border-[var(--cc-border-strong)] bg-[var(--cc-card-hover)] text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 text-[var(--cc-text)] hover:border-[var(--cc-border-strong)]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className={`mt-0.5 w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 ${
                  isSelected
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)] text-[#111111]'
                    : 'border-[var(--cc-border-strong)] bg-[var(--cc-card)]'
                }`}
              >
                {isSelected && <Check size={11} strokeWidth={2.5} />}
              </span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium leading-snug break-words">{item.label}</div>
                {item.detail && (
                  <div className="text-[11.5px] text-[var(--cc-muted)] leading-snug mt-0.5 break-words">
                    {item.detail}
                  </div>
                )}
              </div>
            </div>
            {item.meta && (
              <span className="font-mono text-[10.5px] text-[var(--cc-subtle)] shrink-0 mt-0.5">
                {item.meta}
              </span>
            )}
          </div>
        );
      })}
      <div className="pt-1 flex items-center justify-between text-[10.5px] font-mono text-[var(--cc-subtle)]">
        <span>Arrows move · Space toggle · Shift+Arrows range · Esc clear</span>
        {selectedIds.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeSelectedIds([]);
            }}
            className="text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer underline"
          >
            Clear ({selectedIds.length})
          </button>
        )}
      </div>
    </div>
  );
};
