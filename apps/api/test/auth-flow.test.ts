import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { SignJWT } from 'jose';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';

describe('auth API (simulated mode)', () => {
  let app: INestApplication;
  let fx: Awaited<ReturnType<typeof createRestaurant>>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    fx = await createRestaurant();
  });

  it('logs in with the right password and returns token, user and memberships', async () => {
    const r = await http().post('/v1/auth/login').send({ email: fx.users.MANAGER.email, password: 'password123' }).expect(200);
    expect(r.body.accessToken).toMatch(/^ey/);
    expect(r.body.user).toMatchObject({ id: fx.users.MANAGER.id, email: fx.users.MANAGER.email });
    expect(r.body.memberships).toEqual([
      { restaurantId: fx.restaurant.id, restaurantName: fx.restaurant.name, slug: fx.restaurant.slug, role: 'MANAGER' },
    ]);
    const me = await http().get('/v1/auth/me').set('Authorization', `Bearer ${r.body.accessToken}`).expect(200);
    expect(me.body.user.email).toBe(fx.users.MANAGER.email);
    expect(me.body.memberships[0].role).toBe('MANAGER');
    await http().post('/v1/auth/logout').set('Authorization', `Bearer ${r.body.accessToken}`).expect(204);
  });

  it('bad password and unknown email both give 401 with the same message', async () => {
    const a = await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'nope' }).expect(401);
    const b = await http().post('/v1/auth/login').send({ email: 'ghost@nowhere.test', password: 'nope' }).expect(401);
    expect(a.body.error.code).toBe('UNAUTHENTICATED');
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('validates the login body', async () => {
    const r = await http().post('/v1/auth/login').send({ email: 'not-an-email' }).expect(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('MFA: emails a 6-digit code to the Dev Inbox, wrong code 401, right code issues a token once', async () => {
    await ownerDb.user.update({ where: { id: fx.users.OWNER.id }, data: { mfaEnabled: true } });
    const r = await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200);
    expect(r.body).toEqual({ mfaRequired: true, challengeId: expect.any(String) });
    expect(r.body.accessToken).toBeUndefined();

    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: fx.users.OWNER.email }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(msg.body)![1]!;
    const wrong = code === '000000' ? '111111' : '000000';

    await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code: wrong }).expect(401);
    expect((await ownerDb.mfaChallenge.findUniqueOrThrow({ where: { id: r.body.challengeId } })).attempts).toBe(1);

    const ok = await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(ok.body.memberships[0].role).toBe('OWNER');
    // Single use.
    await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(401);
  });

  it('MFA: locks the challenge after 5 wrong attempts', async () => {
    await ownerDb.user.update({ where: { id: fx.users.OWNER.id }, data: { mfaEnabled: true } });
    const r = await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200);
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: fx.users.OWNER.email } });
    const code = /\b(\d{6})\b/.exec(msg.body)![1]!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code: wrong }).expect(401);
    const locked = await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(401);
    expect(locked.body.error.message).toMatch(/too many/i);
  });

  it('MFA: expired challenge is rejected', async () => {
    await ownerDb.user.update({ where: { id: fx.users.OWNER.id }, data: { mfaEnabled: true } });
    const r = await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200);
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: fx.users.OWNER.email } });
    const code = /\b(\d{6})\b/.exec(msg.body)![1]!;
    await ownerDb.mfaChallenge.update({ where: { id: r.body.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(401);
  });

  it('admin and /me require a valid bearer token', async () => {
    const none = await http().get('/v1/admin/restaurant').expect(401);
    expect(none.body.error.code).toBe('UNAUTHENTICATED');
    await http().get('/v1/auth/me').expect(401);
    await http().get('/v1/admin/restaurant').set('Authorization', 'Bearer garbage').expect(401);
    // Signed with another secret.
    const forged = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(fx.users.OWNER.id).setIssuer('tanco-sim').setExpirationTime('1h').sign(new TextEncoder().encode('x'.repeat(40)));
    await http().get('/v1/admin/restaurant').set('Authorization', `Bearer ${forged}`).expect(401);
    // Expired.
    const expired = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(fx.users.OWNER.id).setIssuer('tanco-sim').setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(new TextEncoder().encode(process.env.JWT_SECRET!));
    await http().get('/v1/admin/restaurant').set('Authorization', `Bearer ${expired}`).expect(401);
  });

  it('a user without any membership gets 403 on admin routes', async () => {
    const lonely = await ownerDb.user.create({ data: { email: 'lonely@x.test', name: 'Lonely', passwordHash: (await ownerDb.user.findUniqueOrThrow({ where: { id: fx.users.HOST.id } })).passwordHash } });
    const r = await http().post('/v1/auth/login').send({ email: lonely.email, password: 'password123' }).expect(200);
    expect(r.body.memberships).toEqual([]);
    const f = await http().get('/v1/admin/restaurant').set('Authorization', `Bearer ${r.body.accessToken}`).expect(403);
    expect(f.body.error.code).toBe('FORBIDDEN');
  });
});
