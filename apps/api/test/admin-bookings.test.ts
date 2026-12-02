import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant, localDate, localInstant } from './helpers/fixtures';

let app: INestApplication;
const http = () => request(app.getHttpServer());
async function login(email: string) {
  const r = await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200);
  return r.body.accessToken as string;
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
  ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    return fn(tx);
  });
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

describe('admin: staff bookings', () => {
  let fx: Awaited<ReturnType<typeof createRestaurantTenant>>;
  let host: string;
  let small: { id: string; name: string }[];

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    fx = await createRestaurantTenant();
    host = await login(fx.users.HOST.email);
    const tables = await http().get('/v1/admin/tables').set(auth(host)).expect(200);
    small = tables.body.items.filter((t: { maxSeats: number }) => t.maxSeats === 2);
  });

  const book = (body: Record<string, unknown>, token = host) => http().post('/v1/admin/bookings').set(auth(token)).send(body);

  it('phone booking: CONFIRMED on a best-fit table, guest upserted, audit + outbox written', async () => {
    const date = localDate(3);
    const r = await book({ start: localInstant(date, '19:00'), partySize: 2, source: 'PHONE', guest: { name: 'Ana', email: 'ana@example.com', phone: '+13125550100' }, note: 'Window' }).expect(201);
    expect(r.body).toMatchObject({ status: 'CONFIRMED', source: 'PHONE', partySize: 2, localTime: '19:00', note: 'Window', version: 2 });
    expect(r.body.reference).toBe(`TR-${r.body.id.slice(-6).toUpperCase()}`);
    expect(r.body.tableName).toMatch(/^T\d+$/);
    expect(r.body.guest).toMatchObject({ name: 'Ana', email: 'ana@example.com' });
    expect(new Date(r.body.end).getTime() - new Date(r.body.start).getTime()).toBe(75 * 60_000);

    // Same email = same guest.
    const again = await book({ start: localInstant(date, '20:00'), partySize: 2, guest: { name: 'Ana B', email: 'ana@example.com' } }).expect(201);
    expect(again.body.guest.id).toBe(r.body.guest.id);

    const rid = fx.tenant.id;
    const events = await asTenant(rid, (tx) => tx.outboxEvent.findMany({ where: { type: 'reservation.confirmed.v1' } }));
    expect(events).toHaveLength(2);
    expect(events[0]!.payload).toMatchObject({ reservationId: expect.any(String), version: 2 });
    const audits = await asTenant(rid, (tx) => tx.auditLog.findMany({ where: { entityId: r.body.id } }));
    expect(audits.map((a) => a.action).sort()).toEqual(['reservation.confirmed', 'reservation.created']);
    expect(audits.every((a) => a.actorType === 'USER' && a.actorId === fx.users.HOST.id)).toBe(true);

    const list = await http().get(`/v1/admin/bookings?date=${date}`).set(auth(host)).expect(200);
    expect(list.body).toMatchObject({ date, timeZone: 'America/Chicago', summary: { bookings: 2, covers: 4, byStatus: { CONFIRMED: 2 } } });
    expect(list.body.items.map((b: { localTime: string }) => b.localTime)).toEqual(['19:00', '20:00']);
    const filtered = await http().get(`/v1/admin/bookings?date=${date}&source=WALK_IN`).set(auth(host)).expect(200);
    expect(filtered.body.items).toHaveLength(0);
    await http().get('/v1/admin/bookings?status=NOPE').set(auth(host)).expect(400);
  });

  it('staff can record a special occasion; it shows in the booking list', async () => {
    const date = localDate(2);
    const r = await book({ start: localInstant(date, '19:00'), partySize: 2, source: 'PHONE', guest: { name: 'Bo', phone: '+13125550101' }, occasion: 'anniversary' }).expect(201);
    expect(r.body.occasion).toBe('anniversary');
    const list = await http().get('/v1/admin/bookings').query({ date }).set(auth(host)).expect(200);
    expect(JSON.stringify(list.body)).toContain('"occasion":"anniversary"');
    await book({ start: localInstant(date, '20:00'), partySize: 2, guest: { name: 'Cy', phone: '+13125550102' }, occasion: 'party' }).expect(400);
  });

  it('validates the body; non-walk-in needs a start; unknown table 404', async () => {
    await book({ partySize: 2, guest: { name: 'X' } }).expect(400);
    await book({ start: 'tomorrow', partySize: 2, guest: { name: 'X' } }).expect(400);
    await book({ start: localInstant(localDate(2), '19:00'), partySize: 2, tableId: 'nope', guest: { name: 'X' } }).expect(404);
  });

  it('staff may exceed online party limits (but not table capacity)', async () => {
    await asTenant(fx.tenant.id, (tx) => tx.bookingRules.updateMany({ data: { maxParty: 2 } }));
    const r = await book({ start: localInstant(localDate(2), '19:00'), partySize: 6, guest: { name: 'Big' } }).expect(201);
    expect(r.body.partySize).toBe(6);
    const tooBig = await book({ start: localInstant(localDate(2), '19:00'), partySize: 30, guest: { name: 'Huge' } }).expect(422);
    expect(tooBig.body.error.code).toBe('POLICY_VIOLATION');
  });

  it('walk-in without start is SEATED now; never double-books a table', async () => {
    const t = small[0]!;
    const w = await book({ source: 'WALK_IN', partySize: 2, tableId: t.id, guest: { name: 'Walk' } }).expect(201);
    expect(w.body).toMatchObject({ status: 'SEATED', source: 'WALK_IN', tableId: t.id });
    expect(Math.abs(new Date(w.body.start).getTime() - Date.now())).toBeLessThan(10_000);
    // Walk-ins get no confirmation message event.
    expect(await asTenant(fx.tenant.id, (tx) => tx.outboxEvent.count({ where: { type: 'reservation.confirmed.v1' } }))).toBe(0);
    const clash = await book({ source: 'WALK_IN', partySize: 2, tableId: t.id, guest: { name: 'Clash' } }).expect(409);
    expect(clash.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('move to a taken table is 409 and leaves the original unchanged; a free move bumps version + outbox', async () => {
    const a = small[0]!;
    const b = small[1]!;
    const start = localInstant(localDate(4), '19:00');
    const one = await book({ start, partySize: 2, tableId: a.id, guest: { name: 'One' } }).expect(201);
    await book({ start: localInstant(localDate(4), '19:30'), partySize: 2, tableId: b.id, guest: { name: 'Two' } }).expect(201);

    const taken = await http().patch(`/v1/admin/bookings/${one.body.id}`).set(auth(host)).send({ tableId: b.id }).expect(409);
    expect(taken.body.error.code).toBe('SLOT_UNAVAILABLE');
    const unchanged = await http().get(`/v1/admin/bookings?date=${localDate(4)}`).set(auth(host)).expect(200);
    const o = unchanged.body.items.find((x: { id: string }) => x.id === one.body.id);
    expect(o).toMatchObject({ tableId: a.id, version: one.body.version, start });
    // The original allocation is still active (one row, on table a).
    const allocs = await asTenant(fx.tenant.id, (tx) => tx.tableAllocation.findMany({ where: { reservationId: one.body.id, active: true } }));
    expect(allocs.map((x) => x.tableId)).toEqual([a.id]);

    const later = localInstant(localDate(4), '21:30');
    const moved = await http().patch(`/v1/admin/bookings/${one.body.id}`).set(auth(host)).send({ start: later, tableId: b.id }).expect(200);
    expect(moved.body).toMatchObject({ start: later, tableId: b.id, version: one.body.version + 1, localTime: '21:30' });
    const ev = await asTenant(fx.tenant.id, (tx) => tx.outboxEvent.findFirstOrThrow({ where: { type: 'reservation.rescheduled.v1' } }));
    expect(ev.payload).toMatchObject({ reservationId: one.body.id, version: one.body.version + 1, tableId: b.id });
    expect(await asTenant(fx.tenant.id, (tx) => tx.auditLog.count({ where: { action: 'reservation.moved', entityId: one.body.id } }))).toBe(1);

    // Note-only edit.
    const noted = await http().patch(`/v1/admin/bookings/${one.body.id}`).set(auth(host)).send({ note: 'Birthday' }).expect(200);
    expect(noted.body).toMatchObject({ note: 'Birthday', version: one.body.version + 2 });
    // Another tenant's booking id is 404.
    const other = await createRestaurantTenant();
    const otherTok = await login(other.users.HOST.email);
    await http().patch(`/v1/admin/bookings/${one.body.id}`).set(auth(otherTok)).send({ note: 'x' }).expect(404);
    await http().post(`/v1/admin/bookings/${one.body.id}/status`).set(auth(otherTok)).send({ status: 'CANCELLED' }).expect(404);
  });

  it('status transitions: illegal -> 409, no-show too early -> 422, no-show after grace ok', async () => {
    const future = await book({ start: localInstant(localDate(2), '19:00'), partySize: 2, guest: { name: 'F', email: 'f@example.com' } }).expect(201);
    const illegal = await http().post(`/v1/admin/bookings/${future.body.id}/status`).set(auth(host)).send({ status: 'COMPLETED' }).expect(409);
    expect(illegal.body.error.code).toBe('INVALID_TRANSITION');
    const early = await http().post(`/v1/admin/bookings/${future.body.id}/status`).set(auth(host)).send({ status: 'NO_SHOW' }).expect(422);
    expect(early.body.error.code).toBe('POLICY_VIOLATION');
    await http().post(`/v1/admin/bookings/${future.body.id}/status`).set(auth(host)).send({ status: 'BOGUS' }).expect(400);

    const late = await book({ start: minutesAgo(20), partySize: 2, guest: { name: 'Late', email: 'late@example.com' } }).expect(201);
    expect(late.body.status).toBe('CONFIRMED');
    const ns = await http().post(`/v1/admin/bookings/${late.body.id}/status`).set(auth(host)).send({ status: 'NO_SHOW' }).expect(200);
    expect(ns.body.status).toBe('NO_SHOW');
    const g = await asTenant(fx.tenant.id, (tx) => tx.guest.findFirstOrThrow({ where: { email: 'late@example.com' } }));
    expect(g.noShowCount).toBe(1);

    const c = await http().post(`/v1/admin/bookings/${future.body.id}/status`).set(auth(host)).send({ status: 'CANCELLED', reason: 'Called' }).expect(200);
    expect(c.body.status).toBe('CANCELLED');
    await http().post(`/v1/admin/bookings/${future.body.id}/status`).set(auth(host)).send({ status: 'CONFIRMED' }).expect(409);
  });

  it('completing a seated party frees the table early', async () => {
    const t = small[0]!;
    const first = await book({ source: 'WALK_IN', start: minutesAgo(30), partySize: 2, tableId: t.id, guest: { name: 'Early' } }).expect(201);
    expect(first.body.status).toBe('CONFIRMED'); // walk-in recorded 30 min ago is not auto-seated
    await http().post(`/v1/admin/bookings/${first.body.id}/status`).set(auth(host)).send({ status: 'SEATED' }).expect(200);
    await book({ source: 'WALK_IN', partySize: 2, tableId: t.id, guest: { name: 'Next' } }).expect(409);
    const done = await http().post(`/v1/admin/bookings/${first.body.id}/status`).set(auth(host)).send({ status: 'COMPLETED' }).expect(200);
    expect(done.body.status).toBe('COMPLETED');
    const next = await book({ source: 'WALK_IN', partySize: 2, tableId: t.id, guest: { name: 'Next' } }).expect(201);
    expect(next.body).toMatchObject({ status: 'SEATED', tableId: t.id });

    const tl = await http().get('/v1/admin/tables/timeline').set(auth(host)).expect(200);
    const row = tl.body.areas.flatMap((a: { tables: unknown[] }) => a.tables).find((x: { id: string }) => x.id === t.id);
    expect(row.bookings.map((b: { status: string }) => b.status).sort()).toEqual(['COMPLETED', 'SEATED']);
    expect(tl.body.areas.map((a: { name: string }) => a.name)).toEqual(['Main room', 'Bar', 'Patio']);
  });

  it('Idempotency-Key replays POST /v1/admin/bookings', async () => {
    const body = { start: localInstant(localDate(6), '19:00'), partySize: 2, guest: { name: 'Idem' } };
    const a = await http().post('/v1/admin/bookings').set(auth(host)).set('Idempotency-Key', 'k-123').send(body).expect(201);
    const b = await http().post('/v1/admin/bookings').set(auth(host)).set('Idempotency-Key', 'k-123').send(body).expect(201);
    expect(b.body.id).toBe(a.body.id);
    await http().post('/v1/admin/bookings').set(auth(host)).set('Idempotency-Key', 'k-123').send({ ...body, partySize: 3 }).expect(422);
    expect(await asTenant(fx.tenant.id, (tx) => tx.reservation.count())).toBe(1);
  });

  it('search mode (spec §16): date range, text search, cursor pagination with no gaps or repeats', async () => {
    const d1 = localDate(2);
    const d2 = localDate(4);
    const made: { id: string; reference: string }[] = [];
    for (const [d, t, name] of [[d1, '18:00', 'Ana Silva'], [d1, '19:00', 'Ben Okafor'], [d1, '20:00', 'Cara Silva'], [d2, '18:00', 'Dan Moss'], [d2, '19:00', 'Eve Silva']] as const) {
      const r = await book({ start: localInstant(d, t), partySize: 2, guest: { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com` } }).expect(201);
      made.push({ id: r.body.id, reference: r.body.reference });
    }
    // Page through everything two at a time.
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await http().get('/v1/admin/bookings').query({ from: d1, to: d2, limit: 2, ...(cursor ? { cursor } : {}) }).set(auth(host)).expect(200);
      expect(r.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...r.body.items.map((b: { id: string }) => b.id));
      cursor = r.body.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen).toEqual(made.map((m) => m.id));

    const silva = await http().get('/v1/admin/bookings').query({ q: 'silva', from: d1 }).set(auth(host)).expect(200);
    expect(silva.body.items.map((b: { guest: { name: string } }) => b.guest.name)).toEqual(['Ana Silva', 'Cara Silva', 'Eve Silva']);
    expect(silva.body.nextCursor).toBeNull();
    const byRef = await http().get('/v1/admin/bookings').query({ q: made[3]!.reference }).set(auth(host)).expect(200);
    expect(byRef.body.items.map((b: { id: string }) => b.id)).toEqual([made[3]!.id]);

    // The one-day list keeps its original shape (date + summary) when no search parameter is given.
    const day = await http().get('/v1/admin/bookings').query({ date: d1 }).set(auth(host)).expect(200);
    expect(day.body).toMatchObject({ date: d1, summary: { bookings: 3 } });

    const bad = await http().get('/v1/admin/bookings').query({ cursor: 'not-a-cursor' }).set(auth(host)).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    await http().get('/v1/admin/bookings').query({ limit: 500 }).set(auth(host)).expect(400);
  });
});
