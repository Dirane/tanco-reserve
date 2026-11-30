import type { WebhookDelivery, WebhookEndpoint } from '@prisma/client';
import { EVENT_TYPES, type EventType } from '@tanco/shared';

/**
 * Events that never leave the platform (auth codes, invites, "find my booking" link emails) or are only sent
 * on request (test). Anything added to EVENT_TYPES is public by default, so internal triggers must be listed here;
 * test/sdk-contract.test.ts fails if the SDK's documented list and this one drift apart.
 */
const INTERNAL_EVENTS: readonly string[] = ['auth.mfa_code.v1', 'member.invited.v1', 'booking.link_requested.v1', 'webhook.test.v1'];

/** Event types customers can subscribe to. */
export const SUBSCRIBABLE_EVENTS: EventType[] = EVENT_TYPES.filter((t) => !INTERNAL_EVENTS.includes(t));

export const isFanOutEvent = (type: string) => SUBSCRIBABLE_EVENTS.includes(type as EventType);

/** Webhook backoff before attempt n+1 (index = attempts made - 1). 8 attempts in total, then DEAD. */
export const WEBHOOK_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000, 12 * 3600_000, 24 * 3600_000];
export const WEBHOOK_MAX_ATTEMPTS = 8;

export interface WebhookBody {
  id: string;
  type: string;
  occurred_at: string;
  tenant_id: string;
  data: Record<string, unknown>;
}

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Event body (spec §16): {id, type, occurred_at, tenant_id, data}. Outbox payloads carry ids only, never guest PII. */
export function webhookBody(ev: { id: string; type: string; restaurantId: string; payload: unknown; createdAt: Date }): WebhookBody {
  const p = (ev.payload && typeof ev.payload === 'object' ? ev.payload : {}) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) data[snake(k)] = v;
  if (typeof p.reservationId === 'string') data.reference = `TR-${p.reservationId.slice(-6).toUpperCase()}`;
  if (typeof p.to === 'string' && data.status === undefined) data.status = p.to;
  return { id: ev.id, type: ev.type, occurred_at: ev.createdAt.toISOString(), tenant_id: ev.restaurantId, data };
}

export function endpointView(e: WebhookEndpoint) {
  return {
    id: e.id,
    url: e.url,
    description: e.description,
    events: e.events,
    active: e.active,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export function deliveryView(d: WebhookDelivery, opts: { payload?: boolean } = {}) {
  return {
    id: d.id,
    endpointId: d.endpointId,
    eventId: d.eventId,
    eventType: d.eventType,
    status: d.status,
    attempts: d.attempts,
    lastStatusCode: d.lastStatusCode,
    lastError: d.lastError,
    nextAttemptAt: d.status === 'PENDING' || d.status === 'FAILED' ? (d.nextAttemptAt?.toISOString() ?? null) : null,
    deliveredAt: d.deliveredAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    ...(opts.payload ? { payload: d.payload } : {}),
  };
}
