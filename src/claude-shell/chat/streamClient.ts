import type { ChatStreamEvent, StreamConnectionStatus } from './types';

export interface ConversationStreamOptions {
  conversationId: string;
  initialAfterSeq?: number;
  onEvent: (event: ChatStreamEvent) => void;
  onStatusChange?: (status: StreamConnectionStatus) => void;
}

/**
 * Resilient SSE streaming client with:
 * - Cookie-authenticated fetch + ReadableStream parser
 * - Automatic reconnect with exponential backoff & `Last-Event-ID` resume
 * - Strict deduplication and out-of-order buffering by monotonic `seq`
 */
export function createConversationStream(opts: ConversationStreamOptions): {
  start: () => void;
  close: () => void;
  getLastSeq: () => number;
} {
  let closed = false;
  let lastSeq = Math.max(0, Math.floor(opts.initialAfterSeq ?? 0));
  let attempt = 0;
  let currentAbort: AbortController | null = null;
  let reconnectTimer: number | null = null;
  const seenSeqs = new Set<number>();
  const pendingOutOfOrder = new Map<number, ChatStreamEvent>();

  const emitStatus = (s: StreamConnectionStatus) => {
    if (!closed) opts.onStatusChange?.(s);
  };

  const emitSingle = (ev: ChatStreamEvent) => {
    seenSeqs.add(ev.seq);
    if (ev.seq > lastSeq) lastSeq = ev.seq;

    // Cap dedupe set size for long sessions
    if (seenSeqs.size > 5000) {
      const oldest = seenSeqs.values().next().value;
      if (oldest !== undefined) seenSeqs.delete(oldest);
    }

    pendingOutOfOrder.delete(ev.seq);
    opts.onEvent(ev);
  };

  const deliverInOrder = (ev: ChatStreamEvent) => {
    if (seenSeqs.has(ev.seq) || ev.seq <= lastSeq) return;

    // If next expected seq arrives (or first event after initialAfterSeq), emit it and flush contiguous buffered events
    if (ev.seq === lastSeq + 1 || (seenSeqs.size === 0 && pendingOutOfOrder.size === 0)) {
      emitSingle(ev);
      while (pendingOutOfOrder.has(lastSeq + 1)) {
        const next = pendingOutOfOrder.get(lastSeq + 1)!;
        emitSingle(next);
      }
      return;
    }

    // Buffer slight out-of-order frames briefly; flush sorted if buffer fills so we never stall on historical gaps
    pendingOutOfOrder.set(ev.seq, ev);
    if (pendingOutOfOrder.size >= 16) {
      const sorted = [...pendingOutOfOrder.values()].sort((a, b) => a.seq - b.seq);
      pendingOutOfOrder.clear();
      for (const item of sorted) {
        if (!seenSeqs.has(item.seq) && item.seq > lastSeq) {
          emitSingle(item);
        }
      }
    }
  };

  const flushPendingOutOfOrder = () => {
    if (pendingOutOfOrder.size === 0) return;
    const sorted = [...pendingOutOfOrder.values()].sort((a, b) => a.seq - b.seq);
    pendingOutOfOrder.clear();
    for (const item of sorted) {
      if (!seenSeqs.has(item.seq) && item.seq > lastSeq) {
        emitSingle(item);
      }
    }
  };

  const parseSseChunk = (bufferRef: { value: string }, chunk: string) => {
    bufferRef.value += chunk.replace(/\r\n/g, '\n');
    const batch: ChatStreamEvent[] = [];
    while (true) {
      const sepIdx = bufferRef.value.indexOf('\n\n');
      if (sepIdx === -1) break;
      const rawBlock = bufferRef.value.slice(0, sepIdx);
      bufferRef.value = bufferRef.value.slice(sepIdx + 2);

      if (!rawBlock.trim() || rawBlock.startsWith(':')) continue;

      const dataLines: string[] = [];
      for (const line of rawBlock.split('\n')) {
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) continue;

      try {
        const parsed = JSON.parse(dataLines.join('\n')) as ChatStreamEvent;
        if (parsed && typeof parsed.seq === 'number' && typeof parsed.type === 'string') {
          batch.push(parsed);
        }
      } catch {
        // Ignore malformed SSE frames safely
      }
    }
    if (batch.length > 0) {
      batch.sort((a, b) => a.seq - b.seq);
      for (const ev of batch) {
        deliverInOrder(ev);
      }
      flushPendingOutOfOrder();
    }
  };

  const scheduleReconnect = () => {
    if (closed) return;
    attempt += 1;
    const delay = Math.min(15_000, Math.round(500 * Math.pow(1.8, Math.min(attempt, 6))));
    emitStatus(navigator.onLine === false ? 'offline' : 'reconnecting');
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  };

  const connect = async () => {
    if (closed) return;
    currentAbort?.abort();
    const ctrl = new AbortController();
    currentAbort = ctrl;

    try {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(opts.conversationId)}/events?afterSeq=${lastSeq}`,
        {
          method: 'GET',
          credentials: 'same-origin',
          headers: {
            Accept: 'text/event-stream',
            'Last-Event-ID': String(lastSeq),
          },
          signal: ctrl.signal,
        },
      );

      if (!res.ok || !res.body) {
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          emitStatus('closed');
          return;
        }
        scheduleReconnect();
        return;
      }

      attempt = 0;
      emitStatus('connected');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const bufferRef = { value: '' };

      while (!closed && !ctrl.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          parseSseChunk(bufferRef, decoder.decode(value, { stream: true }));
        }
      }

      if (!closed && !ctrl.signal.aborted) {
        scheduleReconnect();
      }
    } catch {
      if (!closed && !ctrl.signal.aborted) {
        scheduleReconnect();
      }
    }
  };

  const onOnline = () => {
    if (closed) return;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    attempt = 0;
    void connect();
  };

  const onOffline = () => {
    emitStatus('offline');
  };

  return {
    start: () => {
      if (typeof window !== 'undefined') {
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
      }
      void connect();
    },
    close: () => {
      closed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      currentAbort?.abort();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      opts.onStatusChange?.('closed');
    },
    getLastSeq: () => lastSeq,
  };
}
