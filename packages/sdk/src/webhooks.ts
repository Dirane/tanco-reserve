import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verify Tanco Reserve webhook deliveries (server-side; import from "@tanco/sdk/webhooks").
 *
 * Each delivery is a POST with a JSON body { id, type, occurred_at, tenant_id, data } and the headers
 *   X-Tanco-Event-ID   evt id (store it and drop duplicates: deliveries are at-least-once)
 *   X-Tanco-Timestamp  unix seconds when signed
 *   X-Tanco-Signature  v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>" with the endpoint secret>
 * During a secret rotation the header may carry several v1= values; any match is accepted.
 *
 * Always verify the RAW body bytes, before any JSON parsing or re-serialising.
 */
export const DEFAULT_TOLERANCE_SECONDS = 300;

export interface WebhookEvent<T = Record<string, unknown>> {
  id: string;
  type: string;
  occurred_at: string;
  tenant_id: string;
  data: T;
}

export class WebhookVerificationError extends Error {
  readonly name = 'WebhookVerificationError';
  constructor(readonly reason: 'missing_header' | 'bad_timestamp' | 'timestamp_out_of_range' | 'signature_mismatch' | 'bad_payload') {
    super(`Webhook verification failed: ${reason}`);
  }
}

type HeaderBag = Record<string, string | string[] | undefined> | { get(name: string): string | null };

function header(headers: HeaderBag, name: string): string | undefined {
  if (typeof (headers as { get?: unknown }).get === 'function') return (headers as { get(n: string): string | null }).get(name) ?? undefined;
  const bag = headers as Record<string, string | string[] | undefined>;
  const key = Object.keys(bag).find((k) => k.toLowerCase() === name.toLowerCase());
  const v = key ? bag[key] : undefined;
  return Array.isArray(v) ? v[0] : v;
}

export function computeSignature(secret: string, timestamp: number | string, body: string | Uint8Array): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

/**
 * Verify and parse a delivery. Throws WebhookVerificationError on any problem.
 *
 *   app.post('/tanco', express.raw({ type: 'application/json' }), (req, res) => {
 *     const event = constructEvent(req.body, req.headers, process.env.TANCO_WEBHOOK_SECRET!);
 *     if (await seen(event.id)) return res.sendStatus(200); // duplicate
 *     ...; res.sendStatus(200);
 *   });
 */
export function constructEvent<T = Record<string, unknown>>(
  rawBody: string | Uint8Array,
  headers: HeaderBag,
  secret: string,
  opts: { toleranceSeconds?: number; nowMs?: number } = {},
): WebhookEvent<T> {
  const sig = header(headers, 'X-Tanco-Signature');
  const tsRaw = header(headers, 'X-Tanco-Timestamp');
  if (!sig || !tsRaw || !secret) throw new WebhookVerificationError('missing_header');
  if (!/^\d{1,12}$/.test(tsRaw)) throw new WebhookVerificationError('bad_timestamp');
  const ts = Number(tsRaw);
  const now = (opts.nowMs ?? Date.now()) / 1000;
  if (Math.abs(now - ts) > (opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS)) throw new WebhookVerificationError('timestamp_out_of_range');
  const expected = Buffer.from(computeSignature(secret, ts, rawBody), 'hex');
  const ok = sig
    .split(/[,\s]+/)
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const got = Buffer.from(p.slice(3), 'hex');
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
  if (!ok) throw new WebhookVerificationError('signature_mismatch');
  try {
    const text = typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8');
    const ev = JSON.parse(text) as WebhookEvent<T>;
    if (!ev || typeof ev.id !== 'string' || typeof ev.type !== 'string') throw new Error('shape');
    return ev;
  } catch {
    throw new WebhookVerificationError('bad_payload');
  }
}

/** Boolean form of constructEvent. */
export function verifySignature(rawBody: string | Uint8Array, headers: HeaderBag, secret: string, opts?: { toleranceSeconds?: number; nowMs?: number }): boolean {
  try {
    constructEvent(rawBody, headers, secret, opts);
    return true;
  } catch {
    return false;
  }
}

/** Event types you can subscribe to (kept in sync with the API by a contract test). */
export const WEBHOOK_EVENT_TYPES = [
  'reservation.confirmed.v1',
  'reservation.pending_payment.v1',
  'reservation.rescheduled.v1',
  'reservation.cancelled.v1',
  'reservation.status_changed.v1',
  'reservation.pending_approval.v1',
  'reservation.approved.v1',
  'reservation.rejected.v1',
  'session.cancelled.v1',
  'waitlist.joined.v1',
  'waitlist.offered.v1',
  'payment.succeeded.v1',
  'payment.refunded.v1',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];
