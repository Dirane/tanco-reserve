import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';

/** Platform control plane (/v1/platform): Tanco operators only, MFA required, suspensions audited and enforced. */
describe('platform control plane', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);

  async function operator(opts: { mfa?: boolean } = {}) {
    const email = `ops-${Math.random().toString(36).slice(2, 7)}@tanco.test`;
    await ownerDb.user.create({ data: { email, name: 'Ops', passwordHash: await bcrypt.hash('password123', 4), isPlatformAdmin: true, platformPermissions: ['tenants.view', 'tenants.suspend', 'staff.manage', 'activity.view'], mfaEnabled: opts.mfa ?? true } });
    const r = await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200);
    if (!r.body.challengeId) return r.body.accessToken as string;
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: email }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(msg.body)![1]!;
    const ok = await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(200);
    expect(ok.body).toMatchObject({ platformAdmin: true, memberships: [] });
    return ok.body.accessToken as string;
  }
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('only platform admins with MFA get in; business owners do not', async () => {
    const fx = await createRestaurantTenant();
    const ownerToken = (await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200)).body.accessToken;
    await http().get('/v1/platform/tenants').expect(401);
    expect((await http().get('/v1/platform/tenants').set(auth(ownerToken)).expect(403)).body.error.message).toBe('Platform access only');
    const noMfa = await operator({ mfa: false });
    expect((await http().get('/v1/platform/tenants').set(auth(noMfa)).expect(403)).body.error.message).toMatch(/two-step verification/);
    const ops = await operator();
    const me = await http().get('/v1/auth/me').set(auth(ops)).expect(200);
    expect(me.body.platformAdmin).toBe(true);
    // Operators are not tenant members: the tenant API stays closed to them.
    await http().get('/v1/admin/tenant').set(auth(ops)).expect(403);
  });

  it('lists every business with counts (no customer data), searches and pages', async () => {
    const a = await createRestaurantTenant({ slug: 'alpha-bistro' });
    await createRestaurantTenant({ slug: 'beta-cafe' });
    await createRestaurantTenant({ slug: 'gamma-grill', status: 'DRAFT' });
    const ops = await operator();
    const all = await http().get('/v1/platform/tenants').set(auth(ops)).expect(200);
    expect(all.body.items.map((x: { slug: string }) => x.slug)).toEqual(['gamma-grill', 'beta-cafe', 'alpha-bistro']);
    expect(all.body.items[2]).toMatchObject({ id: a.tenant.id, status: 'LIVE', members: 3, bookingsLast30Days: 0 });
    expect(JSON.stringify(all.body)).not.toMatch(/guest|phone/i);
    const p1 = await http().get('/v1/platform/tenants').query({ limit: 2 }).set(auth(ops)).expect(200);
    const p2 = await http().get('/v1/platform/tenants').query({ limit: 2, cursor: p1.body.nextCursor }).set(auth(ops)).expect(200);
    expect([...p1.body.items, ...p2.body.items].map((x: { slug: string }) => x.slug)).toEqual(['gamma-grill', 'beta-cafe', 'alpha-bistro']);
    expect((await http().get('/v1/platform/tenants').query({ q: 'beta' }).set(auth(ops)).expect(200)).body.items).toHaveLength(1);
    expect((await http().get('/v1/platform/tenants').query({ status: 'DRAFT' }).set(auth(ops)).expect(200)).body.items).toHaveLength(1);
    const ov = await http().get('/v1/platform/overview').set(auth(ops)).expect(200);
    expect(ov.body.tenants).toMatchObject({ LIVE: 2, DRAFT: 1 });
  });

  it('suspend → public 403 TENANT_DISABLED, owner sees why and cannot self-reactivate; reactivate restores the previous status; both audited', async () => {
    const fx = await createRestaurantTenant({ slug: 'risky-biz' });
    const ops = await operator();
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/suspend`).send({ reason: 'no' }).set(auth(ops)).expect(400);
    const s = await http().post(`/v1/platform/tenants/${fx.tenant.id}/suspend`).send({ reason: 'Chargeback investigation' }).set(auth(ops)).expect(200);
    expect(s.body).toMatchObject({ status: 'SUSPENDED', suspendedReason: 'Chargeback investigation' });
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/suspend`).send({ reason: 'Again please' }).set(auth(ops)).expect(409);

    expect((await http().get('/v1/public/tenants/risky-biz/catalog').expect(403)).body.error.code).toBe('TENANT_DISABLED');

    const owner = (await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200)).body.accessToken;
    const mine = await http().get('/v1/admin/tenant').set(auth(owner)).expect(200);
    expect(mine.body).toMatchObject({ status: 'SUSPENDED', suspendedReason: 'Chargeback investigation' });
    expect((await http().post('/v1/admin/tenant/go-live').set(auth(owner)).expect(403)).body.error.code).toBe('TENANT_DISABLED');

    const r = await http().post(`/v1/platform/tenants/${fx.tenant.id}/reactivate`).set(auth(ops)).expect(200);
    expect(r.body.status).toBe('LIVE');
    await http().get('/v1/public/tenants/risky-biz/catalog').expect(200);

    const detail = await http().get(`/v1/platform/tenants/${fx.tenant.id}`).set(auth(ops)).expect(200);
    expect(detail.body.platformActions.map((x: { action: string }) => x.action)).toEqual(['platform.reactivate', 'platform.suspend']);
    expect(detail.body.team.map((m: { role: string }) => m.role).sort()).toEqual(['HOST', 'MANAGER', 'OWNER']);
    await http().get('/v1/platform/tenants/nope').set(auth(ops)).expect(404);
  });
});
