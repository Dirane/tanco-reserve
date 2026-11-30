import './helpers/env';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { TancoClient, isTancoError } from '@tanco/sdk';
import { WEBHOOK_EVENT_TYPES, constructEvent } from '@tanco/sdk/webhooks';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { addResource, addService, createTenant, guest, localDate, sys } from './universal-helpers';
import { SUBSCRIBABLE_EVENTS, webhookBody } from '../src/platform/webhook-events';
import { EVENT_ID_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, signatureHeaderValue } from '../src/platform/webhook-security';

/**
 * The published SDK (packages/sdk) against the real API over HTTP: the documented booking flow,
 * the error contract, admin search, and webhook signatures produced by the API and verified by the SDK.
 */
describe('SDK contract', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    app = await bootApp();
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
    await sys.$disconnect();
  });
  beforeEach(resetDb);

  async function salon() {
    const t = await createTenant({ slug: 'sdk-salon' });
    const alex = await addResource(t.restaurant.id, { name: 'Alex' });
    const cut = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Cut', durationMinutes: 30, priceMinor: 4000, currency: 'USD' }, [{ resourceId: alex.id, role: 'provider' }]);
    const color = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Colour', durationMinutes: 60, priceMinor: 10000, currency: 'USD', paymentMode: 'DEPOSIT', depositPercent: 20 }, [{ resourceId: alex.id, role: 'provider' }]);
    return { ...t, alex, cut, color };
  }

  it('public flow: catalog → availability → idempotent hold → confirm (201 / 202) → manage → cancel', async () => {
    const s = await salon();
    const tanco = new TancoClient({ baseUrl, publicKey: s.restaurant.publicKey });
    const catalog = await tanco.public.catalog(s.slug);
    expect(catalog.services.map((x) => x.name).sort()).toEqual(['Colour', 'Cut']);
    expect(catalog.services.find((x) => x.name === 'Cut')!.staff).toEqual([{ id: s.alex.id, name: 'Alex' }]);

    const date = localDate(2);
    const day = await tanco.public.serviceAvailability(s.cut.id, { tenant: s.slug, date });
    const slot = day.slots.find((x) => (x.remaining ?? 1) > 0)!;
    expect(slot.start).toMatch(/Z$/);

    const key = 'sdk-hold-1';
    const hold = await tanco.public.hold({ tenant: s.slug, service_id: s.cut.id, start: slot.start }, key);
    const replay = await tanco.public.hold({ tenant: s.slug, service_id: s.cut.id, start: slot.start }, key);
    expect(replay.hold_token).toBe(hold.hold_token);

    const booked = await tanco.public.confirm({ hold_token: hold.hold_token, guest, policy_accepted: true, consent_version: '2026-11-v1' });
    expect(booked).toMatchObject({ status: 'CONFIRMED', paymentPending: false });
    expect((await tanco.public.booking(booked.manage_token)).reference).toBe(booked.booking.reference);
    await tanco.public.cancel(booked.manage_token, { reason: 'SDK test' });
    expect((await tanco.public.booking(booked.manage_token)).status).toBe('CANCELLED');

    const slot2 = (await tanco.public.serviceAvailability(s.color.id, { tenant: s.slug, date })).slots.find((x) => (x.remaining ?? 1) > 0)!;
    const h2 = await tanco.public.hold({ tenant: s.slug, service_id: s.color.id, start: slot2.start });
    expect(h2.deposit_required).toBe(true);
    const pending = await tanco.public.confirm({ hold_token: h2.hold_token, guest, policy_accepted: true, consent_version: '2026-11-v1' });
    expect(pending).toMatchObject({ status: 'PENDING_PAYMENT', paymentPending: true, checkout_url: expect.stringContaining('/sim/checkout/') });
  });

  it('error contract through the SDK: codes, request ids, field errors, suspended tenant', async () => {
    const s = await salon();
    const tanco = new TancoClient({ baseUrl });
    const notFound = await tanco.public.catalog('no-such-business').catch((e) => e);
    expect(isTancoError(notFound, 'NOT_FOUND')).toBe(true);
    expect(notFound.requestId).toEqual(expect.any(String));

    const invalid = await tanco.public.hold({ tenant: s.slug, service_id: s.cut.id }).catch((e) => e);
    expect(isTancoError(invalid, 'VALIDATION_ERROR')).toBe(true);
    expect(Object.keys(invalid.fieldErrors())).toContain('start');

    await sys.restaurant.update({ where: { id: s.restaurant.id }, data: { status: 'SUSPENDED' } });
    const disabled = await tanco.public.catalog(s.slug).catch((e) => e);
    expect(isTancoError(disabled, 'TENANT_DISABLED')).toBe(true);
    expect(disabled.status).toBe(403);
  });

  it('admin: login, bookings search with cursor, webhook endpoint secret shown once', async () => {
    const s = await salon();
    const anon = new TancoClient({ baseUrl });
    const login = await anon.admin.login(s.users.OWNER.email, 'password123');
    expect(login.accessToken).toEqual(expect.any(String));
    const admin = new TancoClient({ baseUrl, accessToken: login.accessToken });

    const tanco = new TancoClient({ baseUrl });
    const date = localDate(3);
    const all = (await tanco.public.serviceAvailability(s.cut.id, { tenant: s.slug, date })).slots;
    // Three non-overlapping 30-minute appointments with the one stylist.
    const slots = all.filter((x, i) => i === 0 || Date.parse(x.start) - Date.parse(all[0]!.start) >= 0).filter((x) => (Date.parse(x.start) - Date.parse(all[0]!.start)) % (60 * 60_000) === 0).slice(0, 3);
    for (const slot of slots) {
      const h = await tanco.public.hold({ tenant: s.slug, service_id: s.cut.id, start: slot.start });
      await tanco.public.confirm({ hold_token: h.hold_token, guest, policy_accepted: true, consent_version: '2026-11-v1' });
    }
    const p1 = await admin.admin.bookings({ from: date, to: date, limit: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = await admin.admin.bookings({ from: date, to: date, limit: 2, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();

    const ep = await admin.admin.createWebhookEndpoint({ url: `${baseUrl}/hooks` /* loopback is allowed outside production (WEBHOOK_ALLOW_PRIVATE) */, events: ['reservation.confirmed.v1'] });
    expect(ep.secret).toMatch(/^whsec_/);
    const listed = await admin.admin.webhookEndpoints();
    expect(listed.items.find((x) => x.id === ep.id)).not.toHaveProperty('secret');

    const anonymous = await new TancoClient({ baseUrl }).admin.services().catch((e) => e);
    expect(isTancoError(anonymous, 'UNAUTHENTICATED')).toBe(true);
  });

  it('webhooks: what the API signs, the SDK verifies; event lists match', () => {
    const secret = 'whsec_contract';
    const body = JSON.stringify(
      webhookBody({ id: 'evt_1', type: 'reservation.confirmed.v1', restaurantId: 'r1', payload: { reservationId: 'abcdef123456', status: 'CONFIRMED' }, createdAt: new Date('2027-01-10T12:01:00Z') }),
    );
    const ts = Math.floor(Date.now() / 1000);
    const headers = { [SIGNATURE_HEADER]: signatureHeaderValue(secret, ts, body), [TIMESTAMP_HEADER]: String(ts), [EVENT_ID_HEADER]: 'evt_1' };
    const ev = constructEvent<{ reservation_id: string; reference: string }>(body, headers, secret);
    expect(ev).toMatchObject({ id: 'evt_1', type: 'reservation.confirmed.v1', tenant_id: 'r1', occurred_at: '2027-01-10T12:01:00.000Z' });
    expect(ev.data).toMatchObject({ reservation_id: 'abcdef123456', reference: 'TR-123456' });
    expect([...WEBHOOK_EVENT_TYPES].sort()).toEqual([...SUBSCRIBABLE_EVENTS].sort());
  });
});
