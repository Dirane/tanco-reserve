import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';
import { addResource, addService, addSession, asTenant, at, confirmBody, createTenant, localDate, sys } from './universal-helpers';

describe('universal public API', () => {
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
  const times = (slots: { local_time: string }[]) => slots.map((s) => s.local_time);

  /** Salon: Haircut 30 min + 15 min clean-up, two stylists. */
  async function salon() {
    const t = await createTenant({ industry: 'salon' });
    const alex = await addResource(t.restaurant.id, { name: 'Alex' });
    const bea = await addResource(t.restaurant.id, { name: 'Bea' });
    const haircut = await addService(
      t.restaurant.id,
      'TIME_SLOT',
      { name: 'Haircut', durationMinutes: 30, bufferAfterMinutes: 15, priceMinor: 4500, cancelCutoffMinutes: 120 },
      [{ resourceId: alex.id }, { resourceId: bea.id }],
    );
    return { ...t, alex, bea, haircut };
  }

  const svcHold = (body: Record<string, unknown>, headers: Record<string, string> = {}) => http.post('/v1/public/booking-holds').set(headers).send(body);

  describe('catalog', () => {
    it('lists services with price, rules and selectable staff; restaurants stay TABLE_PARTY', async () => {
      const s = await salon();
      await addService(s.restaurant.id, 'TIME_SLOT', { name: 'Hidden', onlineBookable: false });
      // Not bookable, so not listed: no staff linked / a class with no future sessions.
      await addService(s.restaurant.id, 'TIME_SLOT', { name: 'No staff yet' });
      await addService(s.restaurant.id, 'CAPACITY_SESSION', { name: 'No classes scheduled', maxQuantity: 5 });
      const r = await http.get(`/v1/public/tenants/${s.slug}/catalog`).expect(200);
      expect(r.body.restaurant.industry).toBe('salon');
      expect(r.body.booking_model).toBe('SERVICES');
      expect(r.body.embed_origins).toEqual(['https://partner.example.com']);
      expect(r.body.services).toHaveLength(1);
      expect(r.body.services[0]).toMatchObject({
        id: s.haircut.id,
        name: 'Haircut',
        model: 'TIME_SLOT',
        duration_minutes: 30,
        price: { amount_minor: 4500, currency: 'USD', unit: 'FLAT' },
        payment_mode: 'PAY_ON_ARRIVAL',
        requires_approval: false,
        intake_fields: [],
        staff: [
          { id: s.alex.id, name: 'Alex' },
          { id: s.bea.id, name: 'Bea' },
        ],
      });
      expect(JSON.stringify(r.body)).not.toContain(s.restaurant.id);

      await createRestaurant({ slug: 'resto-cat' });
      const resto = await http.get('/v1/public/tenants/resto-cat/catalog').expect(200);
      expect(resto.body).toMatchObject({ booking_model: 'TABLE_PARTY', services: [] });
      expect(resto.body.rules.max_party).toBe(6);
    });
  });

  describe('TIME_SLOT appointment', () => {
    it('availability -> hold -> confirm -> reschedule (keeps stylist) -> ics -> cancel', async () => {
      const s = await salon();
      const av = await http.get(`/v1/public/services/${s.haircut.id}/availability`).query({ tenant: s.slug, date }).expect(200);
      expect(av.body).toMatchObject({ service_id: s.haircut.id, date, time_zone: 'America/Chicago', duration_minutes: 30, reason: null });
      expect(av.body.slots).toHaveLength(31); // 09:00 .. 16:30 every 15 min
      expect(av.body.slots[0]).toMatchObject({ local_time: '09:00', remaining: 2, quote: { total_minor: 4500, due_now_minor: 0 } });
      expect(av.body.slots[0].availability_token).toEqual(expect.any(String));
      expect(JSON.stringify(av.body)).not.toContain(s.alex.id);

      const h = await svcHold({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '10:00'), resource_id: s.alex.id }).expect(201);
      expect(h.body).toMatchObject({
        start: at(date, '10:00'),
        end: at(date, '10:30'),
        quantity: 1,
        service: { id: s.haircut.id, name: 'Haircut', model: 'TIME_SLOT' },
        quote: { total_minor: 4500, due_now_minor: 0, payment_mode: 'PAY_ON_ARRIVAL' },
        deposit_required: false,
        deposit: null,
      });
      // The allocation covers the clean-up buffer.
      const [alloc] = await sys.$queryRaw<{ s: Date; e: Date }[]>`SELECT lower(period) AS s, upper(period) AS e FROM "ResourceAllocation" WHERE active`;
      expect(alloc!.e.toISOString()).toBe(at(date, '10:45'));

      const summary = await http.get(`/v1/public/booking-holds/${h.body.hold_token}`).expect(200);
      expect(summary.body).toMatchObject({ status: 'HELD', service: { name: 'Haircut' }, waitlist_offer: false, restaurant: { slug: s.slug } });

      // Alex is busy 10:00-10:45 (buffer included); Bea is still free at 10:00.
      const alexAv = await http.get(`/v1/public/services/${s.haircut.id}/availability`).query({ tenant: s.slug, date, resource_id: s.alex.id }).expect(200);
      expect(times(alexAv.body.slots)).toContain('09:15');
      expect(times(alexAv.body.slots)).not.toContain('09:30');
      expect(times(alexAv.body.slots)).not.toContain('10:30');
      expect(times(alexAv.body.slots)).toContain('10:45');
      const anyAv = await http.get(`/v1/public/services/${s.haircut.id}/availability`).query({ tenant: s.slug, date }).expect(200);
      expect(anyAv.body.slots.find((x: { local_time: string }) => x.local_time === '10:00').remaining).toBe(1);

      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      expect(b.body.status).toBe('CONFIRMED');
      expect(b.body.checkout_url).toBeUndefined();
      expect(b.body.booking).toMatchObject({
        model: 'TIME_SLOT',
        service: { id: s.haircut.id, name: 'Haircut', model: 'TIME_SLOT' },
        quantity: 1,
        resources: [{ name: 'Alex', type: 'STAFF' }],
        quote: { total_minor: 4500 },
        can_cancel: true,
        can_reschedule: true,
      });
      expect(b.body.booking.cancel_cutoff_at).toBe(new Date(Date.parse(at(date, '10:00')) - 120 * 60_000).toISOString());
      const token = b.body.manage_token;

      const moved = await http.post(`/v1/public/bookings/${token}/reschedule`).send({ start: at(date, '14:00') }).expect(200);
      expect(moved.body).toMatchObject({ start: at(date, '14:00'), resources: [{ name: 'Alex', type: 'STAFF' }], status: 'CONFIRMED' });
      const active = await sys.$queryRaw<{ s: Date }[]>`SELECT lower(period) AS s FROM "ResourceAllocation" WHERE active`;
      expect(active.map((x) => x.s.toISOString())).toEqual([at(date, '14:00')]);

      const ics = await http.get(`/v1/public/bookings/${token}/ics`).expect(200);
      expect(ics.text).toContain(`SUMMARY:Haircut with Alex at Biz ${s.slug}`);
      expect(ics.headers['content-type']).toContain('text/calendar');

      const c = await http.post(`/v1/public/bookings/${token}/cancel`).send({ reason: 'sick' }).expect(200);
      expect(c.body.status).toBe('CANCELLED');
      expect(c.body.resources).toEqual([{ name: 'Alex', type: 'STAFF' }]);
      expect(await sys.resourceAllocation.count({ where: { active: true } })).toBe(0);
      await http.post(`/v1/public/bookings/${token}/cancel`).send({}).expect(200); // idempotent
    });

    it('provider + room: both are allocated together; misaligned or taken start -> 409 with alternatives', async () => {
      const t = await createTenant({ industry: 'medical' });
      const dr = await addResource(t.restaurant.id, { name: 'Dr Lee' });
      const room = await addResource(t.restaurant.id, { name: 'Room 1', type: 'ROOM' });
      const checkup = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Check-up', durationMinutes: 30 }, [
        { resourceId: dr.id },
        { resourceId: room.id, role: 'room' },
      ]);
      const h = await svcHold({ tenant: t.slug, service_id: checkup.id, start: at(date, '11:00') }).expect(201);
      const allocs = await sys.resourceAllocation.findMany({ where: { active: true } });
      expect(allocs.map((a) => a.resourceId).sort()).toEqual([dr.id, room.id].sort());
      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      expect(b.body.booking.resources).toEqual([
        { name: 'Room 1', type: 'ROOM' },
        { name: 'Dr Lee', type: 'STAFF' },
      ]);

      const taken = await svcHold({ tenant: t.slug, service_id: checkup.id, start: at(date, '11:00') }).expect(409);
      expect(taken.body.error.code).toBe('SLOT_UNAVAILABLE');
      expect(taken.body.error.details.alternatives).toHaveLength(3);
      expect(taken.body.error.details.alternatives.map((a: { local_time: string }) => a.local_time)).not.toContain('11:00');
      const misaligned = await svcHold({ tenant: t.slug, service_id: checkup.id, start: at(date, '11:07') }).expect(409);
      expect(misaligned.body.error.details.alternatives.length).toBeGreaterThan(0);
    });

    it('edge cases: no resources, closure, blackout, notice, booking window, inactive service/resource, resource hours', async () => {
      const s = await salon();
      const rid = s.restaurant.id;
      // Direct DB edits bypass the 30 s availability cache, so every call varies the cache key
      // (duration_minutes is ignored by TIME_SLOT services but is part of the key).
      let bust = 30;
      const q = (extra: Record<string, unknown> = {}, id = s.haircut.id) =>
        http.get(`/v1/public/services/${id}/availability`).query({ tenant: s.slug, date, duration_minutes: bust++, ...extra });

      const bare = await addService(rid, 'TIME_SLOT', { name: 'Bare' });
      expect((await q({}, bare.id).expect(200)).body).toMatchObject({ reason: 'NO_RESOURCES', slots: [] });
      const nr = await svcHold({ tenant: s.slug, service_id: bare.id, start: at(date, '10:00') }).expect(409);
      expect(nr.body.error.details.reason).toBe('NO_RESOURCES');

      // Business-wide blackout over the morning.
      await asTenant(rid, (tx) => tx.blackout.create({ data: { restaurantId: rid, startAt: new Date(at(date, '09:00')), endAt: new Date(at(date, '12:00')) } }));
      expect(times((await q().expect(200)).body.slots)[0]).toBe('12:00');
      // Alex works only 13:00-15:00 that weekday; Bea gets a blackout all day.
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
      await asTenant(rid, (tx) => tx.resourceHours.create({ data: { restaurantId: rid, resourceId: s.alex.id, weekday, startTime: '13:00', endTime: '15:00' } }));
      await asTenant(rid, (tx) => tx.blackout.create({ data: { restaurantId: rid, resourceId: s.bea.id, startAt: new Date(at(date, '00:00')), endAt: new Date(at(date, '23:59')) } }));
      const only = (await q().expect(200)).body.slots;
      expect(times(only)[0]).toBe('13:00');
      expect(times(only).at(-1)).toBe('14:30');

      await asTenant(rid, (tx) => tx.closure.create({ data: { restaurantId: rid, date } }));
      expect((await q().expect(200)).body).toMatchObject({ reason: 'CLOSED', slots: [] });

      const far = localDate(200);
      expect((await q({ date: far }).expect(200)).body.reason).toBe('OUTSIDE_BOOKING_WINDOW');
      // Notice: a 3-day notice hides everything earlier.
      const notice = await addService(rid, 'TIME_SLOT', { name: 'Notice', minNoticeMinutes: 5 * 24 * 60 }, [{ resourceId: s.alex.id }]);
      expect((await q({}, notice.id).expect(200)).body.slots).toEqual([]);

      // Inactive resource drops out; inactive service is 404.
      await asTenant(rid, (tx) => tx.resource.update({ where: { id: s.alex.id }, data: { active: false } }));
      expect((await q({ date: localDate(4) }).expect(200)).body.slots[0].remaining).toBe(1);
      await asTenant(rid, (tx) => tx.service.update({ where: { id: s.haircut.id }, data: { active: false } }));
      expect((await q().expect(404)).body.error.code).toBe('NOT_FOUND');
      await svcHold({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '13:00') }).expect(404);
    });

    it('DST spring-forward day: no slot inside the missing hour, real durations kept', async () => {
      const t = await createTenant({ open: '00:00', close: '06:00' });
      const stylist = await addResource(t.restaurant.id, { name: 'Night' });
      const svc = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Late', durationMinutes: 60, slotIntervalMinutes: 60, maxDaysAhead: 730 }, [{ resourceId: stylist.id }]);
      const r = await http.get(`/v1/public/services/${svc.id}/availability`).query({ tenant: t.slug, date: '2027-03-14' }).expect(200);
      const locals = times(r.body.slots);
      expect(locals).not.toContain('02:00');
      expect(locals).toEqual(expect.arrayContaining(['00:00', '01:00', '03:00', '04:00']));
      for (const s of r.body.slots) expect(Date.parse(s.end) - Date.parse(s.start)).toBe(60 * 60_000);
    });

    it('idempotent replay of a service hold returns the same hold, one reservation', async () => {
      const s = await salon();
      const body = { tenant: s.slug, service_id: s.haircut.id, start: at(date, '09:00') };
      const a = await svcHold(body, { 'Idempotency-Key': 'svc-hold-1' }).expect(201);
      const b = await svcHold(body, { 'Idempotency-Key': 'svc-hold-1' }).expect(201);
      expect(b.body).toEqual(a.body);
      expect(await sys.reservation.count()).toBe(1);
      const c = await svcHold({ ...body, start: at(date, '09:15') }, { 'Idempotency-Key': 'svc-hold-1' }).expect(422);
      expect(c.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    });
  });

  describe('CAPACITY_SESSION class', () => {
    it('sessions -> hold seats -> full -> confirm -> move to another session -> cancel; policy and cancelled session', async () => {
      const t = await createTenant({ industry: 'fitness' });
      const rid = t.restaurant.id;
      const coach = await addResource(rid, { name: 'Coach Kim' });
      const yoga = await addService(rid, 'CAPACITY_SESSION', { name: 'Yoga Flow', durationMinutes: 60, maxQuantity: 3, priceMinor: 2000, priceUnit: 'PER_PERSON' });
      const s1 = await addSession(rid, yoga.id, at(date, '18:00'), { capacity: 3, resourceId: coach.id });
      const s2 = await addSession(rid, yoga.id, at(localDate(4), '18:00'), { capacity: 3 });
      const gone = await addSession(rid, yoga.id, at(localDate(5), '18:00'), { capacity: 3 });
      await asTenant(rid, (tx) => tx.session.update({ where: { id: gone.id }, data: { status: 'CANCELLED' } }));

      const list = await http.get(`/v1/public/services/${yoga.id}/sessions`).query({ tenant: t.slug, from: date, to: localDate(6) }).expect(200);
      expect(list.body.sessions).toHaveLength(3);
      expect(list.body.sessions[0]).toMatchObject({ id: s1.id, capacity: 3, remaining: 3, bookable: true, instructor: 'Coach Kim', status: 'SCHEDULED' });
      expect(list.body.sessions[2]).toMatchObject({ id: gone.id, bookable: false, status: 'CANCELLED' });

      const h = await svcHold({ tenant: t.slug, service_id: yoga.id, session_id: s1.id, quantity: 2 }).expect(201);
      expect(h.body).toMatchObject({ quantity: 2, session_id: s1.id, quote: { total_minor: 4000 }, start: s1.startAt.toISOString() });
      const full = await svcHold({ tenant: t.slug, service_id: yoga.id, session_id: s1.id, quantity: 2 }).expect(409);
      expect(full.body.error.details).toMatchObject({ reason: 'FULLY_BOOKED' });
      expect(full.body.error.details.alternatives[0]).toMatchObject({ session_id: s2.id });
      const tooMany = await svcHold({ tenant: t.slug, service_id: yoga.id, session_id: s2.id, quantity: 4 }).expect(422);
      expect(tooMany.body.error.details.reason).toBe('QUANTITY_TOO_LARGE');
      const cancelled = await svcHold({ tenant: t.slug, service_id: yoga.id, session_id: gone.id }).expect(409);
      expect(cancelled.body.error.details.reason).toBe('CLOSED');
      await svcHold({ tenant: t.slug, service_id: yoga.id }).expect(400); // no session_id

      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      expect(b.body.booking).toMatchObject({ status: 'CONFIRMED', model: 'CAPACITY_SESSION', quantity: 2, resources: [{ name: 'Coach Kim', type: 'STAFF' }] });
      const after = await http.get(`/v1/public/services/${yoga.id}/sessions`).query({ tenant: t.slug, from: date, to: date }).expect(200);
      expect(after.body.sessions[0].remaining).toBe(1);

      const moved = await http.post(`/v1/public/bookings/${b.body.manage_token}/reschedule`).send({ session_id: s2.id }).expect(200);
      expect(moved.body.start).toBe(s2.startAt.toISOString());
      expect((await sys.reservation.findFirstOrThrow({ where: { status: 'CONFIRMED' } })).sessionId).toBe(s2.id);

      const ics = await http.get(`/v1/public/bookings/${b.body.manage_token}/ics`).expect(200);
      expect(ics.text).toContain(`SUMMARY:Yoga Flow (2 seats) at Biz ${t.slug}`);
      await http.post(`/v1/public/bookings/${b.body.manage_token}/cancel`).send({}).expect(200);
      const freed = await http.get(`/v1/public/services/${yoga.id}/sessions`).query({ tenant: t.slug, from: localDate(4), to: localDate(4) }).expect(200);
      expect(freed.body.sessions[0].remaining).toBe(3);
    });
  });

  describe('RESOURCE_WINDOW rental', () => {
    it('quantity x duration quote, distinct units allocated, invalid duration 422, not enough units 409', async () => {
      const t = await createTenant({ industry: 'rental', open: '08:00', close: '20:00' });
      const rid = t.restaurant.id;
      const bikes = await Promise.all(['Bike 1', 'Bike 2', 'Bike 3'].map((name) => addResource(rid, { name, type: 'VEHICLE' })));
      const rent = await addService(
        rid,
        'RESOURCE_WINDOW',
        { name: 'City bike', durationMinutes: 60, maxDurationMinutes: 240, slotIntervalMinutes: 60, priceMinor: 1500, priceUnit: 'PER_UNIT_TIME', maxQuantity: 5 },
        bikes.map((b) => ({ resourceId: b.id })),
      );
      const av = await http.get(`/v1/public/services/${rent.id}/availability`).query({ tenant: t.slug, date, quantity: 2, duration_minutes: 120 }).expect(200);
      expect(av.body.duration_minutes).toBe(120);
      expect(av.body.slots[0]).toMatchObject({ local_time: '08:00', quote: { subtotal_minor: 6000 } });
      expect(times(av.body.slots)).not.toContain('19:00'); // would return after closing

      const h = await svcHold({ tenant: t.slug, service_id: rent.id, start: at(date, '10:00'), quantity: 2, duration_minutes: 120 }).expect(201);
      expect(h.body).toMatchObject({ quantity: 2, duration_minutes: 120, end: at(date, '12:00'), quote: { total_minor: 6000 } });
      expect(new Set((await sys.resourceAllocation.findMany({ where: { active: true } })).map((a) => a.resourceId)).size).toBe(2);

      const bad = await svcHold({ tenant: t.slug, service_id: rent.id, start: at(date, '10:00'), duration_minutes: 90 }).expect(422);
      expect(bad.body.error.details.reason).toBe('INVALID_DURATION');
      const none = await svcHold({ tenant: t.slug, service_id: rent.id, start: at(date, '11:00'), quantity: 2, duration_minutes: 60 }).expect(409);
      expect(none.body.error.code).toBe('SLOT_UNAVAILABLE');
      await svcHold({ tenant: t.slug, service_id: rent.id, start: at(date, '11:00'), quantity: 1, duration_minutes: 60 }).expect(201);
      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      expect(b.body.booking.resources.map((r: { type: string }) => r.type)).toEqual(['VEHICLE', 'VEHICLE']);
    });
  });

  describe('NIGHTLY_STAY hotel', () => {
    async function hotel(extra: Record<string, unknown> = {}) {
      const t = await createTenant({ industry: 'hotel' });
      const rid = t.restaurant.id;
      const rooms = await Promise.all(['101', '102'].map((name) => addResource(rid, { name: `Room ${name}`, type: 'ROOM', capacity: 2 })));
      const king = await addService(
        rid,
        'NIGHTLY_STAY',
        { name: 'Deluxe King', durationMinutes: 1440, priceMinor: 10000, priceUnit: 'PER_NIGHT', maxQuantity: 2, minNights: 2, maxNights: 7, cancelCutoffMinutes: 60, ...extra },
        rooms.map((r) => ({ resourceId: r.id })),
      );
      await asTenant(rid, (tx) => tx.rateOverride.create({ data: { restaurantId: rid, serviceId: king.id, date: localDate(4), priceMinor: 15000 } }));
      return { ...t, rooms, king };
    }

    it('stay check, calendar, min/max nights, rooms run out, full prepay -> paid -> CONFIRMED, cancel refunds', async () => {
      const h = await hotel({ paymentMode: 'FULL_PREPAY' });
      const ci = localDate(3);
      const co = localDate(5);
      const stay = await http.get(`/v1/public/services/${h.king.id}/stay`).query({ tenant: h.slug, check_in: ci, check_out: co }).expect(200);
      expect(stay.body).toMatchObject({ available: true, rooms_left: 2, nights: 2, reason: null, quote: { total_minor: 25000, due_now_minor: 25000 } });
      const one = await http.get(`/v1/public/services/${h.king.id}/stay`).query({ tenant: h.slug, check_in: ci, check_out: localDate(4) }).expect(200);
      expect(one.body).toMatchObject({ available: false, reason: 'MIN_NIGHTS' });
      const cal = await http.get(`/v1/public/services/${h.king.id}/stay-calendar`).query({ tenant: h.slug, from: ci, days: 3 }).expect(200);
      expect(cal.body.days).toEqual([
        { date: ci, rooms_left: 2, price_minor: 10000, arrival_allowed: true },
        { date: localDate(4), rooms_left: 2, price_minor: 15000, arrival_allowed: true },
        { date: localDate(5), rooms_left: 2, price_minor: 10000, arrival_allowed: true },
      ]);

      const short = await svcHold({ tenant: h.slug, service_id: h.king.id, check_in: ci, check_out: localDate(4) }).expect(422);
      expect(short.body.error.details.reason).toBe('MIN_NIGHTS');
      const long = await svcHold({ tenant: h.slug, service_id: h.king.id, check_in: ci, check_out: localDate(13) }).expect(422);
      expect(long.body.error.details.reason).toBe('MAX_NIGHTS');

      const hold = await svcHold({ tenant: h.slug, service_id: h.king.id, check_in: ci, check_out: co }).expect(201);
      expect(hold.body).toMatchObject({ check_in: ci, check_out: co, start: at(ci, '15:00'), end: at(co, '11:00'), deposit_required: true, deposit: { amount_minor: 25000 } });
      await svcHold({ tenant: h.slug, service_id: h.king.id, check_in: localDate(4), check_out: localDate(6) }).expect(201);
      const full = await svcHold({ tenant: h.slug, service_id: h.king.id, check_in: localDate(4), check_out: localDate(6) }).expect(409);
      expect(full.body.error.details.reason).toBe('FULLY_BOOKED');
      // Check-out morning and check-in afternoon do not overlap: arriving on the check-out day works.
      await svcHold({ tenant: h.slug, service_id: h.king.id, check_in: co, check_out: localDate(7) }).expect(201);

      const b = await http.post('/v1/public/bookings').send(confirmBody(hold.body.hold_token)).expect(201);
      expect(b.body.status).toBe('PENDING_PAYMENT');
      const sessionId = String(b.body.checkout_url).split('/').pop()!;
      const sim = await http.get(`/v1/dev/sim/checkout/${sessionId}`).expect(200);
      expect(sim.body).toMatchObject({ amount_minor: 25000, description: `Deluxe King at Biz ${h.slug}` });
      await http.post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(200);
      const paid = await http.get(`/v1/public/bookings/${b.body.manage_token}`).expect(200);
      expect(paid.body).toMatchObject({ status: 'CONFIRMED', model: 'NIGHTLY_STAY', check_in: ci, check_out: co, deposit: { status: 'SUCCEEDED' } });
      expect(paid.body.resources).toHaveLength(1);

      // A longer stay costs more than was paid: customer must contact the business.
      const more = await http.post(`/v1/public/bookings/${b.body.manage_token}/reschedule`).send({ check_in: localDate(10), check_out: localDate(13) }).expect(422);
      expect(more.body.error.message).toMatch(/additional payment/);
      const ics = await http.get(`/v1/public/bookings/${b.body.manage_token}/ics`).expect(200);
      expect(ics.text).toContain(`SUMMARY:Stay at Biz ${h.slug} (Deluxe King)`);

      const c = await http.post(`/v1/public/bookings/${b.body.manage_token}/cancel`).send({}).expect(200);
      expect(c.body.status).toBe('CANCELLED');
      const pay = await sys.payment.findFirstOrThrow({ where: { sessionId } });
      expect(pay).toMatchObject({ status: 'REFUNDED', refundedMinor: 25000 });
    });
  });

  describe('intake fields, payment and approval combinations', () => {
    it('required / unknown / typed custom fields are validated; answers are stored and returned', async () => {
      const s = await salon();
      await asTenant(s.restaurant.id, (tx) =>
        tx.service.update({
          where: { id: s.haircut.id },
          data: {
            intakeFields: [
              { key: 'hair_length', label: 'Hair length', type: 'select', required: true, options: ['short', 'long'] },
              { key: 'notes', label: 'Notes', type: 'textarea', required: false },
            ],
          },
        }),
      );
      const h = await svcHold({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '09:00') }).expect(201);
      const missing = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(400);
      expect(missing.body.error).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(missing.body.error.details.issues).toEqual([{ path: 'custom_fields.hair_length', message: 'Hair length is required' }]);
      const wrong = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token, { custom_fields: { hair_length: 'medium', extra: 'x' } })).expect(400);
      expect(wrong.body.error.details.issues.map((i: { path: string }) => i.path)).toEqual(['custom_fields.hair_length', 'custom_fields.extra']);
      const ok = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token, { custom_fields: { hair_length: 'long', notes: '  curly  ' } })).expect(201);
      expect(ok.body.booking.custom_fields).toEqual({ hair_length: 'long', notes: 'curly' });
    });

    it('deposit + approval: PENDING_PAYMENT -> paid -> PENDING_APPROVAL; free + approval -> PENDING_APPROVAL', async () => {
      const s = await salon();
      await asTenant(s.restaurant.id, (tx) =>
        tx.service.update({ where: { id: s.haircut.id }, data: { requiresApproval: true, paymentMode: 'DEPOSIT', depositPercent: 20 } }),
      );
      const h = await svcHold({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '09:00') }).expect(201);
      expect(h.body).toMatchObject({ deposit_required: true, deposit: { amount_minor: 900, currency: 'USD' }, quote: { due_now_minor: 900, balance_minor: 3600 } });
      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      expect(b.body.status).toBe('PENDING_PAYMENT');
      const sessionId = String(b.body.checkout_url).split('/').pop()!;
      await http.post(`/v1/dev/sim/checkout/${sessionId}/pay`).expect(200);
      const r = await sys.reservation.findUniqueOrThrow({ where: { manageToken: b.body.manage_token } });
      expect(r.status).toBe('PENDING_APPROVAL');
      expect(r.approvalExpiresAt!.getTime() - Date.now()).toBeGreaterThan(47 * 3_600_000);
      const types = (await sys.outboxEvent.findMany({ orderBy: { createdAt: 'asc' } })).map((e) => e.type);
      expect(types).toEqual(expect.arrayContaining(['reservation.pending_payment.v1', 'reservation.pending_approval.v1', 'payment.succeeded.v1']));
      expect(types).not.toContain('reservation.confirmed.v1');

      await asTenant(s.restaurant.id, (tx) => tx.service.update({ where: { id: s.haircut.id }, data: { paymentMode: 'FREE' } }));
      const h2 = await svcHold({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '11:00') }).expect(201);
      const b2 = await http.post('/v1/public/bookings').send(confirmBody(h2.body.hold_token)).expect(201);
      expect(b2.body.status).toBe('PENDING_APPROVAL');
      expect(b2.body.booking).toMatchObject({ can_cancel: true, deposit: null });
      // Restaurant holds reject custom fields they cannot have.
    });
  });

  describe('embed origin policy', () => {
    it('foreign Origin -> 403 on every public resolver (restaurant and service); allowed, first-party and no Origin pass', async () => {
      const s = await salon();
      await createRestaurant({ slug: 'orig-resto' });
      const foreign = { Origin: 'https://evil.example.com' };
      const allowed = { Origin: 'https://partner.example.com' };

      const deny = async (req: request.Test) => {
        const r = await req.set(foreign);
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      };
      await deny(http.get(`/v1/public/tenants/${s.slug}/catalog`));
      await deny(http.get('/v1/public/tenants/orig-resto/catalog'));
      await deny(http.get('/v1/public/availability').query({ tenant: 'orig-resto', date, party_size: 2 }));
      await deny(http.get(`/v1/public/services/${s.haircut.id}/availability`).query({ tenant: s.slug, date }));
      await deny(http.post('/v1/public/booking-holds').send({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '09:00') }));
      await deny(http.post('/v1/public/booking-holds').send({ tenant: 'orig-resto', start: at(date, '19:00'), party_size: 2 }));
      await deny(http.post('/v1/public/waitlist').send({ tenant: s.slug, service_id: s.haircut.id, date, party_size: 1, guest: { name: 'A', email: 'a@example.com' } }));
      await deny(http.get('/v1/public/tenants/orig-resto/catalog').set('Origin', 'null'));

      await http.get(`/v1/public/tenants/${s.slug}/catalog`).set(allowed).expect(200);
      await http.get(`/v1/public/tenants/${s.slug}/catalog`).set('Origin', 'http://localhost:3000').expect(200);
      const h = await svcHold({ tenant: s.slug, service_id: s.haircut.id, start: at(date, '09:00') }, allowed).expect(201);
      await deny(http.get(`/v1/public/booking-holds/${h.body.hold_token}`));
      await deny(http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)));
      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201); // no Origin
      await deny(http.get(`/v1/public/bookings/${b.body.manage_token}`));
      await deny(http.get(`/v1/public/bookings/${b.body.manage_token}/ics`));
      await deny(http.post(`/v1/public/bookings/${b.body.manage_token}/cancel`).send({}));
      await http.get(`/v1/public/bookings/${b.body.manage_token}`).set(allowed).expect(200);
      // Public key of another tenant -> 404 (never reveals the tenant).
      await http.get(`/v1/public/tenants/${s.slug}/catalog`).set('X-Tanco-Public-Key', 'pk_test_orig-resto').expect(404);
    });
  });

  describe('restaurant flow untouched', () => {
    it('a table hold still works and rejects custom fields', async () => {
      await createRestaurant({ slug: 'resto-cf' });
      const h = await http.post('/v1/public/booking-holds').send({ tenant: 'resto-cf', start: at(date, '19:00'), party_size: 2 }).expect(201);
      expect(h.body.service).toBeUndefined();
      await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token, { custom_fields: { a: 'b' } })).expect(400);
      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      expect(b.body.booking).toMatchObject({ model: 'TABLE_PARTY', service: null, resources: [], quantity: 2 });
      const summary = await http.get(`/v1/public/booking-holds/${h.body.hold_token}`);
      expect(summary.status).toBe(404); // the hold token is consumed by the confirmation
    });
  });
});
