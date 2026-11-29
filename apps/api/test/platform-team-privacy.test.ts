import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant, localDate, localInstant } from './helpers/fixtures';

type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
  ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${rid}, true)`;
    return fn(tx);
  });

describe('platform: team roles, GDPR export/erase, reports by service', () => {
  let app: INestApplication;
  let fx: Awaited<ReturnType<typeof createRestaurant>>;
  let owner: string;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = async (email: string) => (await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body.accessToken as string;
  const members = async () => (await http().get('/v1/admin/members').set(auth(owner)).expect(200)).body.items as { id: string; userId: string; role: string; email: string }[];

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    fx = await createRestaurant();
    owner = await login(fx.users.OWNER.email);
  });

  describe('team', () => {
    it('owner changes roles; cannot change own role; last owner is never demoted or removed; audited', async () => {
      const list = await members();
      const host = list.find((m) => m.role === 'HOST')!;
      const me = list.find((m) => m.role === 'OWNER')!;
      const r = await http().patch(`/v1/admin/members/${host.id}`).set(auth(owner)).send({ role: 'MANAGER' }).expect(200);
      expect(r.body).toMatchObject({ id: host.id, role: 'MANAGER', email: fx.users.HOST.email });
      // The new role applies immediately: the ex-host can now read reports.
      await http().get('/v1/admin/reports/bookings').set(auth(await login(fx.users.HOST.email))).expect(200);

      expect((await http().patch(`/v1/admin/members/${me.id}`).set(auth(owner)).send({ role: 'MANAGER' }).expect(422)).body.error.message).toMatch(/own role/);
      await http().patch(`/v1/admin/members/${host.id}`).set(auth(owner)).send({ role: 'ADMIN' }).expect(400);
      await http().patch(`/v1/admin/members/${host.id}`).set(auth(await login(fx.users.MANAGER.email))).send({ role: 'OWNER' }).expect(403);

      // Promote the host to OWNER, then the second owner may demote the first, but not the last one.
      await http().patch(`/v1/admin/members/${host.id}`).set(auth(owner)).send({ role: 'OWNER' }).expect(200);
      const second = await login(fx.users.HOST.email);
      await http().patch(`/v1/admin/members/${me.id}`).set(auth(second)).send({ role: 'MANAGER' }).expect(200);
      // Now host is the only owner: nobody can demote or remove them (and they cannot change themselves).
      await http().patch(`/v1/admin/members/${host.id}`).set(auth(second)).send({ role: 'HOST' }).expect(422);
      expect((await http().delete(`/v1/admin/members/${host.id}`).set(auth(second)).expect(422)).body.error.code).toBe('POLICY_VIOLATION');
      // Remove self is refused even when another owner exists.
      await http().patch(`/v1/admin/members/${me.id}`).set(auth(second)).send({ role: 'OWNER' }).expect(200);
      expect((await http().delete(`/v1/admin/members/${host.id}`).set(auth(second)).expect(422)).body.error.message).toMatch(/yourself/);
      await http().delete(`/v1/admin/members/${host.id}`).set(auth(owner)).expect(204);

      const audit = await asTenant(fx.restaurant.id, (tx) => tx.auditLog.findMany({ where: { action: 'member.role_changed' }, orderBy: { at: 'asc' } }));
      expect(audit.map((a) => [(a.before as { role: string }).role, (a.after as { role: string }).role])).toEqual([
        ['HOST', 'MANAGER'],
        ['MANAGER', 'OWNER'],
        ['OWNER', 'MANAGER'],
        ['MANAGER', 'OWNER'],
      ]);
      // Cross-tenant member id -> 404.
      const other = await createRestaurant();
      const otherOwner = await login(other.users.OWNER.email);
      await http().patch(`/v1/admin/members/${me.id}`).set(auth(otherOwner)).send({ role: 'HOST' }).expect(404);
      await http().delete(`/v1/admin/members/${me.id}`).set(auth(otherOwner)).expect(404);
    });

    it('concurrent demotions of the only two owners leave one owner', async () => {
      const list = await members();
      const host = list.find((m) => m.role === 'HOST')!;
      const me = list.find((m) => m.role === 'OWNER')!;
      await http().patch(`/v1/admin/members/${host.id}`).set(auth(owner)).send({ role: 'OWNER' }).expect(200);
      const second = await login(fx.users.HOST.email);
      const [a, b] = await Promise.all([
        http().patch(`/v1/admin/members/${host.id}`).set(auth(owner)).send({ role: 'MANAGER' }),
        http().patch(`/v1/admin/members/${me.id}`).set(auth(second)).send({ role: 'MANAGER' }),
      ]);
      // One wins; the other is refused either by the last-owner rule (422) or because its caller was
      // already demoted when its RolesGuard ran (403). Never two successes.
      const codes = [a.status, b.status].sort();
      expect(codes[0]).toBe(200);
      expect([403, 422]).toContain(codes[1]);
      expect((await asTenant(fx.restaurant.id, (tx) => tx.membership.count({ where: { role: 'OWNER' } })))).toBe(1);
    });
  });

  describe('privacy', () => {
    async function guestWithHistory() {
      const b = await http()
        .post('/v1/admin/bookings')
        .set(auth(owner))
        .send({ start: localInstant(localDate(3), '19:00'), partySize: 2, guest: { name: 'Maria Rossi', email: 'maria@example.com', phone: '+13125550199' }, note: 'Anniversary, nut allergy' })
        .expect(201);
      const rid = fx.restaurant.id;
      const guestId = b.body.guest.id as string;
      await asTenant(rid, async (tx) => {
        await tx.reservation.update({ where: { id: b.body.id }, data: { customFields: { vehicle_plate: 'ABC123' } } });
        await tx.guest.update({ where: { id: guestId }, data: { notes: 'Prefers window', tags: ['vip'] } });
        await tx.payment.create({ data: { restaurantId: rid, reservationId: b.body.id, provider: 'simulated', sessionId: `cs_${b.body.id}`, amountMinor: 4000, currency: 'USD', status: 'SUCCEEDED' } });
        await tx.notification.create({ data: { restaurantId: rid, reservationId: b.body.id, type: 'confirmation', channel: 'email', version: 1, status: 'SENT' } });
        await tx.waitlistEntry.create({ data: { restaurantId: rid, date: localDate(5), partySize: 2, name: 'Maria R.', email: 'MARIA@example.com', note: 'Any time', token: 'wl-token-1' } });
        await tx.waitlistEntry.create({ data: { restaurantId: rid, date: localDate(5), partySize: 3, name: 'Someone else', email: 'other@example.com', token: 'wl-token-2' } });
      });
      return { guestId, reservationId: b.body.id as string };
    }

    it('export returns everything held about the guest (payments amounts/status only); audited without PII', async () => {
      const { guestId, reservationId } = await guestWithHistory();
      const r = await http().get(`/v1/admin/guests/${guestId}/export`).set(auth(await login(fx.users.MANAGER.email))).expect(200);
      expect(r.headers['content-disposition']).toMatch(/attachment/);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body.guest).toMatchObject({ id: guestId, name: 'Maria Rossi', email: 'maria@example.com', phone: '+13125550199', notes: 'Prefers window', tags: ['vip'] });
      expect(r.body.business).toMatchObject({ id: fx.restaurant.id, slug: fx.restaurant.slug });
      expect(r.body.reservations).toEqual([expect.objectContaining({ id: reservationId, note: 'Anniversary, nut allergy', customFields: { vehicle_plate: 'ABC123' }, status: 'CONFIRMED' })]);
      expect(r.body.payments).toEqual([{ id: expect.any(String), reservationId, amountMinor: 4000, currency: 'USD', status: 'SUCCEEDED', refundedMinor: 0, createdAt: expect.any(String) }]);
      expect(r.body.notifications).toEqual([expect.objectContaining({ reservationId, type: 'confirmation', channel: 'email', status: 'SENT' })]);
      expect(r.body.waitlist).toHaveLength(1);
      expect(r.body.waitlist[0]).toMatchObject({ name: 'Maria R.', note: 'Any time' });
      const audit = await asTenant(fx.restaurant.id, (tx) => tx.auditLog.findFirstOrThrow({ where: { action: 'guest.exported' } }));
      expect(audit.after).toEqual({ reservations: 1, payments: 1, notifications: 1, waitlist: 1 });
      await http().get(`/v1/admin/guests/${guestId}/export`).set(auth(await login(fx.users.HOST.email))).expect(403);
    });

    it('erase anonymises PII, keeps financial and audit rows, is idempotent and OWNER only', async () => {
      const { guestId, reservationId } = await guestWithHistory();
      await http().post(`/v1/admin/guests/${guestId}/erase`).set(auth(await login(fx.users.MANAGER.email))).expect(403);
      const e = await http().post(`/v1/admin/guests/${guestId}/erase`).set(auth(owner)).expect(200);
      expect(e.body).toMatchObject({ id: guestId, erased: true, alreadyErased: false, reservations: 1, waitlistEntries: 1 });
      const after = await asTenant(fx.restaurant.id, async (tx) => ({
        guest: await tx.guest.findUniqueOrThrow({ where: { id: guestId } }),
        res: await tx.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
        payments: await tx.payment.findMany(),
        waitlist: await tx.waitlistEntry.findMany({ orderBy: { token: 'asc' } }),
        audit: await tx.auditLog.findMany({ where: { action: 'guest.erased' } }),
        allAudit: await tx.auditLog.count(),
      }));
      expect(after.guest).toMatchObject({ name: 'Erased guest', email: null, phone: null, notes: null, tags: [], marketingConsent: false, smsConsent: false });
      expect(after.res).toMatchObject({ customFields: null, note: null, status: 'CONFIRMED', partySize: 2 });
      expect(after.payments).toEqual([expect.objectContaining({ amountMinor: 4000, status: 'SUCCEEDED' })]);
      expect(after.waitlist[0]).toMatchObject({ name: 'Erased guest', email: null, phone: null, note: null });
      expect(after.waitlist[1]).toMatchObject({ name: 'Someone else', email: 'other@example.com' });
      expect(after.audit).toHaveLength(1);
      expect(JSON.stringify(after.audit)).not.toMatch(/Maria|maria@|5550199/);

      const again = await http().post(`/v1/admin/guests/${guestId}/erase`).set(auth(owner)).expect(200);
      expect(again.body).toMatchObject({ erased: true, alreadyErased: true });
      expect(await asTenant(fx.restaurant.id, (tx) => tx.auditLog.count({ where: { action: 'guest.erased' } }))).toBe(1);
      const ex = await http().get(`/v1/admin/guests/${guestId}/export`).set(auth(owner)).expect(200);
      expect(ex.body.guest).toMatchObject({ name: 'Erased guest', email: null });
      expect(ex.body.waitlist).toEqual([]);
    });

    it("another tenant's guest id is 404", async () => {
      const { guestId } = await guestWithHistory();
      const other = await createRestaurant();
      const tok = await login(other.users.OWNER.email);
      await http().get(`/v1/admin/guests/${guestId}/export`).set(auth(tok)).expect(404);
      await http().post(`/v1/admin/guests/${guestId}/erase`).set(auth(tok)).expect(404);
      await http().get('/v1/admin/guests/does-not-exist/export').set(auth(owner)).expect(404);
      const g = await asTenant(fx.restaurant.id, (tx) => tx.guest.findUniqueOrThrow({ where: { id: guestId } }));
      expect(g.name).toBe('Maria Rossi');
    });
  });

  describe('reports', () => {
    it('adds byService, bySource, cancellationRate, noShowRate and avgLeadTimeHours', async () => {
      const rid = fx.restaurant.id;
      const d = localDate(2);
      const svc = await asTenant(rid, (tx) =>
        tx.service.create({ data: { restaurantId: rid, name: 'Haircut', model: 'TIME_SLOT', durationMinutes: 60, priceMinor: 5000 } }),
      );
      const mk = (o: { status: 'CONFIRMED' | 'CANCELLED' | 'NO_SHOW' | 'CHECKED_IN' | 'PENDING_APPROVAL'; serviceId?: string; party?: number; source?: 'WIDGET' | 'PHONE'; quote?: object; leadHours: number; time: string }) =>
        asTenant(rid, (tx) => {
          const start = new Date(localInstant(d, o.time));
          return tx.reservation.create({
            data: {
              restaurantId: rid,
              partySize: o.party ?? 1,
              startAt: start,
              endAt: new Date(start.getTime() + 3600_000),
              status: o.status,
              source: o.source ?? 'WIDGET',
              manageToken: `mt-${Math.random()}`,
              model: o.serviceId ? 'TIME_SLOT' : 'TABLE_PARTY',
              serviceId: o.serviceId,
              priceMinor: o.serviceId ? 5000 : null,
              quote: o.quote,
              createdAt: new Date(start.getTime() - o.leadHours * 3600_000),
            },
          });
        });
      await mk({ status: 'CONFIRMED', serviceId: svc.id, leadHours: 24, time: '10:00', quote: { total_minor: 5400 } });
      await mk({ status: 'CHECKED_IN', serviceId: svc.id, leadHours: 48, time: '11:00' });
      await mk({ status: 'CANCELLED', serviceId: svc.id, leadHours: 12, time: '12:00', source: 'PHONE' });
      await mk({ status: 'NO_SHOW', party: 4, leadHours: 36, time: '19:00' });
      await mk({ status: 'PENDING_APPROVAL', serviceId: svc.id, leadHours: 1, time: '13:00' }); // not counted

      const r = await http().get(`/v1/admin/reports/bookings?from=${d}&to=${d}`).set(auth(owner)).expect(200);
      expect(r.body.totals).toEqual({ bookings: 4, covers: 2, cancellations: 1, noShows: 1, online: 3, noShowRate: 0.333 });
      expect(r.body.byService).toEqual([
        { serviceId: svc.id, name: 'Haircut', bookings: 3, quantity: 2, covers: 2, revenueMinor: 10400 },
        { serviceId: null, name: 'Table reservations', bookings: 1, quantity: 0, covers: 0, revenueMinor: 0 },
      ]);
      expect(r.body.bySource).toEqual([
        { source: 'WIDGET', bookings: 3 },
        { source: 'PHONE', bookings: 1 },
      ]);
      expect(r.body.cancellationRate).toBe(0.25);
      expect(r.body.noShowRate).toBe(0.333);
      expect(r.body.avgLeadTimeHours).toBe(30);
      // Empty range: rates are 0, lead time null.
      const empty = await http().get(`/v1/admin/reports/bookings?from=${localDate(20)}&to=${localDate(21)}`).set(auth(owner)).expect(200);
      expect(empty.body).toMatchObject({ byService: [], bySource: [], cancellationRate: 0, noShowRate: 0, avgLeadTimeHours: null });
    });
  });
});
