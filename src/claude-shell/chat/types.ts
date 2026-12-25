export type ChatEventType =
  | 'message.start'
  | 'text.delta'
  | 'activity.start'
  | 'activity.update'
  | 'activity.end'
  | 'plan.update'
  | 'artifact.create'
  | 'artifact.update'
  | 'artifact.collapse'
  | 'approval.request'
  | 'approval.resolve'
  | 'error'
  | 'message.end';

export interface ChatStreamEvent {
  eventId: string;
  conversationId: string;
  runId: string | null;
  messageId: string | null;
  seq: number;
  ts: string;
  idempotencyKey?: string;
  type: ChatEventType;
  payload: Record<string, any>;
}

export type StreamConnectionStatus = 'idle' | 'connected' | 'reconnecting' | 'offline' | 'closed';

export interface ActivityStep {
  activityId: string;
  label: string;
  groupId?: string;
  detail?: string;
  progressCurrent?: number;
  progressTotal?: number;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  elapsedMs?: number;
  summary?: string;
  warnings?: string[];
  startedAt?: string;
  endedAt?: string;
}

export interface PlanChecklistStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
}

export interface PlanChecklistData {
  planId: string;
  title: string;
  steps: PlanChecklistStep[];
  collapsed?: boolean;
}

export interface InlineApprovalOption {
  key: '1' | '2' | '3';
  id: string;
  label: string;
  effect: string;
}

export interface InlineApprovalData {
  approvalId: string;
  title: string;
  actionSummary: string;
  scope: string;
  costEstimateLabel?: string;
  revisionId: string;
  contentHash: string;
  expiresAt?: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'stale' | 'cancelled';
  chosenOptionId?: string;
  options: InlineApprovalOption[];
}

export interface QueuedMessage {
  id: string;
  text: string;
  attachmentsCount: number;
  createdAt: number;
  payload?: {
    attachments: any[];
    format?: any;
  };
}

export interface CompactionBannerData {
  id: string;
  upToSeq: number;
  upToMessageId: string | null;
  messageCount: number;
  summaryText: string;
  pinnedState: Record<string, unknown>;
  createdAt: string;
}
