import './helpers/env';
import type { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';
import { registeredRoutes } from '../docs-gen/routes';

/**
 * System-wide tenant isolation (spec §13, §18 "Tenant isolation: cross-tenant reads/writes denied even with guessed IDs").
 * Discovers tables and routes automatically, so every future table and endpoint is covered without edits:
 *  1. every table with a tenantId column has RLS enabled AND forced;
 *  2. the runtime role cannot read/update another tenant's rows, nor move a row into another tenant;
 *  3. composite foreign keys reject links to another tenant's rows;
 *  4. every admin route with an {id} rejects tenant B's ids for a tenant A user and leaves B's data untouched;
 *  5. X-Tenant-Id cannot select a business the user is not a member of.
 */
let app: INestApplication;
const appDb = new PrismaClient({ datasourceUrl: process.env.APP_DATABASE_URL });
const http = () => request(app.getHttpServer());

type Fx = Awaited<ReturnType<typeof createRestaurantTenant>>;
let A: Fx;
let B: Fx;
let tokenA: string;
const bIds: Record<string, string[]> = {};

async function asTenant<T>(rid: string, fn: (tx: Parameters<Parameters<typeof ownerDb.$transaction>[0]>[0]) => Promise<T>) {
  return ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    return fn(tx);
  });
}

