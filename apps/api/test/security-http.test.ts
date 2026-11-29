import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant, localDate } from './helpers/fixtures';
import { invalidateEmbedOrigins } from '../src/platform/origin-cache';

/** HTTP-layer security: CORS, headers, body limits, error envelope (docs/modules/12-platform-and-security.md). */
describe('security: HTTP layer', () => {
  let app: INestApplication;
  let fx: Awaited<ReturnType<typeof createRestaurant>>;
  let token: string;
  const http = () => request(app.getHttpServer());
  const EMBED = 'https://www.tenant-site.example';
  const EVIL = 'https://evil.example';

  beforeAll(async () => (app = await bootApp()));
  afterAll(async () => {
    await app.close();
    await ownerDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    fx = await createRestaurant();
    await ownerDb.restaurant.update({ where: { id: fx.restaurant.id }, data: { allowedOrigins: [EMBED] } });
    invalidateEmbedOrigins();
    token = (await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200)).body.accessToken;
  });

  describe('CORS', () => {
    it('first-party origin gets ACAO with credentials on admin and public routes', async () => {
      const a = await http().get('/v1/admin/restaurant').set('Origin', 'http://localhost:3000').set('Authorization', `Bearer ${token}`).expect(200);
      expect(a.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      expect(a.headers['access-control-allow-credentials']).toBe('true');
      const p = await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).set('Origin', 'http://localhost:3000').expect(200);
      expect(p.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    });

    it('an origin in no allowlist gets no ACAO header anywhere', async () => {
      const p = await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).set('Origin', EVIL);
      expect(p.headers['access-control-allow-origin']).toBeUndefined();
      const pre = await http().options('/v1/public/booking-holds').set('Origin', EVIL).set('Access-Control-Request-Method', 'POST');
      expect(pre.headers['access-control-allow-origin']).toBeUndefined();
      const a = await http().get('/v1/admin/restaurant').set('Origin', EVIL).set('Authorization', `Bearer ${token}`);
      expect(a.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('an allowlisted embed origin gets ACAO on /v1/public only, never with credentials, never on admin/auth', async () => {
      const pre = await http()
        .options('/v1/public/booking-holds')
        .set('Origin', EMBED)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type,idempotency-key,x-tanco-public-key');
      expect(pre.status).toBe(204);
      expect(pre.headers['access-control-allow-origin']).toBe(EMBED);
      expect(pre.headers['access-control-allow-credentials']).toBeUndefined();
      expect(pre.headers['access-control-allow-headers']).toMatch(/Idempotency-Key/i);

      const get = await http().get(`/v1/public/availability?tenant=${fx.restaurant.slug}&date=${localDate(3)}&party_size=2`).set('Origin', EMBED);
      expect(get.headers['access-control-allow-origin']).toBe(EMBED);
      expect(get.headers['access-control-allow-credentials']).toBeUndefined();

      const adm = await http().get('/v1/admin/restaurant').set('Origin', EMBED).set('Authorization', `Bearer ${token}`);
      expect(adm.headers['access-control-allow-origin']).toBeUndefined();
      const preAdm = await http().options('/v1/admin/bookings').set('Origin', EMBED).set('Access-Control-Request-Method', 'POST');
      expect(preAdm.headers['access-control-allow-origin']).toBeUndefined();
      const auth = await http().post('/v1/auth/login').set('Origin', EMBED).send({ email: 'x@example.com', password: 'nope' });
      expect(auth.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('literal "null" origins (sandboxed iframes, file://) are refused', async () => {
      await ownerDb.restaurant.update({ where: { id: fx.restaurant.id }, data: { allowedOrigins: [EMBED, 'null'] } });
      invalidateEmbedOrigins();
      const r = await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).set('Origin', 'null');
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('widget origin changes through the admin API take effect immediately', async () => {
      const NEW = 'https://new-site.example';
      expect((await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).set('Origin', NEW)).headers['access-control-allow-origin']).toBeUndefined();
      await http().put('/v1/admin/widget').set('Authorization', `Bearer ${token}`).send({ allowedOrigins: [NEW], accentColor: '#112233' }).expect(200);
      expect((await http().get(`/v1/public/tenants/${fx.restaurant.slug}/catalog`).set('Origin', NEW)).headers['access-control-allow-origin']).toBe(NEW);
    });
  });

  it('security headers: nosniff, frame deny, CSP none, no referrer, no x-powered-by, no HSTS outside production', async () => {
    for (const path of ['/health', `/v1/public/tenants/${fx.restaurant.slug}/catalog`, '/v1/nope']) {
      const r = await http().get(path);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['x-powered-by']).toBeUndefined();
      expect(r.headers['strict-transport-security']).toBeUndefined();
      expect(r.headers['x-request-id']).toBeTruthy();
    }
  });

  it('oversized JSON body -> 413 envelope', async () => {
    const big = { email: 'a@example.com', password: 'x'.repeat(150 * 1024) };
    const r = await http().post('/v1/auth/login').send(big).expect(413);
    expect(r.body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Request body is too large' });
    expect(r.body.error.request_id).toBeTruthy();
  });

  it('malformed JSON -> 400 envelope without stack trace', async () => {
    const r = await http().post('/v1/public/booking-holds').set('Content-Type', 'application/json').send('{"tenant": "x", ').expect(400);
    expect(r.body).toEqual({ error: { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON', request_id: expect.any(String) } });
    expect(JSON.stringify(r.body)).not.toMatch(/at |\.ts:|node_modules|SyntaxError/);
  });

  it('unknown route -> 404 envelope', async () => {
    const r = await http().get('/v1/does-not-exist').expect(404);
    expect(r.body.error).toMatchObject({ code: 'NOT_FOUND', request_id: expect.any(String) });
    expect(r.headers['content-type']).toMatch(/application\/json/);
  });

  it('SQL-injection-looking input is just validation / not found, never a 500', async () => {
    const evil = ["' OR 1=1 --", "1; DROP TABLE \"Reservation\"; --", "x' UNION SELECT * FROM \"User\" --", '%00', '../../etc/passwd'];
    for (const s of evil) {
      const q = encodeURIComponent(s);
      const a = await http().get(`/v1/public/availability?tenant=${q}&date=${q}&party_size=${q}`);
      expect([400, 404]).toContain(a.status);
      expect(a.body.error.code).toMatch(/VALIDATION_ERROR|NOT_FOUND/);
      const c = await http().get(`/v1/public/tenants/${q}/catalog`);
      expect([400, 404]).toContain(c.status);
      const g = await http().get(`/v1/admin/guests?search=${q}`).set('Authorization', `Bearer ${token}`).expect(200);
      expect(g.body.items).toEqual([]);
      const b = await http().get(`/v1/admin/bookings?date=${q}`).set('Authorization', `Bearer ${token}`);
      expect(b.status).toBe(400);
      const m = await http().get(`/v1/public/bookings/${q}`);
      expect([400, 404]).toContain(m.status);
    }
    expect(await ownerDb.reservation.count()).toBe(0);
    expect(await ownerDb.user.count()).toBe(3);
  });

  it('error responses never include stack traces or internals', async () => {
    const r = await http().get('/v1/admin/restaurant').set('Authorization', 'Bearer not.a.jwt').expect(401);
    expect(Object.keys(r.body.error).sort()).toEqual(['code', 'message', 'request_id']);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|\.ts:\d+/);
  });
});
