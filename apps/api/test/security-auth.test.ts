import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { SignJWT, UnsecuredJWT } from 'jose';
import bcrypt from 'bcryptjs';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';
import { SIM_ISSUER } from '../src/auth/auth-provider';
import { MFA_MAX_ATTEMPTS } from '../src/auth/auth.service';

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET);

describe('security: authentication hardening', () => {
  let app: INestApplication;
  let fx: Awaited<ReturnType<typeof createRestaurant>>;
  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string) => http().post('/v1/auth/login').send({ email, password });

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    fx = await createRestaurant();
  });

  describe('login lockout', () => {
    it('locks after LOGIN_MAX_FAILURES (5) consecutive failures: 423 with retry_after, even with the right password', async () => {
      const email = fx.users.MANAGER.email;
      for (let i = 1; i <= 4; i++) expect((await login(email, `wrong-${i}`).expect(401)).body.error.code).toBe('UNAUTHENTICATED');
      expect((await ownerDb.user.findUniqueOrThrow({ where: { email } })).failedLogins).toBe(4);
      const fifth = await login(email, 'wrong-5').expect(423);
      expect(fifth.body.error).toMatchObject({ code: 'ACCOUNT_LOCKED', details: { retry_after_seconds: 15 * 60 } });
      const locked = await login(email, 'password123').expect(423);
      expect(locked.body.error.details.retry_after_seconds).toBeGreaterThan(14 * 60);
      expect(locked.body.accessToken).toBeUndefined();
      const u = await ownerDb.user.findUniqueOrThrow({ where: { email } });
      expect(u.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);

      // Lock expires -> the right password works and resets the counter.
      await ownerDb.user.update({ where: { email }, data: { lockedUntil: new Date(Date.now() - 1000) } });
      await login(email, 'password123').expect(200);
      expect(await ownerDb.user.findUniqueOrThrow({ where: { email } })).toMatchObject({ failedLogins: 0, lockedUntil: null });
    });

    it('a success resets the consecutive-failure counter', async () => {
      const email = fx.users.HOST.email;
      for (let i = 0; i < 4; i++) await login(email, 'nope').expect(401);
      await login(email, 'password123').expect(200);
      for (let i = 0; i < 4; i++) await login(email, 'nope').expect(401);
      await login(email, 'password123').expect(200);
    });

    it('unknown emails are never "locked" and get the same 401 message; both paths run a bcrypt compare', async () => {
      for (let i = 0; i < 8; i++) {
        const r = await login('ghost@nowhere.test', 'nope').expect(401);
        expect(r.body.error.message).toBe('Invalid email or password');
      }
      // Timing: unknown email and wrong password are within the same order of magnitude (both hash).
      const time = async (email: string) => {
        const t = performance.now();
        await login(email, 'definitely-wrong');
        return performance.now() - t;
      };
      await ownerDb.user.update({ where: { email: fx.users.OWNER.email }, data: { passwordHash: await bcrypt.hash('password123', 10) } });
      const known: number[] = [];
      const unknown: number[] = [];
      for (let i = 0; i < 3; i++) {
        known.push(await time(fx.users.OWNER.email));
        unknown.push(await time('ghost@nowhere.test'));
      }
      await ownerDb.user.update({ where: { email: fx.users.OWNER.email }, data: { failedLogins: 0 } });
      const med = (a: number[]) => a.sort((x, y) => x - y)[1]!;
      expect(med(unknown)).toBeGreaterThan(med(known) / 4);
    });
  });

  describe('JWT pinning (HS256, issuer, expiry)', () => {
    const get = (token: string) => http().get('/v1/admin/restaurant').set('Authorization', `Bearer ${token}`);

    it('accepts a valid token', async () => {
      const t = await new SignJWT({ email: fx.users.OWNER.email }).setProtectedHeader({ alg: 'HS256' }).setSubject(fx.users.OWNER.id).setIssuer(SIM_ISSUER).setIssuedAt().setExpirationTime('5m').sign(SECRET);
      await get(t).expect(200);
    });

    it('rejects alg "none"', async () => {
      const t = new UnsecuredJWT({ email: fx.users.OWNER.email }).setSubject(fx.users.OWNER.id).setIssuer(SIM_ISSUER).setIssuedAt().setExpirationTime('5m').encode();
      expect((await get(t).expect(401)).body.error.code).toBe('UNAUTHENTICATED');
      // Also a hand-made "none" token with an empty signature.
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      await get(`${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: fx.users.OWNER.id, iss: SIM_ISSUER, iat: now, exp: now + 300 })}.`).expect(401);
    });

    it('rejects a tampered payload (subject swapped)', async () => {
      const t = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(fx.users.HOST.id).setIssuer(SIM_ISSUER).setIssuedAt().setExpirationTime('5m').sign(SECRET);
      const [h, , s] = t.split('.');
      const forged = Buffer.from(JSON.stringify({ sub: fx.users.OWNER.id, iss: SIM_ISSUER, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
      await get(`${h}.${forged}.${s}`).expect(401);
    });

    it('rejects an expired token, a wrong secret, a wrong issuer and HS512', async () => {
      const base = () => new SignJWT({}).setSubject(fx.users.OWNER.id).setIssuer(SIM_ISSUER);
      const expired = await base().setProtectedHeader({ alg: 'HS256' }).setIssuedAt(Math.floor(Date.now() / 1000) - 7200).setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(SECRET);
      await get(expired).expect(401);
      const wrongSecret = await base().setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode('another-secret-another-secret-another-1234'));
      await get(wrongSecret).expect(401);
      const wrongIssuer = await new SignJWT({}).setSubject(fx.users.OWNER.id).setIssuer('evil').setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('5m').sign(SECRET);
      await get(wrongIssuer).expect(401);
      const hs512 = await base().setProtectedHeader({ alg: 'HS512' }).setIssuedAt().setExpirationTime('5m').sign(SECRET);
      await get(hs512).expect(401);
      const unknownUser = await new SignJWT({}).setSubject('no-such-user').setIssuer(SIM_ISSUER).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('5m').sign(SECRET);
      await get(unknownUser).expect(401);
      await http().get('/v1/admin/restaurant').set('Authorization', 'Basic abc').expect(401);
    });
  });

  it('MFA brute force: a challenge dies after MFA_MAX_ATTEMPTS wrong codes, even the right code is refused', async () => {
    await ownerDb.user.update({ where: { id: fx.users.OWNER.id }, data: { mfaEnabled: true } });
    const r = await login(fx.users.OWNER.email, 'password123').expect(200);
    const msg = await ownerDb.simMessage.findFirstOrThrow({ where: { to: fx.users.OWNER.email }, orderBy: { createdAt: 'desc' } });
    const code = /\b(\d{6})\b/.exec(msg.subject ?? '')![1]!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < MFA_MAX_ATTEMPTS; i++) await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code: wrong }).expect(401);
    const last = await http().post('/v1/auth/mfa/verify').send({ challengeId: r.body.challengeId, code }).expect(401);
    expect(last.body.error.message).toMatch(/Too many attempts/);
    await http().post('/v1/auth/mfa/verify').send({ challengeId: 'made-up', code }).expect(401);
  });

  describe('password change and forced change', () => {
    it('invited members must change the temporary password before using admin routes', async () => {
      const owner = (await login(fx.users.OWNER.email, 'password123').expect(200)).body.accessToken;
      await http().post('/v1/admin/members').set('Authorization', `Bearer ${owner}`).send({ email: 'temp@example.com', name: 'Temp', role: 'MANAGER' }).expect(201);
      const mail = await ownerDb.simMessage.findFirstOrThrow({ where: { to: 'temp@example.com' } });
      const temp = /Temporary password: (\S+)/.exec(mail.body)![1]!;
      const s = await login('temp@example.com', temp).expect(200);
      expect(s.body.mustChangePassword).toBe(true);
      const tok = s.body.accessToken;
      const auth = { Authorization: `Bearer ${tok}` };

      const me = await http().get('/v1/auth/me').set(auth).expect(200);
      expect(me.body.mustChangePassword).toBe(true);
      expect(me.body.user.mustChangePassword).toBe(true);
      for (const path of ['/v1/admin/restaurant', '/v1/admin/bookings', '/v1/admin/guests', '/v1/admin/industry-templates', '/v1/admin/webhook-endpoints']) {
        const r = await http().get(path).set(auth).expect(403);
        expect(r.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      }
      // Policy: 10+ chars, different from current, not the email.
      expect((await http().post('/v1/auth/password').set(auth).send({ currentPassword: temp, newPassword: 'short' }).expect(400)).body.error.code).toBe('VALIDATION_ERROR');
      await http().post('/v1/auth/password').set(auth).send({ currentPassword: temp, newPassword: temp }).expect(400);
      await http().post('/v1/auth/password').set(auth).send({ currentPassword: temp, newPassword: 'temp@example.com' }).expect(400);
      expect((await http().post('/v1/auth/password').set(auth).send({ currentPassword: 'wrong-current', newPassword: 'a-brand-new-password' }).expect(422)).body.error.code).toBe('POLICY_VIOLATION');

      const ok = await http().post('/v1/auth/password').set(auth).send({ currentPassword: temp, newPassword: 'a-brand-new-password' }).expect(200);
      expect(ok.body).toMatchObject({ mustChangePassword: false, accessToken: expect.any(String) });
      const fresh = { Authorization: `Bearer ${ok.body.accessToken}` };
      await http().get('/v1/admin/restaurant').set(fresh).expect(200);
      expect((await http().get('/v1/auth/me').set(fresh).expect(200)).body.mustChangePassword).toBe(false);
      await login('temp@example.com', temp).expect(401);
      await login('temp@example.com', 'a-brand-new-password').expect(200);
      const audit = await ownerDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${fx.restaurant.id}, true)`;
        return tx.auditLog.findMany({ where: { action: 'user.password_changed' } });
      });
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain('a-brand-new-password');
    });

    it('a password change revokes sessions issued before it (stolen tokens stop working)', async () => {
      const email = fx.users.MANAGER.email;
      const old = (await login(email, 'password123').expect(200)).body.accessToken as string;
      await new Promise((r) => setTimeout(r, 1100)); // tokens carry second-precision iat
      const changed = await http().post('/v1/auth/password').set({ Authorization: `Bearer ${old}` }).send({ currentPassword: 'password123', newPassword: 'quiet lantern harbor' }).expect(200);
      await http().get('/v1/admin/restaurant').set({ Authorization: `Bearer ${old}` }).expect(401);
      await http().get('/v1/admin/restaurant').set({ Authorization: `Bearer ${changed.body.accessToken}` }).expect(200);
      const relogin = (await login(email, 'quiet lantern harbor').expect(200)).body.accessToken as string;
      await http().get('/v1/admin/restaurant').set({ Authorization: `Bearer ${relogin}` }).expect(200);
    });

    it('requires authentication', async () => {
      await http().post('/v1/auth/password').send({ currentPassword: 'a', newPassword: 'bbbbbbbbbbbb' }).expect(401);
    });
  });

  it('/v1/auth/me lists every membership with name, slug, role and industry (tenant switcher)', async () => {
    const other = await createRestaurant();
    await ownerDb.restaurant.update({ where: { id: other.restaurant.id }, data: { industry: 'salon' } });
    await ownerDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${other.restaurant.id}, true)`;
      await tx.membership.create({ data: { restaurantId: other.restaurant.id, userId: fx.users.OWNER.id, role: 'MANAGER' } });
    });
    const tok = (await login(fx.users.OWNER.email, 'password123').expect(200)).body.accessToken;
    const me = await http().get('/v1/auth/me').set('Authorization', `Bearer ${tok}`).expect(200);
    expect(me.body.memberships).toEqual([
      expect.objectContaining({ restaurantId: fx.restaurant.id, name: fx.restaurant.name, restaurantName: fx.restaurant.name, slug: fx.restaurant.slug, role: 'OWNER', industry: 'restaurant' }),
      expect.objectContaining({ restaurantId: other.restaurant.id, name: other.restaurant.name, slug: other.restaurant.slug, role: 'MANAGER', industry: 'salon' }),
    ]);
    // X-Restaurant-Id selects among them; a foreign id is refused.
    const r = await http().get('/v1/admin/restaurant').set('Authorization', `Bearer ${tok}`).set('X-Restaurant-Id', other.restaurant.id).expect(200);
    expect(r.body.industry).toBe('salon');
    const third = await createRestaurant();
    await http().get('/v1/admin/restaurant').set('Authorization', `Bearer ${tok}`).set('X-Restaurant-Id', third.restaurant.id).expect(403);
  });
});
