import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { PrismaClient } from '@prisma/client';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant, localDate, localInstant } from './helpers/fixtures';

/** BYPASSRLS client (tanco_worker) for test assertions; the owner role is subject to FORCE RLS. */
const sys = new PrismaClient({ datasourceUrl: process.env.SYSTEM_DATABASE_URL });

const guest = { name: 'Ana', email: 'ana@example.com', phone: '+13125550100', marketing_consent: false, sms_consent: true };
const bookingBody = (hold_token: string) => ({ hold_token, guest, note: 'Window please', policy_accepted: true, consent_version: '2026-11-v1' });

async function activeAllocations(rid: string) {
  return sys.tableAllocation.count({ where: { tenantId: rid, active: true } });
}

describe('public booking API', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  beforeAll(async () => {
    app = await bootApp();
    http = request(app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
    await sys.$disconnect();
  });
  beforeEach(resetDb);

  const date = localDate(3);
  const at = (hhmm: string) => localInstant(date, hhmm);

  function hold(slug: string, start: string, party = 2, headers: Record<string, string> = {}) {
    return http.post('/v1/public/booking-holds').set(headers).send({ tenant: slug, start, party_size: party });
  }
  async function book(slug: string, start: string, party = 2) {
    const h = await hold(slug, start, party).expect(201);
    const b = await http.post('/v1/public/bookings').send(bookingBody(h.body.hold_token)).expect(201);
    return { hold: h.body, booking: b.body };
  }

  describe('catalog', () => {
    it('returns tenant, areas, rules and policy; 404 unknown slug', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'cat-1' });
      const r = await http.get('/v1/public/tenants/cat-1/catalog').expect(200);
      expect(r.body.tenant).toMatchObject({ slug: 'cat-1', time_zone: 'America/Chicago', status: 'LIVE', phone: tenant.phone });
      expect(r.body.areas.length).toBeGreaterThan(0);
      expect(r.body.rules).toMatchObject({ max_party: 6, deposit_from_party_size: 6, currency: 'USD' });
      expect(r.body.policy.consent_version).toBe('2026-11-v1');
      expect(JSON.stringify(r.body)).not.toContain(tenant.id);
      await http.get('/v1/public/tenants/nope/catalog').expect(404);
    });

    it('is returned for DRAFT tenants too', async () => {
      await createRestaurantTenant({ slug: 'cat-draft', status: 'DRAFT' });
      const r = await http.get('/v1/public/tenants/cat-draft/catalog').expect(200);
      expect(r.body.tenant.status).toBe('DRAFT');
    });
  });

  describe('availability', () => {
    it('lists slots without table ids, with signed tokens', async () => {
      await createRestaurantTenant({ slug: 'av-1' });
      const r = await http.get('/v1/public/availability').query({ tenant: 'av-1', date, party_size: 2 }).expect(200);
      expect(r.body).toMatchObject({ date, time_zone: 'America/Chicago', party_size: 2, turn_minutes: 75, reason: null });
      expect(r.body.slots.length).toBeGreaterThan(10);
      const s = r.body.slots[0];
      expect(s).toHaveProperty('availability_token');
      expect(s).not.toHaveProperty('tableId');
      expect(JSON.stringify(r.body)).not.toMatch(/tableId/);
    });

    it('empty tenant (no tables) -> NO_TABLE_FITS', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'av-empty' });
      await sys.diningTable.deleteMany({ where: { tenantId: tenant.id } });
      const r = await http.get('/v1/public/availability').query({ tenant: 'av-empty', date, party_size: 2 }).expect(200);
      expect(r.body.slots).toEqual([]);
      expect(r.body.reason).toBe('NO_TABLE_FITS');
    });

    it('closure -> CLOSED', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'av-closed' });
      await sys.closure.create({ data: { tenantId: tenant.id, date, reason: 'Private event' } });
      const r = await http.get('/v1/public/availability').query({ tenant: 'av-closed', date, party_size: 2 }).expect(200);
      expect(r.body).toMatchObject({ reason: 'CLOSED', slots: [] });
    });

    it('party too large -> PARTY_TOO_LARGE with phone', async () => {
      await createRestaurantTenant({ slug: 'av-big' });
      const r = await http.get('/v1/public/availability').query({ tenant: 'av-big', date, party_size: 9 }).expect(200);
      expect(r.body).toMatchObject({ reason: 'PARTY_TOO_LARGE', phone: '+1 312 555 0100', slots: [] });
    });

    it('not live -> 403 TENANT_NOT_LIVE; bad query -> 400', async () => {
      await createRestaurantTenant({ slug: 'av-draft', status: 'DRAFT' });
      const r = await http.get('/v1/public/availability').query({ tenant: 'av-draft', date, party_size: 2 }).expect(403);
      expect(r.body.error.code).toBe('TENANT_NOT_LIVE');
      const bad = await http.get('/v1/public/availability').query({ tenant: 'av-draft', date: 'tomorrow', party_size: 2 }).expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('cache is invalidated by a hold on that date', async () => {
      await createRestaurantTenant({ slug: 'av-cache', tableCount: 1 });
      const q = { tenant: 'av-cache', date, party_size: 4 };
      const before = await http.get('/v1/public/availability').query(q).expect(200);
      expect(before.body.slots.map((s: { start: string }) => s.start)).toContain(at('19:00'));
      await hold('av-cache', at('19:00'), 4).expect(201);
      const after = await http.get('/v1/public/availability').query(q).expect(200);
      expect(after.body.slots.map((s: { start: string }) => s.start)).not.toContain(at('19:00'));
    });
  });

  describe('holds', () => {
    it('happy path: 201 HELD with expiry, no internal ids', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'h-1' });
      const r = await hold('h-1', at('19:00')).expect(201);
      expect(r.body).toMatchObject({ start: at('19:00'), party_size: 2, deposit_required: false, deposit: null });
      expect(r.body.hold_token.length).toBeGreaterThanOrEqual(16);
      const exp = Date.parse(r.body.expires_at) - Date.now();
      expect(exp).toBeGreaterThan(6 * 60_000);
      expect(exp).toBeLessThanOrEqual(7 * 60_000 + 1000);
      const res = await sys.reservation.findFirstOrThrow({ where: { tenantId: tenant.id } });
      expect(res).toMatchObject({ status: 'HELD', source: 'HOSTED' });
      expect(res.tableId).toBeTruthy();
      expect(JSON.stringify(r.body)).not.toContain(res.id);
      expect(await activeAllocations(tenant.id)).toBe(1);
    });

    it('invalid start (not a slot) -> 409 with alternatives', async () => {
      await createRestaurantTenant({ slug: 'h-odd' });
      const r = await hold('h-odd', at('16:00')).expect(409);
      expect(r.body.error.code).toBe('SLOT_UNAVAILABLE');
      expect(r.body.error.details.alternatives).toHaveLength(3);
    });

    it('party too large -> 422 with phone; not live -> 403', async () => {
      await createRestaurantTenant({ slug: 'h-big' });
      const r = await hold('h-big', at('19:00'), 8).expect(422);
      expect(r.body.error).toMatchObject({ code: 'POLICY_VIOLATION', details: { phone: '+1 312 555 0100' } });
      await createRestaurantTenant({ slug: 'h-draft', status: 'DRAFT' });
      expect((await hold('h-draft', at('19:00')).expect(403)).body.error.code).toBe('TENANT_NOT_LIVE');
    });

    it('100 parallel holds for the last free table -> exactly one 201, rest 409, one allocation', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'h-race', tableCount: 1 });
      const results = await Promise.all(Array.from({ length: 100 }, () => hold('h-race', at('19:00'), 4)));
      const codes = results.map((r) => r.status);
      expect(codes.filter((c) => c === 201)).toHaveLength(1);
      expect(codes.filter((c) => c === 409)).toHaveLength(99);
      const conflict = results.find((r) => r.status === 409)!;
      expect(conflict.body.error.code).toBe('SLOT_UNAVAILABLE');
      expect(conflict.body.error.details.alternatives.length).toBeGreaterThan(0);
      expect(conflict.body.error.details.alternatives.map((a: { start: string }) => a.start)).not.toContain(at('19:00'));
      expect(await activeAllocations(tenant.id)).toBe(1);
      expect(await sys.reservation.count({ where: { tenantId: tenant.id } })).toBe(1);
    });

    it('same Idempotency-Key twice -> one reservation, identical responses; different body -> 422', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'h-idem' });
      const body = { tenant: 'h-idem', start: at('19:00'), party_size: 2 };
      const a = await http.post('/v1/public/booking-holds').set('Idempotency-Key', 'k-1').send(body).expect(201);
      const b = await http.post('/v1/public/booking-holds').set('Idempotency-Key', 'k-1').send(body).expect(201);
      expect(b.body).toEqual(a.body);
      expect(await sys.reservation.count({ where: { tenantId: tenant.id } })).toBe(1);
      const c = await http
        .post('/v1/public/booking-holds')
        .set('Idempotency-Key', 'k-1')
        .send({ ...body, party_size: 3 })
        .expect(422);
      expect(c.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('public key mismatch -> 404; matching key -> WIDGET source', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'h-pk' });
      await hold('h-pk', at('19:00'), 2, { 'X-Tanco-Public-Key': 'pk_wrong' }).expect(404);
      await http.get('/v1/public/tenants/h-pk/catalog').set('X-Tanco-Public-Key', 'pk_wrong').expect(404);
      await http.get('/v1/public/availability').set('X-Tanco-Public-Key', 'pk_wrong').query({ tenant: 'h-pk', date, party_size: 2 }).expect(404);
      await hold('h-pk', at('19:00'), 2, { 'X-Tanco-Public-Key': 'pk_test_h-pk' }).expect(201);
      expect((await sys.reservation.findFirstOrThrow({ where: { tenantId: tenant.id } })).source).toBe('WIDGET');
    });
  });

  describe('bookings', () => {
    it('a special occasion is optional, stored, shown to the guest and in the confirmation email; unknown values are rejected', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'occ-1' });
      const h = await hold('occ-1', at('19:00')).expect(201);
      const bad = await http.post('/v1/public/bookings').send({ ...bookingBody(h.body.hold_token), occasion: 'wedding-party' }).expect(400);
      expect(bad.body.error.details.issues[0].path).toBe('occasion');
      const b = await http.post('/v1/public/bookings').send({ ...bookingBody(h.body.hold_token), occasion: 'birthday' }).expect(201);
      expect(b.body.booking.occasion).toBe('birthday');
      expect((await http.get(`/v1/public/bookings/${b.body.manage_token}`).expect(200)).body.occasion).toBe('birthday');
      expect((await sys.reservation.findFirstOrThrow({ where: { tenantId: tenant.id } })).occasion).toBe('birthday');
      // Without one, nothing is stored.
      const { booking } = await book('occ-1', at('20:00'));
      expect(booking.booking.occasion).toBeNull();
    });

    it('confirm without deposit -> CONFIRMED, guest stored, outbox event, PublicBooking shape', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'b-1' });
      const { booking } = await book('b-1', at('19:00'));
      expect(booking.status).toBe('CONFIRMED');
      expect(booking.manage_url).toBe(`http://localhost:3000/manage/${booking.manage_token}`);
      expect(booking.checkout_url).toBeUndefined();
      const res = await sys.reservation.findFirstOrThrow({ where: { tenantId: tenant.id } });
      expect(booking.booking).toMatchObject({
        reference: `TR-${res.id.slice(-6).toUpperCase()}`,
        status: 'CONFIRMED',
        start: at('19:00'),
        local_date: date,
        local_time: '19:00',
        time_zone: 'America/Chicago',
        party_size: 2,
        guest_name: 'Ana',
        note: 'Window please',
        can_cancel: true,
        can_reschedule: true,
        deposit: null,
        tenant: { slug: 'b-1', phone: '+1 312 555 0100', time_zone: 'America/Chicago' },
      });
      expect(booking.booking.label_local).toMatch(/^\w{3} \d{1,2} \w{3} \d{4}, 7:00 PM$/);
      expect(res).toMatchObject({ status: 'CONFIRMED', holdToken: null, consentVersion: '2026-11-v1' });
      expect(await sys.guest.count({ where: { tenantId: tenant.id, email: 'ana@example.com' } })).toBe(1);
      expect(await sys.outboxEvent.count({ where: { tenantId: tenant.id, type: 'reservation.confirmed.v1' } })).toBe(1);
      // A second booking by the same email re-uses the guest.
      await book('b-1', at('20:00'));
      expect(await sys.guest.count({ where: { tenantId: tenant.id } })).toBe(1);
    });

    it('Idempotency-Key on bookings replays the same response after the hold is consumed', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'b-idem' });
      const h = await hold('b-idem', at('19:00')).expect(201);
      const body = bookingBody(h.body.hold_token);
      const a = await http.post('/v1/public/bookings').set('Idempotency-Key', 'bk-1').send(body).expect(201);
      const b = await http.post('/v1/public/bookings').set('Idempotency-Key', 'bk-1').send(body).expect(201);
      expect(b.body).toEqual(a.body);
      expect(await sys.outboxEvent.count({ where: { tenantId: tenant.id, type: 'reservation.confirmed.v1' } })).toBe(1);
      const c = await http.post('/v1/public/bookings').set('Idempotency-Key', 'bk-1').send({ ...body, note: 'other' }).expect(422);
      expect(c.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('confirm after hold expiry -> 410 and the table is free again', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'b-exp', tableCount: 1 });
      const h = await hold('b-exp', at('19:00'), 4).expect(201);
      await sys.reservation.updateMany({ where: { tenantId: tenant.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
      const r = await http.post('/v1/public/bookings').send(bookingBody(h.body.hold_token)).expect(410);
      expect(r.body.error.code).toBe('HOLD_EXPIRED');
      expect((await sys.reservation.findFirstOrThrow({ where: { tenantId: tenant.id } })).status).toBe('EXPIRED');
      expect(await activeAllocations(tenant.id)).toBe(0);
      await hold('b-exp', at('19:00'), 4).expect(201);
    });

    it('unknown hold token -> 404; wrong consent version -> 422', async () => {
      await createRestaurantTenant({ slug: 'b-404' });
      await http.post('/v1/public/bookings').send(bookingBody('x'.repeat(32))).expect(404);
      const h = await hold('b-404', at('19:00')).expect(201);
      const r = await http.post('/v1/public/bookings').send({ ...bookingBody(h.body.hold_token), consent_version: 'old' }).expect(422);
      expect(r.body.error.code).toBe('POLICY_VIOLATION');
    });
  });

  describe('manage by token', () => {
    it('GET works; unknown token -> 404; public key mismatch -> 404', async () => {
      await createRestaurantTenant({ slug: 'm-1' });
      const { booking } = await book('m-1', at('19:00'));
      const r = await http.get(`/v1/public/bookings/${booking.manage_token}`).expect(200);
      expect(r.body).toEqual(booking.booking);
      await http.get('/v1/public/bookings/not-a-token').expect(404);
      await http.get(`/v1/public/bookings/${booking.manage_token}`).set('X-Tanco-Public-Key', 'pk_wrong').expect(404);
    });

    it('reschedule to a free time moves the booking and emits an outbox event', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'm-rs' });
      const { booking } = await book('m-rs', at('19:00'));
      const r = await http.post(`/v1/public/bookings/${booking.manage_token}/reschedule`).send({ start: at('20:30') }).expect(200);
      expect(r.body).toMatchObject({ start: at('20:30'), local_time: '20:30', status: 'CONFIRMED' });
      const res = await sys.reservation.findFirstOrThrow({ where: { tenantId: tenant.id } });
      expect(res.version).toBeGreaterThan(2);
      expect(await activeAllocations(tenant.id)).toBe(1);
      expect(await sys.outboxEvent.count({ where: { tenantId: tenant.id, type: 'reservation.rescheduled.v1' } })).toBe(1);
    });

    it('reschedule into a taken time -> 409, original unchanged', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'm-taken', tableCount: 1 });
      const first = await book('m-taken', at('18:00'), 4);
      await book('m-taken', at('20:00'), 4);
      const before = await sys.reservation.findFirstOrThrow({ where: { manageToken: first.booking.manage_token } });
      const r = await http.post(`/v1/public/bookings/${first.booking.manage_token}/reschedule`).send({ start: at('20:00') }).expect(409);
      expect(r.body.error.code).toBe('SLOT_UNAVAILABLE');
      const after = await sys.reservation.findFirstOrThrow({ where: { manageToken: first.booking.manage_token } });
      expect(after).toMatchObject({ startAt: before.startAt, tableId: before.tableId, version: before.version });
      expect(await activeAllocations(tenant.id)).toBe(2);
    });

    it('reschedule to an overlapping time on its own table works (own allocation excluded)', async () => {
      await createRestaurantTenant({ slug: 'm-self', tableCount: 1 });
      const { booking } = await book('m-self', at('19:00'), 4);
      await http.post(`/v1/public/bookings/${booking.manage_token}/reschedule`).send({ start: at('19:30') }).expect(200);
    });

    it('cancel before cutoff -> CANCELLED and table released; after cutoff -> 422 with phone', async () => {
      const { tenant } = await createRestaurantTenant({ slug: 'm-cancel' });
      const { booking } = await book('m-cancel', at('19:00'));
      const r = await http.post(`/v1/public/bookings/${booking.manage_token}/cancel`).send({ reason: 'sick' }).expect(200);
      expect(r.body).toMatchObject({ status: 'CANCELLED', can_cancel: false, can_reschedule: false });
      expect(await activeAllocations(tenant.id)).toBe(0);
      // Again: idempotent
      await http.post(`/v1/public/bookings/${booking.manage_token}/cancel`).send({}).expect(200);

      const late = await book('m-cancel', at('20:00'));
      // Move it to start in 60 minutes (inside the 120-minute cutoff).
      const soon = new Date(Date.now() + 60 * 60_000);
      await sys.reservation.updateMany({
        where: { manageToken: late.booking.manage_token },
        data: { startAt: soon, endAt: new Date(soon.getTime() + 75 * 60_000) },
      });
      const c = await http.post(`/v1/public/bookings/${late.booking.manage_token}/cancel`).send({}).expect(422);
      expect(c.body.error).toMatchObject({ code: 'POLICY_VIOLATION', details: { phone: '+1 312 555 0100' } });
      const g = await http.get(`/v1/public/bookings/${late.booking.manage_token}`).expect(200);
      expect(g.body).toMatchObject({ status: 'CONFIRMED', can_cancel: false });
      const rs = await http.post(`/v1/public/bookings/${late.booking.manage_token}/reschedule`).send({ start: at('21:00') }).expect(422);
      expect(rs.body.error.code).toBe('POLICY_VIOLATION');
    });

    it('ics returns text/calendar with a VEVENT', async () => {
      await createRestaurantTenant({ slug: 'm-ics' });
      const { booking } = await book('m-ics', at('19:00'));
      const r = await http.get(`/v1/public/bookings/${booking.manage_token}/ics`).buffer(true).parse((res, cb) => {
        let data = '';
        res.on('data', (c: Buffer) => (data += c.toString()));
        res.on('end', () => cb(null, data));
      }).expect(200);
      expect(r.headers['content-type']).toMatch(/text\/calendar/);
      const text = r.body as string;
      expect(text).toContain('BEGIN:VCALENDAR\r\n');
      expect(text).toContain('BEGIN:VEVENT');
      expect(text).toMatch(/DTSTART:\d{8}T\d{6}Z/);
      expect(text).toContain(`DTSTART:${at('19:00').replace(/[-:]/g, '').replace('.000', '')}`);
      expect(text).toMatch(/UID:[0-9a-f]{32}@tanco-reserve/);
      expect(text.replace(/\r\n /g, '')).toContain(booking.manage_token);
      await http.get('/v1/public/bookings/nope/ics').expect(404);
    });
  });

  it('spec §16 error contract: suspended tenant → 403 TENANT_DISABLED with a request id, nothing public is served', async () => {
    const { tenant } = await createRestaurantTenant({ slug: 'p-suspended' });
    const holdOk = await hold('p-suspended', at('19:00')).expect(201);
    await sys.tenant.update({ where: { id: tenant.id }, data: { status: 'SUSPENDED' } });
    const cat = await http.get('/v1/public/tenants/p-suspended/catalog').expect(403);
    expect(cat.body.error).toMatchObject({ code: 'TENANT_DISABLED', message: 'This business is not available' });
    expect(cat.body.error.request_id).toEqual(expect.any(String));
    await hold('p-suspended', at('20:00')).expect(403);
    const b = await http.post('/v1/public/bookings').send(bookingBody(holdOk.body.hold_token)).expect(403);
    expect(b.body.error.code).toBe('TENANT_DISABLED');
  });
});
