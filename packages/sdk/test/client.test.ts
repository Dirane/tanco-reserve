import { describe, expect, it, vi } from 'vitest';
import { TancoApiError, TancoClient, isTancoError } from '../src';

function fakeFetch(handler: (url: URL, init: RequestInit) => { status: number; body?: unknown; headers?: Record<string, string> }) {
  return vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
    const r = handler(new URL(String(input)), init ?? {});
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  });
}

describe('TancoClient', () => {
  it('public calls send the public key, query params and an Idempotency-Key on writes', async () => {
    const f = fakeFetch((url, init) => {
      const h = init.headers as Record<string, string>;
      expect(h['X-Tanco-Public-Key']).toBe('pk_test');
      if (url.pathname.endsWith('/availability')) {
        expect(url.searchParams.get('date')).toBe('2027-01-12');
        return { status: 200, body: { date: '2027-01-12', slots: [] } };
      }
      expect(h['Idempotency-Key']).toMatch(/.+/);
      return { status: 201, body: { hold_token: 'h'.repeat(20), expires_at: 'x' } };
    });
    const c = new TancoClient({ baseUrl: 'http://api.test', publicKey: 'pk_test', fetch: f as unknown as typeof fetch });
    await c.public.serviceAvailability('svc1', { tenant: 'salon', date: '2027-01-12' });
    const hold = await c.public.hold({ tenant: 'salon', service_id: 'svc1', start: '2027-01-12T15:00:00Z' });
    expect(hold.hold_token).toHaveLength(20);
  });

  it('confirm reports paymentPending on 202', async () => {
    const f = fakeFetch(() => ({ status: 202, body: { status: 'PENDING_PAYMENT', checkout_url: 'https://pay', booking: {}, manage_token: 't', manage_url: 'u' } }));
    const c = new TancoClient({ baseUrl: 'http://api.test', fetch: f as unknown as typeof fetch });
    const r = await c.public.confirm({ hold_token: 'x'.repeat(16), guest: { name: 'A' }, policy_accepted: true, consent_version: 'v1' });
    expect(r.paymentPending).toBe(true);
    expect(r.checkout_url).toBe('https://pay');
  });

  it('admin calls carry the bearer token (lazy) and tenant header', async () => {
    const f = fakeFetch((_url, init) => {
      const h = init.headers as Record<string, string>;
      expect(h.Authorization).toBe('Bearer tok');
      expect(h['X-Restaurant-Id']).toBe('r1');
      return { status: 200, body: { items: [], nextCursor: null } };
    });
    const c = new TancoClient({ baseUrl: 'http://api.test', accessToken: async () => 'tok', restaurantId: 'r1', fetch: f as unknown as typeof fetch });
    expect((await c.admin.bookings({ from: '2027-01-01', limit: 10 })).items).toEqual([]);
  });

  it('errors become TancoApiError with code, request id, retry guidance and field errors', async () => {
    const f = fakeFetch((url) =>
      url.pathname.includes('catalog')
        ? { status: 429, headers: { 'Retry-After': '30' }, body: { error: { code: 'RATE_LIMITED', message: 'Too many requests', request_id: 'req-9' } } }
        : { status: 400, body: { error: { code: 'VALIDATION_ERROR', message: 'bad', details: { issues: [{ path: ['guest', 'email'], message: 'Invalid email' }] }, request_id: 'r' } } },
    );
    const c = new TancoClient({ baseUrl: 'http://api.test', fetch: f as unknown as typeof fetch });
    const e1 = await c.public.catalog('x').catch((e) => e);
    expect(isTancoError(e1, 'RATE_LIMITED')).toBe(true);
    expect(e1).toMatchObject({ status: 429, requestId: 'req-9', retryAfterSeconds: 30, retryable: true });
    const e2 = (await c.public.joinWaitlist({ tenant: 'x', date: '2027-01-01', party_size: 1, guest: { name: 'A' } }).catch((e) => e)) as TancoApiError;
    expect(e2.retryable).toBe(false);
    expect(e2.fieldErrors()).toEqual({ 'guest.email': 'Invalid email' });
  });

  it('network failures are NETWORK_ERROR and retryable', async () => {
    const c = new TancoClient({ baseUrl: 'http://api.test', fetch: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
    const e = (await c.public.catalog('x').catch((x) => x)) as TancoApiError;
    expect(e.code).toBe('NETWORK_ERROR');
    expect(e.retryable).toBe(true);
  });
});
