import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { generateTables } from '@tanco/shared';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant, givePlan, localDate, localInstant } from './helpers/fixtures';

let app: INestApplication;
const http = () => request(app.getHttpServer());
async function login(email: string) {
  const r = await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200);
  return r.body.accessToken as string;
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
/** The owner connection is subject to (forced) RLS too: read as a tenant. */
type OwnerTx = Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0];
const asTenant = <T>(rid: string, fn: (tx: OwnerTx) => Promise<T>) =>
  ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    return fn(tx);
  });

/** Strip a fixture tenant back to an empty DRAFT (no tables, periods or rules). */
async function emptyTenant() {
  const fx = await createRestaurantTenant({ status: 'DRAFT' });
  const rid = fx.tenant.id;
  await ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    await tx.servicePeriod.deleteMany({});
    await tx.bookingRules.deleteMany({});
    await tx.diningTable.deleteMany({});
    await tx.area.deleteMany({});
  });
  await ownerDb.tenant.update({ where: { id: rid }, data: { templateVersion: null } });
  return fx;
}

describe('admin: tenancy and roles', () => {
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);

  it('HOST can list bookings but cannot PUT booking-rules (403)', async () => {
    const fx = await createRestaurantTenant();
    const host = await login(fx.users.HOST.email);
    await http().get('/v1/admin/bookings').set(auth(host)).expect(200);
    const rules = await http().get('/v1/admin/booking-rules').set(auth(host)).expect(200);
    const r = await http().put('/v1/admin/booking-rules').set(auth(host)).send(rules.body).expect(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
    await http().get('/v1/admin/reports/bookings').set(auth(host)).expect(403);
    await http().get('/v1/admin/members').set(auth(host)).expect(403);
    await http().post('/v1/admin/tables').set(auth(host)).send({}).expect(403);
  });

  it('MANAGER can edit rules and see the team, but not widget, audit, integrations or go-live', async () => {
    const fx = await createRestaurantTenant();
    const mgr = await login(fx.users.MANAGER.email);
    const rules = await http().get('/v1/admin/booking-rules').set(auth(mgr)).expect(200);
    const { revision, updatedAt, ...body } = rules.body;
    const put = await http().put('/v1/admin/booking-rules').set(auth(mgr)).send({ ...body, maxParty: 8 }).expect(200);
    expect(put.body.revision).toBe(revision + 1);
    expect(put.body.maxParty).toBe(8);
    expect(updatedAt).toBeTruthy();
    await http().get('/v1/admin/members').set(auth(mgr)).expect(200);
    for (const path of ['/v1/admin/widget', '/v1/admin/audit', '/v1/admin/integrations'])
      await http().get(path).set(auth(mgr)).expect(403);
    await http().post('/v1/admin/tenant/go-live').set(auth(mgr)).expect(403);
  });

  it('cross-tenant: X-Tenant-Id of another tenant is 403; B\'s resources are 404 for A', async () => {
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    const tokenA = await login(a.users.OWNER.email);
    const f = await http().get('/v1/admin/tenant').set(auth(tokenA)).set('X-Tenant-Id', b.tenant.id).expect(403);
    expect(f.body.error.code).toBe('FORBIDDEN');

    const tokenB = await login(b.users.OWNER.email);
    const bTables = await http().get('/v1/admin/tables').set(auth(tokenB)).expect(200);
    const bTable = bTables.body.items[0];
    const nf = await http().patch(`/v1/admin/tables/${bTable.id}`).set(auth(tokenA)).send({ name: 'Hacked' }).expect(404);
    expect(nf.body.error.code).toBe('NOT_FOUND');
    await http().delete(`/v1/admin/tables/${bTable.id}`).set(auth(tokenA)).expect(404);
    const aTables = await http().get('/v1/admin/tables').set(auth(tokenA)).expect(200);
    expect(aTables.body.items.map((t: { id: string }) => t.id)).not.toContain(bTable.id);
    // B's area cannot be used for a new table in A.
    await http().post('/v1/admin/tables').set(auth(tokenA)).send({ areaId: bTable.areaId, name: 'X1', minSeats: 1, maxSeats: 2 }).expect(404);
    expect((await asTenant(b.tenant.id, (tx) => tx.diningTable.findUniqueOrThrow({ where: { id: bTable.id } }))).name).toBe(bTable.name);
  });

  it('a user in two tenants picks one with X-Tenant-Id (default = first membership)', async () => {
    const a = await createRestaurantTenant();
    const b = await createRestaurantTenant();
    await ownerDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${b.tenant.id}, true)`;
      await tx.membership.create({ data: { tenantId: b.tenant.id, userId: a.users.MANAGER.id, role: 'HOST' } });
    });
    const token = await login(a.users.MANAGER.email);
    const def = await http().get('/v1/admin/tenant').set(auth(token)).expect(200);
    expect(def.body.id).toBe(a.tenant.id);
    const other = await http().get('/v1/admin/tenant').set(auth(token)).set('X-Tenant-Id', b.tenant.id).expect(200);
    expect(other.body.id).toBe(b.tenant.id);
    // Role follows the selected tenant: HOST in B.
    await http().put('/v1/admin/booking-rules').set(auth(token)).set('X-Tenant-Id', b.tenant.id).send({}).expect(403);
  });
});

describe('admin: tenant setup', () => {
  beforeAll(async () => (app ??= await bootApp()));
  beforeEach(resetDb);

  it('GET/PATCH tenant (validates time zone, audits)', async () => {
    const fx = await createRestaurantTenant();
    const mgr = await login(fx.users.MANAGER.email);
    const g = await http().get('/v1/admin/tenant').set(auth(mgr)).expect(200);
    expect(g.body).toMatchObject({ id: fx.tenant.id, slug: fx.tenant.slug, status: 'LIVE', setup: { hasTables: true, hasPeriods: true, hasRules: true } });
    await http().patch('/v1/admin/tenant').set(auth(mgr)).send({ timeZone: 'Mars/Olympus' }).expect(400);
    const p = await http().patch('/v1/admin/tenant').set(auth(mgr)).send({ name: 'Renamed', phone: '+1 312 555 9999' }).expect(200);
    expect(p.body.name).toBe('Renamed');
    expect(await asTenant(fx.tenant.id, (tx) => tx.auditLog.count({ where: { action: 'tenant.updated', actorId: fx.users.MANAGER.id } }))).toBe(1);
  });

  it('go-live is 422 until tables, periods and rules exist; auto-populate completes setup', async () => {
    const fx = await emptyTenant();
    const owner = await login(fx.users.OWNER.email);
    const g = await http().get('/v1/admin/tenant').set(auth(owner)).expect(200);
    expect(g.body.setup).toEqual({ hasTables: false, hasPeriods: false, hasRules: false, hasPlan: false });
    const nope = await http().post('/v1/admin/tenant/go-live').set(auth(owner)).expect(422);
    expect(nope.body.error.details.missing).toEqual(['hasTables', 'hasPeriods', 'hasRules', 'hasPlan']);
    await givePlan(fx.tenant.id);

    const ap = await http().post('/v1/admin/setup/auto-populate').set(auth(owner)).send({ tableCount: 20, style: 'fine_dining' }).expect(200);
    expect(ap.body.templateVersion).toBe('v1');
    expect(ap.body.tables).toHaveLength(20);
    expect(ap.body.tables.map((t: { name: string }) => t.name)).toEqual(generateTables(20).map((t) => t.name));
    expect(ap.body.areas.map((a: { name: string }) => a.name)).toEqual(['Main room', 'Bar', 'Patio']);
    expect(ap.body.servicePeriods).toHaveLength(14);
    expect(ap.body.rules.turnTimes['3-4']).toBe(120);

    const after = await http().get('/v1/admin/tenant').set(auth(owner)).expect(200);
    expect(after.body.templateVersion).toBe('v1');
    expect(after.body.setup).toEqual({ hasTables: true, hasPeriods: true, hasRules: true, hasPlan: true });
    const live = await http().post('/v1/admin/tenant/go-live').set(auth(owner)).expect(200);
    expect(live.body.status).toBe('LIVE');

    // Re-running replaces (no future bookings): still N tables, not 2N.
    const again = await http().post('/v1/admin/setup/auto-populate').set(auth(owner)).send({ tableCount: 8 }).expect(200);
    expect(again.body.tables).toHaveLength(8);
    expect(again.body.rules.revision).toBe(2);
    expect(await asTenant(fx.tenant.id, (tx) => tx.diningTable.count())).toBe(8);
  });

  it('auto-populate refuses (422) when future active bookings exist; MANAGER cannot run it', async () => {
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    const mgr = await login(fx.users.MANAGER.email);
    await http().post('/v1/admin/setup/auto-populate').set(auth(mgr)).send({ tableCount: 10 }).expect(403);
    await http()
      .post('/v1/admin/bookings')
      .set(auth(owner))
      .send({ start: localInstant(localDate(5), '19:00'), partySize: 2, guest: { name: 'Ana', phone: '+13125550100' } })
      .expect(201);
    const r = await http().post('/v1/admin/setup/auto-populate').set(auth(owner)).send({ tableCount: 10 }).expect(422);
    expect(r.body.error.details.futureBookings).toBe(1);
    expect(await asTenant(fx.tenant.id, (tx) => tx.diningTable.count())).toBe(14);
  });

  it('areas, tables, periods, closures CRUD with validation', async () => {
    const fx = await emptyTenant();
    const mgr = await login(fx.users.MANAGER.email);
    const area = await http().post('/v1/admin/areas').set(auth(mgr)).send({ name: 'Terrace' }).expect(201);
    await http().post('/v1/admin/areas').set(auth(mgr)).send({ name: 'Terrace' }).expect(422);
    await http().patch(`/v1/admin/areas/${area.body.id}`).set(auth(mgr)).send({ onlineBookable: false }).expect(200);

    await http().post('/v1/admin/tables').set(auth(mgr)).send({ areaId: area.body.id, name: 'A1', minSeats: 4, maxSeats: 2 }).expect(400);
    const t = await http().post('/v1/admin/tables').set(auth(mgr)).send({ areaId: area.body.id, name: 'A1', minSeats: 2, maxSeats: 4 }).expect(201);
    expect(t.body).toMatchObject({ name: 'A1', areaName: 'Terrace', active: true, onlineBookable: true });
    await http().patch(`/v1/admin/tables/${t.body.id}`).set(auth(mgr)).send({ minSeats: 5 }).expect(400);
    const up = await http().patch(`/v1/admin/tables/${t.body.id}`).set(auth(mgr)).send({ maxSeats: 6 }).expect(200);
    expect(up.body.maxSeats).toBe(6);
    await http().delete(`/v1/admin/areas/${area.body.id}`).set(auth(mgr)).expect(422); // has active tables
    const del = await http().delete(`/v1/admin/tables/${t.body.id}`).set(auth(mgr)).expect(200);
    expect(del.body.active).toBe(false);

    await http().post('/v1/admin/availability-rules/periods').set(auth(mgr)).send({ name: 'Dinner', weekday: 8, startTime: '18:00', endTime: '22:00' }).expect(400);
    await http().post('/v1/admin/availability-rules/periods').set(auth(mgr)).send({ name: 'Dinner', weekday: 5, startTime: '22:00', endTime: '18:00' }).expect(400);
    const p = await http().post('/v1/admin/availability-rules/periods').set(auth(mgr)).send({ name: 'Dinner', weekday: 5, startTime: '18:00', endTime: '22:00' }).expect(201);
    await http().put(`/v1/admin/availability-rules/periods/${p.body.id}`).set(auth(mgr)).send({ name: 'Late', weekday: 5, startTime: '19:00', endTime: '23:00' }).expect(200);
    const c = await http().post('/v1/admin/availability-rules/closures').set(auth(mgr)).send({ date: '2030-12-25', reason: 'Christmas' }).expect(201);
    await http().post('/v1/admin/availability-rules/closures').set(auth(mgr)).send({ date: '2030-12-25' }).expect(422);
    const all = await http().get('/v1/admin/availability-rules').set(auth(mgr)).expect(200);
    expect(all.body.servicePeriods).toEqual([{ id: p.body.id, name: 'Late', weekday: 5, startTime: '19:00', endTime: '23:00' }]);
    expect(all.body.closures).toEqual([{ id: c.body.id, date: '2030-12-25', reason: 'Christmas' }]);
    await http().delete(`/v1/admin/availability-rules/closures/${c.body.id}`).set(auth(mgr)).expect(204);
    await http().delete(`/v1/admin/availability-rules/periods/${p.body.id}`).set(auth(mgr)).expect(204);

    await http().get('/v1/admin/booking-rules').set(auth(mgr)).expect(404);
    await http().put('/v1/admin/booking-rules').set(auth(mgr)).send({ slotMinutes: 7 }).expect(400);
    const rules = {
      slotMinutes: 15, maxDaysAhead: 30, minNoticeMinutes: 60, minParty: 1, maxParty: 8, cancelCutoffMinutes: 60,
      depositFromPartySize: null, depositPerGuestMinor: 0, currency: 'usd', turnTimes: { '1-2': 60, '3-8': 90 },
    };
    const created = await http().put('/v1/admin/booking-rules').set(auth(mgr)).send(rules).expect(200);
    expect(created.body).toMatchObject({ revision: 1, currency: 'USD' });
    expect((await http().put('/v1/admin/booking-rules').set(auth(mgr)).send(rules).expect(200)).body.revision).toBe(2);
  });

  it('widget: GET snippet, PUT validates and normalises origins (owner only)', async () => {
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    const w = await http().get('/v1/admin/widget').set(auth(owner)).expect(200);
    expect(w.body.publicKey).toBe(fx.tenant.publicKey);
    expect(w.body.snippet).toBe(
      `<div id="tanco-reserve"></div>\n<script src="http://localhost:3000/widget/v1.js" data-tenant="${fx.tenant.slug}" data-public-key="${fx.tenant.publicKey}" async></script>`,
    );
    const bad1 = await http().put('/v1/admin/widget').set(auth(owner)).send({ allowedOrigins: ['not a url'], accentColor: '#112233' }).expect(400);
    expect(bad1.body.error.code).toBe('VALIDATION_ERROR');
    await http().put('/v1/admin/widget').set(auth(owner)).send({ allowedOrigins: ['https://shop.example.com/path'], accentColor: '#112233' }).expect(400);
    await http().put('/v1/admin/widget').set(auth(owner)).send({ allowedOrigins: ['ftp://example.com'], accentColor: '#112233' }).expect(400);
    await http().put('/v1/admin/widget').set(auth(owner)).send({ allowedOrigins: [], accentColor: 'red' }).expect(400);
    const ok = await http()
      .put('/v1/admin/widget')
      .set(auth(owner))
      .send({ allowedOrigins: ['https://bella.example.com/', 'http://localhost:8080'], accentColor: '#112233', logoUrl: 'https://cdn.example.com/l.png' })
      .expect(200);
    expect(ok.body).toMatchObject({ allowedOrigins: ['https://bella.example.com', 'http://localhost:8080'], accentColor: '#112233', logoUrl: 'https://cdn.example.com/l.png' });
  });

  it('integrations status and simulated google connect', async () => {
    const fx = await createRestaurantTenant();
    const owner = await login(fx.users.OWNER.email);
    const s = await http().get('/v1/admin/integrations').set(auth(owner)).expect(200);
    expect(s.body).toMatchObject({ payment: { mode: 'simulated' }, email: { mode: 'simulated' }, sms: { mode: 'simulated' }, calendar: { mode: 'ics', connected: true } });
    expect((await http().post('/v1/admin/integrations/google/connect').set(auth(owner)).expect(200)).body).toEqual({ simulated: true });
    expect((await http().get('/v1/admin/integrations/google/callback').expect(200)).body).toEqual({ simulated: true });
  });
});
