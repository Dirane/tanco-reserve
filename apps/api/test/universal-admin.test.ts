import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { addResource, addService, asTenant, at, confirmBody, createTenant, localDate, sys } from './universal-helpers';

let app: INestApplication;
const http = () => request(app.getHttpServer());
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
async function login(email: string) {
  const r = await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200);
  return r.body.accessToken as string;
}

describe('universal admin API', () => {
  let t: Awaited<ReturnType<typeof createTenant>>;
  let owner: string;
  let host: string;
  const date = localDate(3);

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
    await sys.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    t = await createTenant({ industry: 'salon' });
    owner = await login(t.users.OWNER.email);
    host = await login(t.users.HOST.email);
  });

  const api = (token = owner) => ({
    get: (url: string) => http().get(url).set(auth(token)),
    post: (url: string, body: object = {}) => http().post(url).set(auth(token)).send(body),
    patch: (url: string, body: object) => http().patch(url).set(auth(token)).send(body),
    put: (url: string, body: object) => http().put(url).set(auth(token)).send(body),
    del: (url: string) => http().delete(url).set(auth(token)),
  });

  describe('services and resources', () => {
    it('CRUD, links, hours, validation, roles, audit', async () => {
      const a = api();
      const res = await a.post('/v1/admin/resources', { type: 'STAFF', name: 'Alex', color: '#123456', userId: t.users.MANAGER.id }).expect(201);
      expect(res.body).toMatchObject({ type: 'STAFF', name: 'Alex', capacity: 1, active: true, hours: [], userId: t.users.MANAGER.id });
      expect(res.body.restaurantId).toBeUndefined();
      const hours = await a.put(`/v1/admin/resources/${res.body.id}/hours`, { hours: [{ weekday: 1, startTime: '10:00', endTime: '14:00' }] }).expect(200);
      expect(hours.body.hours).toEqual([{ weekday: 1, startTime: '10:00', endTime: '14:00' }]);
      await a.put(`/v1/admin/resources/${res.body.id}/hours`, { hours: [{ weekday: 1, startTime: '14:00', endTime: '10:00' }] }).expect(400);

      const created = await a
        .post('/v1/admin/services', {
          model: 'TIME_SLOT',
          name: 'Haircut',
          durationMinutes: 30,
          priceMinor: 4500,
          intakeFields: [{ key: 'hair', label: 'Hair', type: 'select', options: ['short', 'long'], required: true }],
        })
        .expect(201);
      expect(created.body).toMatchObject({ name: 'Haircut', model: 'TIME_SLOT', revision: 1, links: [], slotIntervalMinutes: 15, paymentMode: 'PAY_ON_ARRIVAL' });
      const sid = created.body.id;

      const bad = await a.post('/v1/admin/services', { model: 'TIME_SLOT', name: 'Bad', durationMinutes: 30, paymentMode: 'DEPOSIT' }).expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
      await a.post('/v1/admin/services', { model: 'TABLE_PARTY', name: 'X', durationMinutes: 30 }).expect(400);
      const dup = await a.post('/v1/admin/services', { model: 'TIME_SLOT', name: 'Haircut', durationMinutes: 30 }).expect(422);
      expect(dup.body.error.code).toBe('POLICY_VIOLATION');

      const linked = await a.put(`/v1/admin/services/${sid}/resources`, { links: [{ resourceId: res.body.id }] }).expect(200);
      expect(linked.body.links).toEqual([{ resourceId: res.body.id, resourceName: 'Alex', resourceType: 'STAFF', resourceActive: true, role: 'primary' }]);

      const patched = await a.patch(`/v1/admin/services/${sid}`, { priceMinor: 5000, maxDurationMinutes: 60 }).expect(200);
      expect(patched.body).toMatchObject({ priceMinor: 5000, revision: 2 });
      // Merged values must stay consistent with the database rules.
      await a.patch(`/v1/admin/services/${sid}`, { durationMinutes: 90 }).expect(422);
      await a.patch(`/v1/admin/services/${sid}`, { paymentMode: 'DEPOSIT' }).expect(400);

      expect((await a.get('/v1/admin/services').expect(200)).body.items).toHaveLength(1);
      expect((await api(host).get(`/v1/admin/services/${sid}`).expect(200)).body.id).toBe(sid);
      const del = await a.del(`/v1/admin/services/${sid}`).expect(200);
      expect(del.body.active).toBe(false);
      expect((await a.get('/v1/admin/services').expect(200)).body.items).toHaveLength(0);
      expect((await a.get('/v1/admin/services?includeInactive=true').expect(200)).body.items).toHaveLength(1);
      await a.del(`/v1/admin/resources/${res.body.id}`).expect(200);
      expect((await a.get('/v1/admin/resources').expect(200)).body.items).toHaveLength(0);

      const actions = (await sys.auditLog.findMany({ where: { restaurantId: t.restaurant.id } })).map((x) => x.action);
      expect(actions).toEqual(expect.arrayContaining(['resource.created', 'resource.hours_set', 'service.created', 'service.resources_set', 'service.updated', 'resource.updated']));
    });

    it('HOST cannot write (403) but can read; unknown or foreign user id 404', async () => {
      const h = api(host);
      expect((await h.post('/v1/admin/services', { model: 'TIME_SLOT', name: 'X', durationMinutes: 30 }).expect(403)).body.error.code).toBe('FORBIDDEN');
      await h.post('/v1/admin/resources', { type: 'ROOM', name: 'R' }).expect(403);
      await h.post('/v1/admin/blackouts', { startAt: at(date, '09:00'), endAt: at(date, '10:00') }).expect(403);
      await h.post('/v1/admin/sessions', { serviceId: 'x', startAt: at(date, '09:00') }).expect(403);
      await h.put('/v1/admin/services/x/rates', { rates: [] }).expect(403);
      await h.get('/v1/admin/services').expect(200);
      await h.get('/v1/admin/resources').expect(200);
      await h.get('/v1/admin/sessions').expect(200);
      await h.get('/v1/admin/blackouts').expect(200);
      await h.get('/v1/admin/approvals').expect(200);
      await http().get('/v1/admin/services').expect(401);

      const other = await createTenant();
      await api().post('/v1/admin/resources', { type: 'STAFF', name: 'Z', userId: other.users.OWNER.id }).expect(404);
    });

    it("another tenant's ids are 404 everywhere (never 500), and nothing of theirs changes", async () => {
      const other = await createTenant();
      const theirRes = await addResource(other.restaurant.id, { name: 'Theirs', type: 'ROOM' });
      const theirSvc = await addService(other.restaurant.id, 'CAPACITY_SESSION', { name: 'Theirs' });
      const mine = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Mine' });
      const a = api();
      await a.get(`/v1/admin/services/${theirSvc.id}`).expect(404);
      await a.patch(`/v1/admin/services/${theirSvc.id}`, { name: 'hacked' }).expect(404);
      await a.del(`/v1/admin/services/${theirSvc.id}`).expect(404);
      await a.put(`/v1/admin/services/${mine.id}/resources`, { links: [{ resourceId: theirRes.id }] }).expect(404);
      await a.put(`/v1/admin/services/${theirSvc.id}/resources`, { links: [] }).expect(404);
      await a.patch(`/v1/admin/resources/${theirRes.id}`, { name: 'hacked' }).expect(404);
      await a.put(`/v1/admin/resources/${theirRes.id}/hours`, { hours: [] }).expect(404);
      await a.post('/v1/admin/blackouts', { resourceId: theirRes.id, startAt: at(date, '09:00'), endAt: at(date, '10:00') }).expect(404);
      await a.post('/v1/admin/sessions', { serviceId: theirSvc.id, startAt: at(date, '09:00'), capacity: 5 }).expect(404);
      await a.get(`/v1/admin/services/${theirSvc.id}/rates`).expect(404);
      await a.put(`/v1/admin/services/${theirSvc.id}/rates`, { rates: [{ date, priceMinor: 1 }] }).expect(404);
      await a.post('/v1/admin/bookings', { serviceId: theirSvc.id, start: at(date, '09:00'), guest: { name: 'X' } }).expect(404);
      expect((await sys.service.findUniqueOrThrow({ where: { id: theirSvc.id } })).name).toBe('Theirs');
      expect(await sys.serviceResource.count()).toBe(0);
    });
  });

  describe('sessions', () => {
    async function classSetup() {
      const coach = await addResource(t.restaurant.id, { name: 'Coach' });
      const yoga = await addService(t.restaurant.id, 'CAPACITY_SESSION', { name: 'Yoga', durationMinutes: 60, bufferAfterMinutes: 15, maxQuantity: 5, priceMinor: 2000, priceUnit: 'PER_PERSON', paymentMode: 'FULL_PREPAY' });
      return { coach, yoga };
    }

    it('create allocates the instructor; overlapping session for the same instructor -> 409; capacity patch rule', async () => {
      const { coach, yoga } = await classSetup();
      const a = api();
      const s = await a.post('/v1/admin/sessions', { serviceId: yoga.id, startAt: at(date, '18:00'), capacity: 3, resourceId: coach.id }).expect(201);
      expect(s.body).toMatchObject({ capacity: 3, booked: 0, remaining: 3, resourceName: 'Coach', status: 'SCHEDULED', endAt: at(date, '19:00') });
      // 19:00 starts inside the 15-minute changeover.
      const clash = await a.post('/v1/admin/sessions', { serviceId: yoga.id, startAt: at(date, '19:00'), capacity: 3, resourceId: coach.id }).expect(409);
      expect(clash.body.error.details.reason).toBe('RESOURCE_BUSY');
      await a.post('/v1/admin/sessions', { serviceId: yoga.id, startAt: at(date, '19:15'), capacity: 3, resourceId: coach.id }).expect(201);
      await a.post('/v1/admin/sessions', { serviceId: yoga.id, startAt: at(date, '20:30') }).expect(400); // capacity required
      const haircut = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Cut' });
      await a.post('/v1/admin/sessions', { serviceId: haircut.id, startAt: at(date, '09:00'), capacity: 2 }).expect(422);

      // The instructor cannot be booked for an appointment during the class.
      const cut = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Private', durationMinutes: 30 }, [{ resourceId: coach.id }]);
      await a.post('/v1/admin/bookings', { serviceId: cut.id, start: at(date, '18:30'), guest: { name: 'P' } }).expect(409);

      const h = await http().post('/v1/public/booking-holds').send({ tenant: t.slug, service_id: yoga.id, session_id: s.body.id, quantity: 2 }).expect(201);
      expect(h.body.quote.total_minor).toBe(4000);
      const lower = await a.patch(`/v1/admin/sessions/${s.body.id}`, { capacity: 1 }).expect(422);
      expect(lower.body.error.details.booked).toBe(2);
      const ok = await a.patch(`/v1/admin/sessions/${s.body.id}`, { capacity: 2, note: 'Bring a mat' }).expect(200);
      expect(ok.body).toMatchObject({ capacity: 2, booked: 2, remaining: 0, note: 'Bring a mat' });
    });

    it('bulk weekly rule: independent sessions, DST-gap time skipped, closures skipped, conflicts listed', async () => {
      const { coach, yoga } = await classSetup();
      await asTenant(t.restaurant.id, (tx) => tx.service.update({ where: { id: yoga.id }, data: { maxDaysAhead: 730 } }));
      await asTenant(t.restaurant.id, (tx) => tx.closure.create({ data: { restaurantId: t.restaurant.id, date: '2027-03-10' } }));
      const a = api();
      // 2027-03-14 (Sunday) has no 02:30 in America/Chicago.
      const r = await a
        .post('/v1/admin/sessions/bulk', { serviceId: yoga.id, weekdays: [1, 3, 7], startTime: '02:30', from: '2027-03-08', to: '2027-03-15', capacity: 8, resourceId: coach.id })
        .expect(201);
      expect(r.body.created).toBe(2); // Mon 8th, Mon 15th
      expect(r.body.skipped).toEqual([
        { date: '2027-03-10', reason: 'CLOSED' },
        { date: '2027-03-14', reason: 'DST_GAP' },
      ]);
      expect(r.body.items.map((s: { startAt: string }) => s.startAt)).toEqual([at('2027-03-08', '02:30'), at('2027-03-15', '02:30')]);
      // After the change the local time is still 02:30 (UTC offset moved by an hour).
      expect(Date.parse(r.body.items[1].startAt) - Date.parse(r.body.items[0].startAt)).toBe(7 * 24 * 3_600_000 - 3_600_000);
      expect(new Set(r.body.items.map((s: { seriesId: string }) => s.seriesId)).size).toBe(1);

      const conflict = await a
        .post('/v1/admin/sessions/bulk', { serviceId: yoga.id, weekdays: [1], startTime: '03:00', from: '2027-03-01', to: '2027-03-15', capacity: 8, resourceId: coach.id })
        .expect(409);
      expect(conflict.body.error.details.conflicts).toEqual(['2027-03-08', '2027-03-15']);
      expect(await sys.session.count()).toBe(2); // nothing created by the failed rule
      const list = await a.get(`/v1/admin/sessions?from=2027-03-01&to=2027-03-31&serviceId=${yoga.id}`).expect(200);
      expect(list.body.items).toHaveLength(2);
    });

    it('cancel cascades: bookings cancelled + refunded, events emitted, instructor freed, waitlist closed', async () => {
      const { coach, yoga } = await classSetup();
      const a = api();
      const s = await a.post('/v1/admin/sessions', { serviceId: yoga.id, startAt: at(date, '18:00'), capacity: 5, resourceId: coach.id }).expect(201);
      const h = await http().post('/v1/public/booking-holds').send({ tenant: t.slug, service_id: yoga.id, session_id: s.body.id, quantity: 2 }).expect(201);
      const b = await http().post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(202);
      const sessionId = String(b.body.checkout_url).split('/').pop()!;
      await http().post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(200);
      const held = await http().post('/v1/public/booking-holds').send({ tenant: t.slug, service_id: yoga.id, session_id: s.body.id }).expect(201);
      await http()
        .post('/v1/public/waitlist')
        .send({ tenant: t.slug, session_id: s.body.id, date, party_size: 1, guest: { name: 'W', email: 'w@example.com' } })
        .expect(201);

      await api(host).post(`/v1/admin/sessions/${s.body.id}/cancel`, { reason: 'Instructor ill' }).expect(403);
      await a.post(`/v1/admin/sessions/${s.body.id}/cancel`, {}).expect(400);
      const c = await a.post(`/v1/admin/sessions/${s.body.id}/cancel`, { reason: 'Instructor ill' }).expect(200);
      expect(c.body).toMatchObject({ status: 'CANCELLED', cancelledBookings: 2, booked: 0 });

      const rows = await sys.reservation.findMany({ where: { sessionId: s.body.id } });
      expect(rows.every((r) => r.status === 'CANCELLED' && r.cancelReason === 'Instructor ill')).toBe(true);
      expect(await sys.payment.findFirstOrThrow({ where: { sessionId } })).toMatchObject({ status: 'REFUNDED', refundedMinor: 4000 });
      expect(await sys.resourceAllocation.count({ where: { active: true } })).toBe(0);
      expect((await sys.waitlistEntry.findFirstOrThrow()).status).toBe('CANCELLED');
      const events = await sys.outboxEvent.findMany({ where: { type: { in: ['reservation.cancelled.v1', 'session.cancelled.v1'] } } });
      expect(events.filter((e) => e.type === 'session.cancelled.v1')).toHaveLength(1);
      const cancels = events.filter((e) => e.type === 'reservation.cancelled.v1');
      expect(cancels).toHaveLength(2);
      expect(cancels.every((e) => (e.payload as { sessionCancelled?: boolean }).sessionCancelled === true)).toBe(true);
      // Booking a cancelled session is refused; cancelling again is a no-op.
      await http().post('/v1/public/booking-holds').send({ tenant: t.slug, service_id: yoga.id, session_id: s.body.id }).expect(409);
      expect((await a.post(`/v1/admin/sessions/${s.body.id}/cancel`, { reason: 'again' }).expect(200)).body.cancelledBookings).toBe(0);
      expect(held.body.hold_token).toBeTruthy();
    });
  });

  describe('blackouts and rates', () => {
    it('blackout returns affected bookings (resource and business-wide) and hides availability', async () => {
      const alex = await addResource(t.restaurant.id, { name: 'Alex' });
      const bea = await addResource(t.restaurant.id, { name: 'Bea' });
      const cut = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Cut', durationMinutes: 30 }, [{ resourceId: alex.id }, { resourceId: bea.id }]);
      const a = api();
      const b1 = await a.post('/v1/admin/bookings', { serviceId: cut.id, start: at(date, '10:00'), resourceId: alex.id, guest: { name: 'G1' } }).expect(201);
      await a.post('/v1/admin/bookings', { serviceId: cut.id, start: at(date, '10:00'), resourceId: bea.id, guest: { name: 'G2' } }).expect(201);

      const before = await http().get(`/v1/public/services/${cut.id}/availability`).query({ tenant: t.slug, date, resource_id: alex.id }).expect(200);
      expect(before.body.slots.map((s: { local_time: string }) => s.local_time)).toContain('15:00');

      const bo = await a.post('/v1/admin/blackouts', { resourceId: alex.id, startAt: at(date, '09:00'), endAt: at(date, '17:00'), reason: 'Leave' }).expect(201);
      expect(bo.body).toMatchObject({ resourceId: alex.id, resourceName: 'Alex', reason: 'Leave' });
      expect(bo.body.affectedBookings).toHaveLength(1);
      expect(bo.body.affectedBookings[0]).toMatchObject({ id: b1.body.id, serviceName: 'Cut', guest: { name: 'G1' } });
      // Admin changes invalidate the cached public availability.
      const after = await http().get(`/v1/public/services/${cut.id}/availability`).query({ tenant: t.slug, date, resource_id: alex.id }).expect(200);
      expect(after.body.slots).toEqual([]);

      const wide = await a.post('/v1/admin/blackouts', { startAt: at(date, '09:30'), endAt: at(date, '10:15') }).expect(201);
      expect(wide.body.affectedBookings).toHaveLength(2);
      await a.post('/v1/admin/blackouts', { startAt: at(date, '10:00'), endAt: at(date, '09:00') }).expect(400);
      expect((await a.get(`/v1/admin/blackouts?from=${date}&to=${date}`).expect(200)).body.items).toHaveLength(2);
      await a.del(`/v1/admin/blackouts/${wide.body.id}`).expect(200);
      await a.del(`/v1/admin/blackouts/${wide.body.id}`).expect(404);
    });

    it('rates: set, read, remove with null; the stay quote follows', async () => {
      const room = await addResource(t.restaurant.id, { name: 'R1', type: 'ROOM' });
      const king = await addService(t.restaurant.id, 'NIGHTLY_STAY', { name: 'King', durationMinutes: 1440, priceMinor: 10000, priceUnit: 'PER_NIGHT' }, [{ resourceId: room.id }]);
      const a = api();
      const d1 = localDate(3);
      const d2 = localDate(4);
      const put = await a.put(`/v1/admin/services/${king.id}/rates`, { rates: [{ date: d1, priceMinor: 12000 }, { date: d2, priceMinor: 18000 }] }).expect(200);
      expect(put.body).toMatchObject({ basePriceMinor: 10000, rates: [{ date: d1, priceMinor: 12000 }, { date: d2, priceMinor: 18000 }] });
      const q = await http().get(`/v1/public/services/${king.id}/stay`).query({ tenant: t.slug, check_in: d1, check_out: localDate(5) }).expect(200);
      expect(q.body.quote.total_minor).toBe(30000);
      await a.put(`/v1/admin/services/${king.id}/rates`, { rates: [{ date: d2, priceMinor: null }] }).expect(200);
      expect((await a.get(`/v1/admin/services/${king.id}/rates`).expect(200)).body.rates).toEqual([{ date: d1, priceMinor: 12000 }]);
      await a.put(`/v1/admin/services/${king.id}/rates`, { rates: [{ date: d1, priceMinor: 1 }, { date: d1, priceMinor: 2 }] }).expect(400);
    });
  });

  describe('staff bookings', () => {
    it('POST with serviceId skips notice/window/hours but never conflicts; list/detail carry universal fields; PATCH moves', async () => {
      const alex = await addResource(t.restaurant.id, { name: 'Alex' });
      const cut = await addService(
        t.restaurant.id,
        'TIME_SLOT',
        { name: 'Cut', durationMinutes: 30, minNoticeMinutes: 3 * 24 * 60, intakeFields: [{ key: 'hair', label: 'Hair', type: 'text', required: true }] },
        [{ resourceId: alex.id }],
      );
      const a = api(host);
      // 19:30 is after closing and inside the 3-day notice: staff may still book it.
      const r = await a
        .post('/v1/admin/bookings', { serviceId: cut.id, start: at(localDate(1), '19:30'), guest: { name: 'Walk', phone: '+13125550111' }, customFields: { hair: 'long' } })
        .expect(201);
      expect(r.body).toMatchObject({
        status: 'CONFIRMED',
        model: 'TIME_SLOT',
        serviceId: cut.id,
        serviceName: 'Cut',
        quantity: 1,
        resources: [{ id: alex.id, name: 'Alex', type: 'STAFF' }],
        customFields: { hair: 'long' },
        quote: { total_minor: 0 },
        tableId: null,
      });
      await a.post('/v1/admin/bookings', { serviceId: cut.id, start: at(localDate(1), '19:45'), guest: { name: 'Clash' } }).expect(409);
      await a.post('/v1/admin/bookings', { serviceId: cut.id, start: at(localDate(1), '20:00'), guest: { name: 'Bad' }, customFields: { nope: 1 } }).expect(400);

      const list = await a.get(`/v1/admin/bookings?date=${localDate(1)}&serviceId=${cut.id}`).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0].resources[0].name).toBe('Alex');
      expect((await a.get(`/v1/admin/bookings/${r.body.id}`).expect(200)).body.id).toBe(r.body.id);

      const moved = await a.patch(`/v1/admin/bookings/${r.body.id}`, { start: at(localDate(2), '08:00'), note: 'early' }).expect(200);
      expect(moved.body).toMatchObject({ start: at(localDate(2), '08:00'), note: 'early', resources: [{ name: 'Alex' }] });
      expect(await sys.resourceAllocation.count({ where: { active: true } })).toBe(1);
      const noteOnly = await a.patch(`/v1/admin/bookings/${r.body.id}`, { note: 'x' }).expect(200);
      expect(noteOnly.body.note).toBe('x');

      // Status: SEATED is for tables, CHECKED_IN for everything else.
      await a.post(`/v1/admin/bookings/${r.body.id}/status`, { status: 'SEATED' }).expect(422);
      const ci = await a.post(`/v1/admin/bookings/${r.body.id}/status`, { status: 'CHECKED_IN' }).expect(200);
      expect(ci.body.checkedInAt).toEqual(expect.any(String));
      expect((await a.post(`/v1/admin/bookings/${r.body.id}/status`, { status: 'COMPLETED' }).expect(200)).body.status).toBe('COMPLETED');

      const other = await createTenant();
      const foreign = await addService(other.restaurant.id, 'TIME_SLOT', { name: 'F' });
      await a.get(`/v1/admin/bookings/${foreign.id}`).expect(404);
    });

    it('a NO_SHOW is allowed after the grace period; PATCH of a stay re-quotes the nights', async () => {
      const room = await addResource(t.restaurant.id, { name: 'R1', type: 'ROOM' });
      const king = await addService(t.restaurant.id, 'NIGHTLY_STAY', { name: 'King', durationMinutes: 1440, priceMinor: 10000, priceUnit: 'PER_NIGHT' }, [{ resourceId: room.id }]);
      const a = api();
      const b = await a.post('/v1/admin/bookings', { serviceId: king.id, checkIn: localDate(3), checkOut: localDate(5), guest: { name: 'S' } }).expect(201);
      expect(b.body).toMatchObject({ checkIn: localDate(3), checkOut: localDate(5), quote: { total_minor: 20000 } });
      const longer = await a.patch(`/v1/admin/bookings/${b.body.id}`, { checkOut: localDate(6) }).expect(200);
      expect(longer.body).toMatchObject({ checkOut: localDate(6), quote: { total_minor: 30000 }, priceMinor: 30000 });
      await a.post(`/v1/admin/bookings/${b.body.id}/status`, { status: 'NO_SHOW' }).expect(422);
    });
  });
});
