export type SelectionItemType =
  | 'option'
  | 'scene'
  | 'shot'
  | 'clip'
  | 'track'
  | 'time_range'
  | 'asset'
  | 'revision'
  | 'finding'
  | 'style'
  | 'idea'
  | 'custom';

export interface SelectionRange {
  startSec: number;
  endSec: number;
  label?: string;
}

export interface ArtifactSelection {
  id: string;
  sourceArtifactId: string;
  sourceArtifactRevision: number;
  itemType: SelectionItemType;
  itemIds: string[];
  ranges: SelectionRange[];
  projectId?: string | null;
  timelineRevisionId?: string | null;
  label: string;
  status?: 'active' | 'sent' | 'cleared' | 'stale';
  stale?: boolean;
  staleReason?: string | null;
  createdAt: string;
}

const STORAGE_PREFIX = 'framora.selections.v1.';

export function readLocalSelections(conversationId: string): ArtifactSelection[] {
  if (typeof window === 'undefined' || !conversationId) return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${conversationId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ArtifactSelection[]) : [];
  } catch {
    return [];
  }
}

export function writeLocalSelections(conversationId: string, selections: ArtifactSelection[]): void {
  if (typeof window === 'undefined' || !conversationId) return;
  try {
    if (selections.length === 0) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${conversationId}`);
    } else {
      window.localStorage.setItem(`${STORAGE_PREFIX}${conversationId}`, JSON.stringify(selections));
    }
  } catch {}
}

/**
 * Merges a selection update scoped to a single `sourceArtifactId` so selecting in one artifact
 * never silently mutates another artifact's selection.
 */
export function upsertSelectionLocally(
  current: ArtifactSelection[],
  next: ArtifactSelection | null,
  sourceArtifactId: string,
): ArtifactSelection[] {
  const without = current.filter((s) => s.sourceArtifactId !== sourceArtifactId);
  if (!next || (next.itemIds.length === 0 && next.ranges.length === 0)) {
    return without;
  }
  return [...without, next];
}

export function toSelectionSendPayload(selections: ArtifactSelection[]) {
  return selections.map((s) => ({
    id: s.id,
    sourceArtifactId: s.sourceArtifactId,
    sourceArtifactRevision: s.sourceArtifactRevision,
    itemType: s.itemType,
    itemIds: s.itemIds,
    ranges: s.ranges,
    projectId: s.projectId ?? null,
    timelineRevisionId: s.timelineRevisionId ?? null,
    label: s.label,
  }));
}
