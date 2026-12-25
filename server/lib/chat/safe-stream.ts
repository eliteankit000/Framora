import type { Response } from 'express';
import type { StoredChatEvent } from './event-store.ts';
import { scrubSecrets } from '../security/log-scrubber.ts';

/** Configure Express HTTP response headers for low-latency SSE streaming. */
export function setupSseHeaders(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
}

export function formatSseFrame(ev: StoredChatEvent): string {
  const data = JSON.stringify({
    eventId: ev.id,
    conversationId: ev.conversationId,
    runId: ev.runId,
    messageId: ev.messageId,
    seq: ev.seq,
    ts: ev.ts,
    idempotencyKey: ev.idempotencyKey ?? undefined,
    type: ev.type,
    payload: ev.payload,
  });
  return `id: ${ev.seq}\nevent: ${ev.type}\ndata: ${data}\n\n`;
}

export function writeSseEvent(res: Response, ev: StoredChatEvent): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(formatSseFrame(ev));
    return true;
  } catch {
    return false;
  }
}

export function writeSseHeartbeat(res: Response): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(`: heartbeat ${Date.now()}\n\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Splits a completed responder string into natural word-boundary deltas for smooth rAF streaming.
 * Scrubs any accidental secret patterns before emitting to the client stream.
 */
export function splitTextIntoStreamChunks(rawText: string, targetChars = 48): string[] {
  const safe = scrubSecrets(rawText || '');
  if (!safe) return [];
  if (safe.length <= targetChars) return [safe];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < safe.length) {
    let end = Math.min(safe.length, cursor + targetChars);
    if (end < safe.length) {
      const nextSpace = safe.indexOf(' ', end);
      const prevSpace = safe.lastIndexOf(' ', end);
      if (prevSpace > cursor + Math.floor(targetChars / 2)) {
        end = prevSpace + 1;
      } else if (nextSpace !== -1 && nextSpace - cursor <= targetChars * 1.6) {
        end = nextSpace + 1;
      }
    }
    chunks.push(safe.slice(cursor, end));
    cursor = end;
  }
  return chunks;
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(true);
    }, ms);
    const onAbort = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
