import type { Message } from '../types';
import type { GenerativeArtifactEnvelope } from './schema';

/**
 * Merges incoming generative artifacts into an existing list by stable `id` and `revision`.
 * - Replaces an existing item in place when `incoming.revision >= existing.revision`.
 * - Ignores stale downgrades where `incoming.revision < existing.revision`.
 * - Appends new `id`s cleanly at the end.
 */
export function mergeGenerativeArtifactsList(
  existing: unknown[] | undefined | null,
  incoming: GenerativeArtifactEnvelope[],
): GenerativeArtifactEnvelope[] {
  const result: GenerativeArtifactEnvelope[] = [];
  const indexById = new Map<string, number>();

  if (Array.isArray(existing)) {
    for (const raw of existing) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as GenerativeArtifactEnvelope;
      if (typeof item.id !== 'string' || !item.id) continue;
      if (indexById.has(item.id)) {
        const idx = indexById.get(item.id)!;
        if (typeof item.revision === 'number' && item.revision >= (result[idx].revision ?? 0)) {
          result[idx] = item;
        }
      } else {
        indexById.set(item.id, result.length);
        result.push(item);
      }
    }
  }

  for (const nextItem of incoming) {
    if (!nextItem || typeof nextItem.id !== 'string' || !nextItem.id) continue;
    const existingIdx = indexById.get(nextItem.id);
    if (existingIdx !== undefined) {
      const currentRev = typeof result[existingIdx].revision === 'number' ? result[existingIdx].revision : 0;
      if (nextItem.revision >= currentRev) {
        result[existingIdx] = nextItem;
      }
    } else {
      indexById.set(nextItem.id, result.length);
      result.push(nextItem);
    }
  }

  return result;
}

/**
 * Finds the best existing assistant message holding matching artifact ID(s) or falling back to
 * `targetMessageId`, and updates `structuredParts.generativeArtifacts` in place without adding
 * extra messages. Returns `{ messages, updatedMessageId, nextArtifacts }` so the caller can
 * persist the updated message to backend storage.
 */
export function upsertGenerativeArtifactsInMessages(
  messages: Message[],
  incoming: GenerativeArtifactEnvelope[],
  targetMessageId?: string | null,
): {
  messages: Message[];
  updatedMessageId: string | null;
  nextArtifacts: GenerativeArtifactEnvelope[];
} {
  if (!incoming || incoming.length === 0) {
    return { messages, updatedMessageId: null, nextArtifacts: [] };
  }

  const incomingIds = new Set(incoming.map((a) => a.id));
  let resolvedIdx = -1;

  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    const existingList = Array.isArray(m.structuredParts?.generativeArtifacts)
      ? (m.structuredParts!.generativeArtifacts as any[])
      : [];
    if (existingList.some((art) => art && typeof art.id === 'string' && incomingIds.has(art.id))) {
      resolvedIdx = i;
      break;
    }
  }

  if (resolvedIdx === -1 && targetMessageId) {
    resolvedIdx = messages.findIndex((m) => m.id === targetMessageId && m.role === 'assistant');
  }

  if (resolvedIdx === -1) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') {
        resolvedIdx = i;
        break;
      }
    }
  }

  if (resolvedIdx === -1) {
    return { messages, updatedMessageId: null, nextArtifacts: [] };
  }

  const target = messages[resolvedIdx];
  const merged = mergeGenerativeArtifactsList(
    target.structuredParts?.generativeArtifacts as unknown[] | undefined,
    incoming,
  );

  const nextMsg: Message = {
    ...target,
    structuredParts: {
      ...(target.structuredParts || {}),
      generativeArtifacts: merged,
    },
  };

  const nextMessages = [...messages];
  nextMessages[resolvedIdx] = nextMsg;

  return {
    messages: nextMessages,
    updatedMessageId: target.id,
    nextArtifacts: merged,
  };
}
