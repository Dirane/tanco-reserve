import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { INestApplication } from '@nestjs/common';
import { PLATFORM_ACCESS_LEVELS, type PlatformPermission } from '@tanco/shared';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';

/** Tanco staff accounts: privileges per route, staff management rules, and the platform activity log. */
describe('platform staff and privileges', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  async function signIn(email: string, password: string) {
    const r = await http().post('/v1/auth/login').send({ email, password }).expect(200);
    if (!r.body.challengeId) return r.body;
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: email, subject: { contains: 'code' } }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(`${msg.subject} ${msg.body}`)![1]!;
    return (await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(200)).body;
  }
  async function staff(permissions: readonly PlatformPermission[], name = 'Staff') {
    const email = `${name.toLowerCase().replace(/\W/g, '')}-${Math.random().toString(36).slice(2, 7)}@tanco.test`;
    const u = await ownerDb.user.create({
      data: { email, name, passwordHash: await bcrypt.hash('password123', 4), isPlatformAdmin: true, mfaEnabled: true, platformPermissions: [...permissions] },
    });
    const s = await signIn(email, 'password123');
    return { id: u.id, email, token: s.accessToken as string, session: s };
  }

  it('each route needs its own privilege; the session lists the caller\'s privileges', async () => {
    const fx = await createRestaurantTenant();
    const support = await staff(PLATFORM_ACCESS_LEVELS.support, 'Support');
    expect(support.session.platformPermissions).toEqual(['tenants.view', 'tenants.support']);
    expect((await http().get('/v1/auth/me').set(auth(support.token)).expect(200)).body.platformPermissions).toEqual(['tenants.view', 'tenants.support']);
    await http().get('/v1/platform/tenants').set(auth(support.token)).expect(200);
    await http().get(`/v1/platform/tenants/${fx.tenant.id}`).set(auth(support.token)).expect(200);
    const denied = await http().post(`/v1/platform/tenants/${fx.tenant.id}/suspend`).set(auth(support.token)).send({ reason: 'Testing access' }).expect(403);
    expect(denied.body.error.message).toBe('Your platform access does not include this');
    await http().get('/v1/platform/staff').set(auth(support.token)).expect(403);
    await http().get('/v1/platform/activity').set(auth(support.token)).expect(403);

    const ops = await staff(PLATFORM_ACCESS_LEVELS.operations, 'Ops');
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/suspend`).set(auth(ops.token)).send({ reason: 'Chargeback review' }).expect(200);
    await http().get('/v1/platform/activity').set(auth(ops.token)).expect(200);
    await http().post('/v1/platform/staff').set(auth(ops.token)).send({ email: 'x@tanco.test', name: 'X', permissions: ['tenants.view'] }).expect(403);
  });

  it('adds staff with a temporary password and two-step sign-in; privileges apply after the first password change', async () => {
    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin, 'Admin');
    // "suspend" brings "view" with it; the level is derived from the list.
    const added = await http().post('/v1/platform/staff').set(auth(admin.token)).send({ email: 'New.Person@Tanco.test', name: 'New Person', permissions: ['tenants.suspend', 'activity.view'] }).expect(201);
    expect(added.body).toMatchObject({ email: 'new.person@tanco.test', permissions: ['tenants.view', 'tenants.suspend', 'activity.view'], level: 'custom', mfaEnabled: true, pendingFirstSignIn: true, isYou: false });
    const mail = await ownerDb.simMessage.findFirstOrThrow({ where: { to: 'new.person@tanco.test' } });
    expect(mail.subject).toMatch(/platform console/);
    const temp = /Temporary password: (\S+)/.exec(mail.body)![1]!;

    const first = await signIn('new.person@tanco.test', temp);
    expect(first).toMatchObject({ mustChangePassword: true, platformAdmin: true, platformPermissions: ['tenants.view', 'tenants.suspend', 'activity.view'] });
    expect((await http().get('/v1/platform/tenants').set(auth(first.accessToken)).expect(403)).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const changed = await http().post('/v1/auth/password').set(auth(first.accessToken)).send({ currentPassword: temp, newPassword: 'quiet lantern harbor' }).expect(200);
    await http().get('/v1/platform/tenants').set(auth(changed.body.accessToken)).expect(200);
    await http().get('/v1/platform/staff').set(auth(changed.body.accessToken)).expect(403);

    await http().post('/v1/platform/staff').set(auth(admin.token)).send({ email: 'new.person@tanco.test', name: 'Again', permissions: ['tenants.view'] }).expect(422);
    await http().post('/v1/platform/staff').set(auth(admin.token)).send({ email: 'bad', name: 'X', permissions: [] }).expect(400);
  });

  it('a business owner can be given platform access without losing their business, and keeps it when removed', async () => {
    const fx = await createRestaurantTenant();
    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin, 'Admin');
    const owner = fx.users.OWNER;
    const added = await http().post('/v1/platform/staff').set(auth(admin.token)).send({ email: owner.email, name: 'Ignored', permissions: [...PLATFORM_ACCESS_LEVELS.support] }).expect(201);
    expect(added.body).toMatchObject({ id: owner.id, level: 'support', pendingFirstSignIn: false });
    expect((await ownerDb.simMessage.findFirstOrThrow({ where: { to: owner.email, subject: { contains: 'platform' } } })).body).toMatch(/existing password/);
    await http().delete(`/v1/platform/staff/${owner.id}`).set(auth(admin.token)).expect(204);
    expect(await ownerDb.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({ isPlatformAdmin: false, platformPermissions: [] });
    // Still the owner of their business (memberships are RLS-protected, so check through a real sign-in).
    const back = await signIn(owner.email, 'password123');
    expect(back).toMatchObject({ platformAdmin: false, platformPermissions: [] });
    expect(back.memberships).toEqual([expect.objectContaining({ tenantId: fx.tenant.id, role: 'OWNER' })]);
    await http().delete(`/v1/platform/staff/${owner.id}`).set(auth(admin.token)).expect(404);
  });

  it('changes apply at once; nobody edits or removes themselves; one manager always remains', async () => {
    const a = await staff(PLATFORM_ACCESS_LEVELS.admin, 'Alice');
    const b = await staff(PLATFORM_ACCESS_LEVELS.admin, 'Bob');
    // Self-changes are refused (no lockout, no self-promotion).
    await http().patch(`/v1/platform/staff/${a.id}`).set(auth(a.token)).send({ permissions: ['tenants.view'] }).expect(422);
    await http().delete(`/v1/platform/staff/${a.id}`).set(auth(a.token)).expect(422);
    await http().patch(`/v1/platform/staff/${a.id}`).set(auth(a.token)).send({ name: 'Alice A.' }).expect(200);
    // Alice demotes Bob: his very next request is refused, with no new sign-in needed.
    const demoted = await http().patch(`/v1/platform/staff/${b.id}`).set(auth(a.token)).send({ permissions: [...PLATFORM_ACCESS_LEVELS.support] }).expect(200);
    expect(demoted.body).toMatchObject({ level: 'support', permissions: ['tenants.view', 'tenants.support'] });
    await http().get('/v1/platform/staff').set(auth(b.token)).expect(403);
    // Alice is now the only manager; Bob can't touch her and she can't leave.
    await http().patch(`/v1/platform/staff/${a.id}`).set(auth(b.token)).send({ permissions: ['tenants.view'] }).expect(403);
    const list = await http().get('/v1/platform/staff').set(auth(a.token)).expect(200);
    expect(list.body.items.map((s: { name: string; isYou: boolean; level: string }) => [s.name, s.isYou, s.level])).toEqual([
      ['Alice A.', true, 'admin'],
      ['Bob', false, 'support'],
    ]);
    // Removing someone who is not a manager is fine.
    await http().delete(`/v1/platform/staff/${b.id}`).set(auth(a.token)).expect(204);
    await http().get('/v1/platform/tenants').set(auth(b.token)).expect(403);
  });

  it('the activity log records staff changes and suspensions with names, newest first, paged', async () => {
    const fx = await createRestaurantTenant();
    const admin = await staff(PLATFORM_ACCESS_LEVELS.admin, 'Admin');
    const added = await http().post('/v1/platform/staff').set(auth(admin.token)).send({ email: 'helper@tanco.test', name: 'Helper', permissions: ['tenants.view'] }).expect(201);
    await http().patch(`/v1/platform/staff/${added.body.id}`).set(auth(admin.token)).send({ permissions: ['tenants.view', 'activity.view'] }).expect(200);
    await http().post(`/v1/platform/tenants/${fx.tenant.id}/suspend`).set(auth(admin.token)).send({ reason: 'Abuse report #42' }).expect(200);
    await http().delete(`/v1/platform/staff/${added.body.id}`).set(auth(admin.token)).expect(204);

    const all = await http().get('/v1/platform/activity').set(auth(admin.token)).expect(200);
    expect(all.body.items.map((i: { action: string }) => i.action)).toEqual(['staff.removed', 'tenant.suspended', 'staff.updated', 'staff.added']);
    expect(all.body.items[0]).toMatchObject({ actor: { name: 'Admin' }, subject: { name: 'Helper', email: 'helper@tanco.test' } });
    expect(all.body.items[1]).toMatchObject({ entity: 'Tenant', entityId: fx.tenant.id, after: { reason: 'Abuse report #42' } });
    const p1 = await http().get('/v1/platform/activity').query({ limit: 3 }).set(auth(admin.token)).expect(200);
    const p2 = await http().get('/v1/platform/activity').query({ limit: 3, cursor: p1.body.nextCursor }).set(auth(admin.token)).expect(200);
    expect([...p1.body.items, ...p2.body.items].map((i: { id: string }) => i.id)).toEqual(all.body.items.map((i: { id: string }) => i.id));
    // The log is not tenant data: the request database role cannot read it at all.
    await expect(ownerDb.$queryRawUnsafe(`SET ROLE tanco_app; SELECT count(*) FROM "PlatformAuditLog"`)).rejects.toThrow();
  });
});
