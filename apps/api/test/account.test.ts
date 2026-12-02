import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';

/** Every signed-in person manages their own account: business staff and Tanco staff alike. */
describe('your account', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(resetDb);
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = async (email: string) => (await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body;

  it('shows your account, changes your name (fresh session) and records it for your businesses', async () => {
    const fx = await createRestaurantTenant();
    const s = await login(fx.users.MANAGER.email);
    const a = await http().get('/v1/auth/account').set(auth(s.accessToken)).expect(200);
    expect(a.body).toMatchObject({ email: fx.users.MANAGER.email, mfaEnabled: false, mfaRequired: false, platformAdmin: false, memberships: [{ tenantId: fx.tenant.id, role: 'MANAGER' }] });
    expect(a.body.lastLoginAt).not.toBeNull();
    await http().patch('/v1/auth/account').set(auth(s.accessToken)).send({ name: '   ' }).expect(400);
    const r = await http().patch('/v1/auth/account').set(auth(s.accessToken)).send({ name: 'Maya Manager' }).expect(200);
    expect(r.body.user.name).toBe('Maya Manager');
    expect((await http().get('/v1/auth/me').set(auth(r.body.accessToken)).expect(200)).body.user.name).toBe('Maya Manager');
    const audit = await ownerDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${fx.tenant.id}, true)`;
      return tx.auditLog.findMany({ where: { action: 'user.updated' } });
    });
    expect(audit).toHaveLength(1);
    // Owners must keep two-step sign-in.
    expect((await http().get('/v1/auth/account').set(auth((await login(fx.users.OWNER.email)).accessToken)).expect(200)).body.mfaRequired).toBe(true);
  });

  it('sign out everywhere else: other sessions stop working, this one continues', async () => {
    const fx = await createRestaurantTenant();
    const phone = await login(fx.users.HOST.email);
    const laptop = await login(fx.users.HOST.email);
    const r = await http().post('/v1/auth/sessions/sign-out-others').set(auth(laptop.accessToken)).expect(200);
    await http().get('/v1/auth/me').set(auth(phone.accessToken)).expect(401);
    await http().get('/v1/auth/me').set(auth(laptop.accessToken)).expect(401);
    await http().get('/v1/auth/me').set(auth(r.body.accessToken)).expect(200);
  });

  it('Tanco staff manage their account too (without any business)', async () => {
    const email = 'ops@tanco.test';
    await ownerDb.user.create({ data: { email, name: 'Ops', passwordHash: await bcrypt.hash('password123', 4), isPlatformAdmin: true, mfaEnabled: true, platformPermissions: ['tenants.view'] } });
    const ch = (await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body;
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: email }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(`${msg.subject} ${msg.body}`)![1]!;
    const s = (await http().post('/v1/auth/mfa/verify').send({ challengeId: ch.challengeId, code }).expect(200)).body;
    const a = await http().get('/v1/auth/account').set(auth(s.accessToken)).expect(200);
    expect(a.body).toMatchObject({ platformAdmin: true, platformPermissions: ['tenants.view'], mfaEnabled: true, mfaRequired: true, memberships: [] });
    expect((await http().patch('/v1/auth/account').set(auth(s.accessToken)).send({ name: 'Olu Ops' }).expect(200)).body.user.name).toBe('Olu Ops');
    await http().get('/v1/auth/account').expect(401);
  });
});
