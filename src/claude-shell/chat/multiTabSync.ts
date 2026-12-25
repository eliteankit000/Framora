export type ChatTabSyncMessage =
  | { kind: 'conversation.updated'; conversationId: string; ts: number }
  | { kind: 'run.started'; conversationId: string; runId: string; ts: number }
  | { kind: 'run.finished'; conversationId: string; runId: string; ts: number }
  | { kind: 'branch.changed'; conversationId: string; branchId: string | null; ts: number }
  | { kind: 'selection.changed'; conversationId: string; ts: number };

const CHANNEL_NAME = 'framora.chat.v1';
const STORAGE_KEY = 'framora.chat.sync.pulse';

const tabInstanceId =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab_${Math.random().toString(36).slice(2, 10)}`;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export function subscribeChatTabSync(
  onMessage: (msg: ChatTabSyncMessage) => void,
): {
  publish: (msg: DistributiveOmit<ChatTabSyncMessage, 'ts'>) => void;
  close: () => void;
} {
  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (evt) => {
        const envelope = evt.data as { sender?: string; payload?: ChatTabSyncMessage } | null;
        if (!envelope || envelope.sender === tabInstanceId || !envelope.payload) return;
        onMessage(envelope.payload);
      };
    } catch {
      channel = null;
    }
  }

  const onStorage = (evt: StorageEvent) => {
    if (evt.key !== STORAGE_KEY || !evt.newValue) return;
    try {
      const envelope = JSON.parse(evt.newValue) as { sender?: string; payload?: ChatTabSyncMessage };
      if (!envelope || envelope.sender === tabInstanceId || !envelope.payload) return;
      onMessage(envelope.payload);
    } catch {}
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return {
    publish: (msg) => {
      const payload = { ...msg, ts: Date.now() } as ChatTabSyncMessage;
      const envelope = { sender: tabInstanceId, payload };
      if (channel) {
        try {
          channel.postMessage(envelope);
          return;
        } catch {}
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
      } catch {}
    },
    close: () => {
      if (channel) {
        try {
          channel.close();
        } catch {}
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    },
  };
}
