import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WebhookVerificationError, constructEvent, verifySignature } from '../src/webhooks';

const secret = 'whsec_test';
const body = JSON.stringify({ id: 'evt_1', type: 'reservation.confirmed.v1', occurred_at: '2027-01-10T12:01:00Z', tenant_id: 'r1', data: { status: 'CONFIRMED' } });
const now = 1_800_000_000_000;
const ts = String(now / 1000);
const sign = (s: string, t = ts, b = body) => `v1=${createHmac('sha256', s).update(`${t}.${b}`).digest('hex')}`;

describe('webhook verification', () => {
  it('accepts a valid delivery (any header casing, Headers object, rotated secrets)', () => {
    const ev = constructEvent(body, { 'x-tanco-signature': sign(secret), 'x-tanco-timestamp': ts }, secret, { nowMs: now });
    expect(ev).toMatchObject({ id: 'evt_1', type: 'reservation.confirmed.v1' });
    const h = new Headers({ 'X-Tanco-Signature': `${sign('whsec_old')}, ${sign(secret)}`, 'X-Tanco-Timestamp': ts });
    expect(verifySignature(Buffer.from(body), h, secret, { nowMs: now })).toBe(true);
  });

  it('rejects tampering, wrong secrets, stale timestamps and missing headers', () => {
    const reason = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as WebhookVerificationError).reason;
      }
      return 'ok';
    };
    expect(reason(() => constructEvent(body.replace('CONFIRMED', 'CANCELLED'), { 'X-Tanco-Signature': sign(secret), 'X-Tanco-Timestamp': ts }, secret, { nowMs: now }))).toBe('signature_mismatch');
    expect(reason(() => constructEvent(body, { 'X-Tanco-Signature': sign('other'), 'X-Tanco-Timestamp': ts }, secret, { nowMs: now }))).toBe('signature_mismatch');
    expect(reason(() => constructEvent(body, { 'X-Tanco-Signature': sign(secret), 'X-Tanco-Timestamp': ts }, secret, { nowMs: now + 301_000 }))).toBe('timestamp_out_of_range');
    expect(reason(() => constructEvent(body, { 'X-Tanco-Timestamp': ts }, secret, { nowMs: now }))).toBe('missing_header');
    expect(reason(() => constructEvent(body, { 'X-Tanco-Signature': sign(secret, '1e9'), 'X-Tanco-Timestamp': '1e9' }, secret, { nowMs: now }))).toBe('bad_timestamp');
  });
});
