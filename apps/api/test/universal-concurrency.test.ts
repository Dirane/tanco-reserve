import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { addResource, addService, addSession, allocationsByReservation, at, confirmBody, createTenant, localDate, sys } from './universal-helpers';

// Stress tests: generous timeout so a busy CI machine (all suites in parallel) can't fail them on time alone.
describe('universal booking under concurrency', { timeout: 30_000 }, () => {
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
  const hold = (body: object) => http.post('/v1/public/booking-holds').send(body);

  it('100 concurrent holds for the last session seat -> exactly one succeeds', async () => {
    const t = await createTenant({ industry: 'fitness' });
    const yoga = await addService(t.restaurant.id, 'CAPACITY_SESSION', { name: 'Yoga', maxQuantity: 5 });
    const s = await addSession(t.restaurant.id, yoga.id, at(date, '18:00'), { capacity: 3 });
    const first = await hold({ tenant: t.slug, service_id: yoga.id, session_id: s.id, quantity: 2 });
    expect(first.status).toBe(201);
    const results = await Promise.all(Array.from({ length: 100 }, () => hold({ tenant: t.slug, service_id: yoga.id, session_id: s.id })));
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(99);
    const seats = await sys.reservation.aggregate({ where: { sessionId: s.id, status: 'HELD' }, _sum: { partySize: true } });
    expect(seats._sum.partySize).toBe(3);
  });

  it('50 concurrent holds for the last hotel room over overlapping dates -> exactly one succeeds', async () => {
    const t = await createTenant({ industry: 'hotel' });
    const room = await addResource(t.restaurant.id, { name: 'Room 1', type: 'ROOM' });
    const king = await addService(t.restaurant.id, 'NIGHTLY_STAY', { name: 'King', durationMinutes: 1440, priceMinor: 10000, priceUnit: 'PER_NIGHT', maxNights: 10 }, [
      { resourceId: room.id },
    ]);
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => hold({ tenant: t.slug, service_id: king.id, check_in: localDate(3 + (i % 3)), check_out: localDate(7 + (i % 2)) })),
    );
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.every((c) => c === 201 || c === 409)).toBe(true);
    expect(await sys.resourceAllocation.count({ where: { active: true } })).toBe(1);
  });

  it('provider + room appointments: concurrent holds never leave a partial allocation', async () => {
    const t = await createTenant({ industry: 'medical' });
    const rid = t.restaurant.id;
    const docs = await Promise.all(['Dr A', 'Dr B', 'Dr C'].map((name) => addResource(rid, { name })));
    const rooms = await Promise.all(['Room 1', 'Room 2'].map((name) => addResource(rid, { name, type: 'ROOM' })));
    const visit = await addService(rid, 'TIME_SLOT', { name: 'Visit', durationMinutes: 30 }, [
      ...docs.map((d) => ({ resourceId: d.id })),
      ...rooms.map((r) => ({ resourceId: r.id, role: 'room' })),
    ]);
    const starts = ['10:00', '10:00', '10:00', '10:15', '10:30'];
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => hold({ tenant: t.slug, service_id: visit.id, start: at(date, starts[i % starts.length]!) })));
    const ok = results.filter((r) => r.status === 201);
    expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    // Two rooms: at most two overlapping visits at any time (10:00 and 10:15 overlap; 10:30 overlaps 10:15).
    expect(ok.length).toBeGreaterThanOrEqual(2);
    expect(ok.length).toBeLessThanOrEqual(4);
    const held = await sys.reservation.findMany({ where: { restaurantId: rid, status: 'HELD' } });
    expect(held).toHaveLength(ok.length);
    const byRes = await allocationsByReservation(rid);
    for (const r of held) expect(byRes.get(r.id)).toBe(2); // always one doctor AND one room
    expect([...byRes.keys()].sort()).toEqual(held.map((r) => r.id).sort());
  });

  it('reschedule race: when the new slot is taken first, the booking keeps its old slot', async () => {
    const t = await createTenant();
    const alex = await addResource(t.restaurant.id, { name: 'Alex' });
    const cut = await addService(t.restaurant.id, 'TIME_SLOT', { name: 'Cut', durationMinutes: 30 }, [{ resourceId: alex.id }]);
    for (let round = 0; round < 4; round++) {
      await sys.resourceAllocation.updateMany({ data: { active: false } });
      await sys.reservation.updateMany({ where: { status: { in: ['HELD', 'CONFIRMED'] } }, data: { status: 'CANCELLED' } });
      const h = await hold({ tenant: t.slug, service_id: cut.id, start: at(date, '10:00') }).expect(201);
      const b = await http.post('/v1/public/bookings').send(confirmBody(h.body.hold_token)).expect(201);
      const [move, rival] = await Promise.all([
        http.post(`/v1/public/bookings/${b.body.manage_token}/reschedule`).send({ start: at(date, '11:00') }),
        hold({ tenant: t.slug, service_id: cut.id, start: at(date, '11:00') }),
      ]);
      const mine = await sys.reservation.findUniqueOrThrow({ where: { manageToken: b.body.manage_token } });
      const allocs = await sys.$queryRaw<{ s: Date }[]>`
        SELECT lower(period) AS s FROM "ResourceAllocation" WHERE active AND "reservationId" = ${mine.id}`;
      expect(allocs).toHaveLength(1);
      if (move.status === 200) {
        expect(rival.status).toBe(409);
        expect(mine.startAt.toISOString()).toBe(at(date, '11:00'));
      } else {
        expect(move.status).toBe(409);
        expect(rival.status).toBe(201);
        expect(mine.startAt.toISOString()).toBe(at(date, '10:00'));
        expect(allocs[0]!.s.toISOString()).toBe(at(date, '10:00'));
      }
      expect(mine.status).toBe('CONFIRMED');
    }
  });
});
