import { createHash } from 'node:crypto';

/** pg-boss queue names. */
export const QUEUES = {
  HANDLE_EVENT: 'handle-event',
  SEND_NOTIFICATION: 'send-notification',
  SEND_REMINDER: 'send-reminder',
  CALENDAR_SYNC: 'calendar-sync',
  EXPIRE_HOLDS: 'expire-holds',
  CLEANUP_IDEMPOTENCY: 'cleanup-idempotency',
  /** One outbound webhook delivery attempt (docs/universal-design.md §8). */
  WEBHOOK_DELIVER: 'webhook-deliver',
  /** Monthly subscription bills, trial ends and scheduled cancellations. */
  RENEW_SUBSCRIPTIONS: 'renew-subscriptions',
  /** Automatic payment reminders (renewal / plan-ending notices 7 days ahead, unpaid signups). */
  BILLING_REMINDERS: 'billing-reminders',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Retry policy for every queue: 5 retries, exponential backoff starting at 10 s (10, 20, 40, 80, 160 s). */
export const RETRY = { retryLimit: 5, retryDelay: 10, retryBackoff: true } as const;

/** Cron schedules (pg-boss cron has minute resolution). */
export const SCHEDULES: Partial<Record<QueueName, string>> = {
  [QUEUES.EXPIRE_HOLDS]: '* * * * *', // every minute
  [QUEUES.CLEANUP_IDEMPOTENCY]: '0 * * * *', // hourly
  [QUEUES.RENEW_SUBSCRIPTIONS]: '5 * * * *', // hourly, 5 past
  [QUEUES.BILLING_REMINDERS]: '0 14 * * *', // daily, 14:00 UTC
};

export interface SendJobOptions {
  /** Deterministic job id: sending the same id twice creates one job. */
  id?: string;
  startAfter?: Date;
}

/** Where job-producing services put work. PgBossService in production; a recorder in tests. */
export interface JobQueue {
  send(name: QueueName, data: object, opts?: SendJobOptions): Promise<string | null>;
}
export const JOB_QUEUE = Symbol('JOB_QUEUE');

/** Stable UUID (v5-shaped) from a string, used as a pg-boss job id for de-duplication. */
export function jobId(...parts: (string | number)[]): string {
  const h = createHash('sha256').update(parts.join(':')).digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface CalendarSyncJob {
  tenantId: string;
  reservationId: string;
  action: 'push' | 'update' | 'delete';
}

export interface OutboxEventJob {
  id: string;
  tenantId: string;
  type: string;
  payload: Record<string, unknown>;
}