async function tenantTables(): Promise<string[]> {
  const rows = await ownerDb.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'tenantId' ORDER BY table_name`;
  return rows.map((r) => r.table_name);
}

/** Populate tenant B with one row of every kind the admin API can address by id. */
async function populate(fx: Fx) {
  const rid = fx.tenant.id;
  await asTenant(rid, async (tx) => {
    const area = await tx.area.findFirstOrThrow({ where: { tenantId: rid } });
    const table = await tx.diningTable.findFirstOrThrow({ where: { tenantId: rid } });
    const period = await tx.servicePeriod.findFirstOrThrow({ where: { tenantId: rid } });
    const closure = await tx.closure.create({ data: { tenantId: rid, date: '2030-01-01', reason: 'B closed' } });
    const guest = await tx.guest.create({ data: { tenantId: rid, name: 'B Guest', email: `guest@${fx.tenant.slug}.test` } });
    const svc = await tx.service.create({ data: { tenantId: rid, name: 'B Service', model: 'TIME_SLOT', durationMinutes: 60 } });
    const room = await tx.service.create({ data: { tenantId: rid, name: 'B Room', model: 'NIGHTLY_STAY', durationMinutes: 1440, priceUnit: 'PER_NIGHT' } });
    const cls = await tx.service.create({ data: { tenantId: rid, name: 'B Class', model: 'CAPACITY_SESSION', durationMinutes: 60, maxQuantity: 5 } });
    const res = await tx.resource.create({ data: { tenantId: rid, name: 'B Staff', type: 'STAFF' } });
    await tx.serviceResource.create({ data: { tenantId: rid, serviceId: svc.id, resourceId: res.id } });
    const start = new Date('2030-01-02T15:00:00Z');
    const session = await tx.session.create({ data: { tenantId: rid, serviceId: cls.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000), capacity: 10 } });
    const blackout = await tx.blackout.create({ data: { tenantId: rid, resourceId: res.id, startAt: start, endAt: new Date(start.getTime() + 3_600_000) } });
    const reservation = await tx.reservation.create({
      data: { tenantId: rid, guestId: guest.id, partySize: 2, startAt: start, endAt: new Date(start.getTime() + 5_400_000), status: 'CONFIRMED', manageToken: `mt_${rid}`, model: 'TABLE_PARTY', tableId: table.id },
    });
    const approval = await tx.reservation.create({
      data: { tenantId: rid, guestId: guest.id, serviceId: svc.id, model: 'TIME_SLOT', partySize: 1, startAt: start, endAt: new Date(start.getTime() + 3_600_000), status: 'PENDING_APPROVAL', manageToken: `mt2_${rid}` },
    });
    const wl = await tx.waitlistEntry.create({ data: { tenantId: rid, date: '2030-01-02', partySize: 2, name: 'B Wait', email: 'w@b.test', token: `wl_${rid}` } });
    const hook = await tx.webhookEndpoint.create({ data: { tenantId: rid, url: 'https://b.example/hook', secretEnc: 'x' } });
    const delivery = await tx.webhookDelivery.create({ data: { tenantId: rid, endpointId: hook.id, eventId: 'evt_b', eventType: 'reservation.confirmed.v1', payload: {} } });
    const member = await tx.membership.findFirstOrThrow({ where: { tenantId: rid, role: 'HOST' } });
    const pay = await tx.subscriptionCheckout.create({
      data: { tenantId: rid, planId: 'plan_b', planName: 'B', months: 1, priceMinor: 100, subtotalMinor: 100, totalMinor: 100, expiresAt: new Date('2030-01-01T00:00:00Z') },
    });
    Object.assign(bIds, {
      areas: [area.id],
      tables: [table.id],
      periods: [period.id],
      closures: [closure.id],
      guests: [guest.id],
      services: [svc.id, room.id, cls.id],
      resources: [res.id],
      sessions: [session.id],
      blackouts: [blackout.id],
      bookings: [reservation.id, approval.id],
      approvals: [approval.id],
      waitlist: [wl.id],
      'webhook-endpoints': [hook.id],
      'webhook-deliveries': [delivery.id],
      members: [member.id, member.userId],
      checkout: [],
      checkouts: [pay.id],
    });
  });
}

/** Everything tenant B owns, as comparable JSON (proves "untouched" after the sweep). */
async function snapshot(rid: string) {
  const out: Record<string, unknown> = {};
  for (const t of await tenantTables()) {
    if (['AuditLog', 'OutboxEvent', 'IdempotencyKey', 'SimMessage', 'SimCheckoutSession'].includes(t)) continue;
    out[t] = await ownerDb.$queryRawUnsafe(`SELECT * FROM "${t}" WHERE "tenantId" = $1 ORDER BY 1`, rid);
  }
  return JSON.parse(JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
}

beforeAll(async () => {
  await resetDb();
  app = await bootApp();
  A = await createRestaurantTenant({ slug: 'iso-a' });
  B = await createRestaurantTenant({ slug: 'iso-b' });
  await populate(B);
  const r = await http().post('/v1/auth/login').send({ email: A.users.OWNER.email, password: 'password123' }).expect(200);
  tokenA = r.body.accessToken;
});

afterAll(async () => {
  await app.close();
  await appDb.$disconnect();
  await ownerDb.$disconnect();
});

describe('database layer', () => {
  it('every tenant table has row-level security enabled and forced', async () => {
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThan(20);
    const rows = await ownerDb.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`;
    const weak = tables.filter((t) => {
      const r = rows.find((x) => x.relname === t);
      return !r?.relrowsecurity || !r.relforcerowsecurity;
    });
    // SimMessage/SimCheckoutSession are dev-only simulator stores, not tenant data.
    expect(weak.filter((t) => !t.startsWith('Sim'))).toEqual([]);
  });

  it('the runtime role sees and updates only its own tenant', async () => {
    const leaks: string[] = [];
    for (const t of await tenantTables()) {
      if (t.startsWith('Sim')) continue;
      const [read, upd] = await appDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${A.tenant.id}, true)`;
        const c = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${t}" WHERE "tenantId" = $1`, B.tenant.id);
        const u = await tx.$executeRawUnsafe(`UPDATE "${t}" SET "tenantId" = "tenantId" WHERE "tenantId" = $1`, B.tenant.id);
        return [c[0]!.n, u];
      });
      if (read !== 0 || upd !== 0) leaks.push(`${t}: read ${read}, updated ${upd}`);
    }
    expect(leaks).toEqual([]);
  });

  it('a row cannot be moved into another tenant (WITH CHECK)', async () => {
    const svcA = await asTenant(A.tenant.id, (tx) =>
      tx.service.create({ data: { tenantId: A.tenant.id, name: 'A svc', model: 'TIME_SLOT', durationMinutes: 30 } }),
    );
    await expect(
      appDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${A.tenant.id}, true)`;
        await tx.$executeRaw`UPDATE "Service" SET "tenantId" = ${B.tenant.id} WHERE id = ${svcA.id}`;
      }),
    ).rejects.toThrow(/row-level security/);
  });

  it('composite foreign keys reject cross-tenant links even when the id is known', async () => {
    const svcA = await asTenant(A.tenant.id, (tx) =>
      tx.service.create({ data: { tenantId: A.tenant.id, name: 'A svc 2', model: 'TIME_SLOT', durationMinutes: 30 } }),
    );
    await expect(
      asTenant(A.tenant.id, (tx) => tx.serviceResource.create({ data: { tenantId: A.tenant.id, serviceId: svcA.id, resourceId: bIds.resources![0]! } })),
    ).rejects.toThrow();
    await expect(
      asTenant(A.tenant.id, (tx) =>
        tx.reservation.create({
          data: { tenantId: A.tenant.id, guestId: bIds.guests![0]!, partySize: 1, startAt: new Date('2030-02-01T15:00:00Z'), endAt: new Date('2030-02-01T16:00:00Z'), status: 'CONFIRMED', manageToken: 'mt_x' },
        }),
      ),
    ).rejects.toThrow();
  });
});

/** Plausible bodies so requests get past validation and actually reach the tenant lookup. */
function bodyFor(method: string, route: string): unknown {
  if (method === 'GET' || method === 'DELETE') return undefined;
  if (/bookings\/\{id\}\/status$/.test(route)) return { status: 'CANCELLED', reason: 'x' };
  if (/\/cancel$/.test(route)) return { reason: 'cross-tenant probe' };
  if (/services\/\{id\}\/resources$/.test(route)) return { links: [] };
  if (/resources\/\{id\}\/hours$/.test(route)) return { hours: [] };
  if (/\/rates$/.test(route)) return { rates: [] };
  if (/members\/\{id\}$/.test(route)) return { role: 'MANAGER' };
  if (/guests\/\{id\}$/.test(route)) return { notes: 'probe' };
  if (/periods\/\{id\}$/.test(route)) return { name: 'P', weekday: 1, startTime: '10:00', endTime: '11:00' };
  return { note: 'probe', name: 'probe' };
}

function idsFor(route: string): string[] | null {
  const seg = /\/([a-z-]+)\/\{[a-zA-Z]+\}(?:\/[a-z-]+)?$/.exec(route)?.[1];
  if (!seg) return null;
  const alias: Record<string, string> = { 'availability-rules': 'periods' };
  return bIds[alias[seg] ?? seg] ?? null;
}

describe('HTTP layer: guessed ids from another tenant', () => {
  it('every admin route with an id rejects tenant B ids and leaves B untouched', async () => {
    const before = await snapshot(B.tenant.id);
    const routes = registeredRoutes(app).filter((r) => r.includes('/v1/admin/') && r.includes('{'));
    expect(routes.length).toBeGreaterThan(10);
    const unmapped: string[] = [];
    const failures: string[] = [];
    for (const r of routes) {
      const [method, route] = r.split(' ') as [string, string];
      const ids = idsFor(route);
      if (ids === null) {
        unmapped.push(r);
        continue;
      }
      for (const id of ids) {
        const url = route.replace(/\{[a-zA-Z]+\}/, id);
        const m = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
        let req = http()[m](url).set('Authorization', `Bearer ${tokenA}`);
        const body = bodyFor(method, route);
        if (body !== undefined) req = req.send(body as object);
        const res = await req;
        // 404 is the contract; 400 only when the body was rejected before any lookup.
        if (![404, 400].includes(res.status)) failures.push(`${method} ${url} -> ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
      }
    }
    expect(unmapped, 'add an id mapping for these routes in idsFor()').toEqual([]);
    expect(failures).toEqual([]);
    expect(await snapshot(B.tenant.id)).toEqual(before);
  });

  it('X-Tenant-Id cannot select a business the user does not belong to', async () => {
    const lists = registeredRoutes(app).filter((r) => r.startsWith('GET /v1/admin/') && !r.includes('{') && !r.includes('callback'));
    const failures: string[] = [];
    for (const r of lists) {
      const url = r.split(' ')[1]!;
      const res = await http().get(url).set('Authorization', `Bearer ${tokenA}`).set('X-Tenant-Id', B.tenant.id);
      if (res.status !== 403) failures.push(`${url} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('admin routes require authentication', async () => {
    const failures: string[] = [];
    for (const r of registeredRoutes(app).filter((x) => x.includes('/v1/admin/') && !x.includes('callback'))) {
      const [method, route] = r.split(' ') as [string, string];
      const url = route.replace(/\{[a-zA-Z]+\}/g, 'x');
      const res = await http()[method.toLowerCase() as 'get'](url);
      if (res.status !== 401) failures.push(`${r} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });
});
