import { useCallback, useRef, useState } from 'react';
import type React from 'react';

export interface UseSelectionKeyboardOptions {
  itemIds: string[];
  selectedIds: string[];
  multiSelect?: boolean;
  onChangeSelectedIds: (nextIds: string[]) => void;
}

/**
 * Accessible keyboard selection model scoped strictly to ONE focused artifact:
 * - ArrowDown/ArrowRight moves active item forward
 * - ArrowUp/ArrowLeft moves active item backward
 * - Space toggles active item selection (single or multi)
 * - Shift+Arrow extends contiguous selection range from anchor
 * - Ctrl/Cmd+A selects all items within this artifact (when multiSelect)
 * - Esc clears only this artifact's selection
 * Never steals focus when mounted or updated.
 */
export function useSelectionKeyboard({
  itemIds,
  selectedIds,
  multiSelect = true,
  onChangeSelectedIds,
}: UseSelectionKeyboardOptions) {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const anchorIndexRef = useRef<number>(0);

  const toggleIndex = useCallback(
    (idx: number) => {
      const id = itemIds[idx];
      if (!id) return;
      anchorIndexRef.current = idx;
      setActiveIndex(idx);
      if (!multiSelect) {
        onChangeSelectedIds(selectedIds.includes(id) ? [] : [id]);
        return;
      }
      if (selectedIds.includes(id)) {
        onChangeSelectedIds(selectedIds.filter((s) => s !== id));
      } else {
        onChangeSelectedIds([...selectedIds, id]);
      }
    },
    [itemIds, multiSelect, onChangeSelectedIds, selectedIds],
  );

  const selectRangeTo = useCallback(
    (targetIdx: number) => {
      if (!multiSelect) {
        const id = itemIds[targetIdx];
        if (id) onChangeSelectedIds([id]);
        return;
      }
      const start = Math.min(anchorIndexRef.current, targetIdx);
      const end = Math.max(anchorIndexRef.current, targetIdx);
      const rangeIds = itemIds.slice(start, end + 1);
      const merged = Array.from(new Set([...selectedIds, ...rangeIds]));
      onChangeSelectedIds(merged);
    },
    [itemIds, multiSelect, onChangeSelectedIds, selectedIds],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (itemIds.length === 0) return;
      const clampedActive = Math.min(Math.max(0, activeIndex), itemIds.length - 1);

      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        const nextIdx = Math.min(itemIds.length - 1, clampedActive + 1);
        setActiveIndex(nextIdx);
        if (e.shiftKey) selectRangeTo(nextIdx);
        else anchorIndexRef.current = nextIdx;
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextIdx = Math.max(0, clampedActive - 1);
        setActiveIndex(nextIdx);
        if (e.shiftKey) selectRangeTo(nextIdx);
        else anchorIndexRef.current = nextIdx;
        return;
      }
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        toggleIndex(clampedActive);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && multiSelect) {
        e.preventDefault();
        onChangeSelectedIds([...itemIds]);
        return;
      }
      if (e.key === 'Escape' && selectedIds.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        onChangeSelectedIds([]);
      }
    },
    [activeIndex, itemIds, multiSelect, onChangeSelectedIds, selectRangeTo, selectedIds.length, toggleIndex],
  );

  return {
    activeIndex: itemIds.length > 0 ? Math.min(Math.max(0, activeIndex), itemIds.length - 1) : -1,
    setActiveIndex,
    toggleIndex,
    handleKeyDown,
  };
}
