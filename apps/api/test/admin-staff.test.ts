import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant, localDate, localInstant } from './helpers/fixtures';

let app: INestApplication;
const http = () => request(app.getHttpServer());
async function login(email: string, password = 'password123') {
  const r = await http().post('/v1/auth/login').send({ email, password }).expect(200);
  return r.body.accessToken as string;
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
  ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    return fn(tx);
  });

describe('admin: reports, guests, members, audit, payments', () => {
  let fx: Awaited<ReturnType<typeof createRestaurantTenant>>;
  let owner: string;

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    fx = await createRestaurantTenant();
    owner = await login(fx.users.OWNER.email);
  });

  const book = (date: string, time: string, partySize: number, name: string, email?: string) =>
    http().post('/v1/admin/bookings').set(auth(owner)).send({ start: localInstant(date, time), partySize, guest: { name, email } }).expect(201);

  it('reports totals and per-day rows match the bookings created (local days), csv too', async () => {
    const d1 = localDate(2);
    const d2 = localDate(3);
    await book(d1, '18:00', 2, 'A');
    await book(d1, '19:00', 4, 'B');
    const c = await book(d1, '20:00', 2, 'C');
    await http().post(`/v1/admin/bookings/${c.body.id}/status`).set(auth(owner)).send({ status: 'CANCELLED' }).expect(200);
    // 23:30 local is the next UTC day: must still count on d2 (local).
    await book(d2, '22:30', 3, 'D');
    // An online booking (widget) inserted directly.
    await asTenant(fx.tenant.id, (tx) =>
      tx.reservation.create({
        data: { tenantId: fx.tenant.id, partySize: 2, startAt: new Date(localInstant(d2, '12:00')), endAt: new Date(localInstant(d2, '13:15')), status: 'CONFIRMED', source: 'WIDGET', manageToken: 'mt-online' },
      }),
    );

    const mgr = await login(fx.users.MANAGER.email);
    const r = await http().get(`/v1/admin/reports/bookings?from=${d1}&to=${d2}`).set(auth(mgr)).expect(200);
    expect(r.body.totals).toEqual({ bookings: 5, covers: 11, cancellations: 1, noShows: 0, online: 1, noShowRate: 0 });
    expect(r.body.days).toEqual([
      { day: d1, bookings: 3, covers: 6, cancellations: 1, noShows: 0, online: 0 },
      { day: d2, bookings: 2, covers: 5, cancellations: 0, noShows: 0, online: 1 },
    ]);

    const csv = await http().get(`/v1/admin/reports/bookings?from=${d1}&to=${d2}&format=csv`).set(auth(mgr)).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.trim().split('\n')).toEqual(['day,bookings,covers,cancellations,noShows,online', `${d1},3,6,1,0,0`, `${d2},2,5,0,0,1`]);

    await http().get(`/v1/admin/reports/bookings?from=${d2}&to=${d1}`).set(auth(mgr)).expect(400);
    // Another tenant sees nothing.
    const other = await createRestaurantTenant();
    const o = await http().get(`/v1/admin/reports/bookings?from=${d1}&to=${d2}`).set(auth(await login(other.users.OWNER.email))).expect(200);
    expect(o.body.totals.bookings).toBe(0);
  });

  it('guests: search and patch notes/tags', async () => {
    await book(localDate(2), '19:00', 2, 'Maria Rossi', 'maria@example.com');
    await book(localDate(2), '20:00', 2, 'James Chen', 'james@example.com');
    const host = await login(fx.users.HOST.email);
    const all = await http().get('/v1/admin/guests').set(auth(host)).expect(200);
    expect(all.body.items).toHaveLength(2);
    const s = await http().get('/v1/admin/guests?search=ross').set(auth(host)).expect(200);
    expect(s.body.items).toEqual([expect.objectContaining({ name: 'Maria Rossi', visitCount: 0, noShowCount: 0, lastVisitAt: null })]);
    const p = await http().patch(`/v1/admin/guests/${s.body.items[0].id}`).set(auth(host)).send({ notes: 'Nut allergy', tags: ['vip'] }).expect(200);
    expect(p.body).toMatchObject({ notes: 'Nut allergy', tags: ['vip'] });
    await http().patch(`/v1/admin/guests/${s.body.items[0].id}`).set(auth(host)).send({ tags: 'vip' }).expect(400);
  });

  it('members: invite emails a temporary password that works; cannot delete the last owner', async () => {
    const inv = await http().post('/v1/admin/members').set(auth(owner)).send({ email: 'newhost@example.com', name: 'New Host', role: 'HOST' }).expect(201);
    expect(inv.body).toMatchObject({ email: 'newhost@example.com', name: 'New Host', role: 'HOST' });
    const mail = await ownerDb.simMessage.findFirstOrThrow({ where: { to: 'newhost@example.com' } });
    expect(mail.subject).toMatch(/invited/i);
    const pw = /Temporary password: (\S+)/.exec(mail.body)![1]!;
    const tok = await login('newhost@example.com', pw);
    // Temporary password: admin routes are blocked until the invitee sets their own (Phase 2, module 12).
    expect((await http().get('/v1/admin/tenant').set(auth(tok)).expect(403)).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    // The change returns a fresh session; older tokens are revoked (see security-auth.test.ts).
    const changed = await http().post('/v1/auth/password').set(auth(tok)).send({ currentPassword: pw, newPassword: 'my-own-password-1' }).expect(200);
    expect((await http().get('/v1/admin/tenant').set(auth(changed.body.accessToken)).expect(200)).body.id).toBe(fx.tenant.id);

    await http().post('/v1/admin/members').set(auth(owner)).send({ email: 'newhost@example.com', name: 'Again', role: 'HOST' }).expect(422);
    await http().post('/v1/admin/members').set(auth(owner)).send({ email: 'bad', name: 'X', role: 'HOST' }).expect(400);
    await http().post('/v1/admin/members').set(auth(await login(fx.users.MANAGER.email))).send({ email: 'z@example.com', name: 'Z', role: 'HOST' }).expect(403);

    const list = await http().get('/v1/admin/members').set(auth(owner)).expect(200);
    expect(list.body.items.map((m: { role: string }) => m.role).sort()).toEqual(['HOST', 'HOST', 'MANAGER', 'OWNER']);
    const ownerMember = list.body.items.find((m: { role: string }) => m.role === 'OWNER');
    const last = await http().delete(`/v1/admin/members/${ownerMember.id}`).set(auth(owner)).expect(422);
    expect(last.body.error.code).toBe('POLICY_VIOLATION');
    await http().delete(`/v1/admin/members/${inv.body.id}`).set(auth(owner)).expect(204);
    // The temporary-password token was revoked by the change; the fresh one now lacks a membership.
    await http().get('/v1/admin/tenant').set(auth(tok)).expect(401);
    await http().get('/v1/admin/tenant').set(auth(changed.body.accessToken)).expect(403);
  });

  it('audit lists recent admin changes with actor names (owner only)', async () => {
    await http().patch('/v1/admin/tenant').set(auth(owner)).send({ name: 'Audited' }).expect(200);
    await book(localDate(2), '19:00', 2, 'Aud');
    const r = await http().get('/v1/admin/audit?limit=10').set(auth(owner)).expect(200);
    const actions = r.body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['tenant.updated', 'reservation.created', 'reservation.confirmed']));
    expect(r.body.items[0]).toMatchObject({ actorType: 'USER', actorName: `OWNER ${fx.tenant.slug}` });
    const upd = r.body.items.find((i: { action: string }) => i.action === 'tenant.updated');
    expect(upd.before.name).toBe(fx.tenant.name);
    expect(upd.after.name).toBe('Audited');
    await http().get('/v1/admin/audit?limit=1000').set(auth(owner)).expect(400);
  });

  it('payments lists deposits with booking reference', async () => {
    const b = await book(localDate(2), '19:00', 6, 'Dep');
    await asTenant(fx.tenant.id, (tx) =>
      tx.payment.create({ data: { tenantId: fx.tenant.id, reservationId: b.body.id, provider: 'simulated', sessionId: 'cs_sim_1', amountMinor: 6000, currency: 'USD', status: 'SUCCEEDED' } }),
    );
    const r = await http().get('/v1/admin/payments').set(auth(owner)).expect(200);
    expect(r.body.items).toEqual([
      expect.objectContaining({ reservationId: b.body.id, reference: b.body.reference, guestName: 'Dep', amountMinor: 6000, currency: 'USD', status: 'SUCCEEDED', refundedMinor: 0 }),
    ]);
    const list = await http().get(`/v1/admin/bookings?date=${localDate(2)}`).set(auth(owner)).expect(200);
    expect(list.body.items[0].deposit).toMatchObject({ amountMinor: 6000, status: 'SUCCEEDED' });
    await http().get('/v1/admin/payments').set(auth(await login(fx.users.HOST.email))).expect(403);
  });
});
