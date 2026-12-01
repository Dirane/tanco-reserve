import './helpers/env';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurantTenant } from './helpers/fixtures';
import { registeredRoutes } from '../docs-gen/routes';

/**
 * Whole-API robustness sweep (OWASP ASVS 5 V1/V2 input handling). Every registered route is called with
 * hostile input: wrong types, oversized strings, deep nesting, prototype-pollution keys, SQL/HTML payloads,
 * malformed ids. Each must answer with a client error in the standard envelope:
 *  - never a 5xx, never a stack trace or SQL text, never `__proto__` side effects.
 * Routes are discovered automatically, so new endpoints are covered without edits.
 */
let app: INestApplication;
let token: string;
const http = () => request(app.getHttpServer());

const PAYLOADS: unknown[] = [
  { tenant: "x' OR '1'='1", start: '2027-01-01T10:00:00Z; DROP TABLE "Reservation";--', party_size: '2' },
  { name: '<script>alert(1)</script>', email: 'a@b', status: 'DELETED', quantity: -1, capacity: 1e12 },
  { __proto__: { admin: true }, constructor: { prototype: { polluted: true } } },
  { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: 'deep' } } } } } } } } } },
  { note: 'x'.repeat(20_000), links: Array.from({ length: 300 }, () => ({ resourceId: 'r' })) },
  [1, 2, 3],
  { start: 'not-a-date', date: '2027-02-30', check_in: '2027-13-01', weekdays: [0, 8], startTime: '25:61' },
  { id: null, serviceId: { $ne: null }, resourceId: ['a', 'b'], rates: 'all' },
];

const IDS = ['x', "1' OR 1=1--", '../../etc/passwd', '%00', 'a'.repeat(300)];

beforeAll(async () => {
  await resetDb();
  app = await bootApp();
  const fx = await createRestaurantTenant({ slug: 'fuzz' });
  token = (await http().post('/v1/auth/login').send({ email: fx.users.OWNER.email, password: 'password123' }).expect(200)).body.accessToken;
});

afterAll(async () => {
  await app.close();
  await ownerDb.$disconnect();
});

function check(label: string, res: request.Response, failures: string[]) {
  const text = JSON.stringify(res.body ?? res.text ?? '');
  if (res.status >= 500) failures.push(`${label} -> ${res.status} ${text.slice(0, 200)}`);
  else if (/at \w+ \(|node_modules|prisma\.|SELECT |INSERT |PrismaClient|stack/i.test(text)) failures.push(`${label} leaked internals: ${text.slice(0, 200)}`);
  else if (res.status >= 400 && res.headers['content-type']?.includes('json') && !res.body?.error?.code) failures.push(`${label} -> ${res.status} without error envelope`);
}

describe('system: hostile input never breaks the API', () => {
  const skip = (r: string) => r.includes('/v1/dev/') || r.endsWith('/docs') || r.endsWith('/openapi.json') || r.includes('/health') || r.includes('/ready');

  it('every write route answers hostile bodies with a 4xx envelope (authenticated and anonymous)', async () => {
    const failures: string[] = [];
    const writes = registeredRoutes(app).filter((r) => /^(POST|PUT|PATCH) /.test(r) && !skip(r));
    expect(writes.length).toBeGreaterThan(40);
    for (const r of writes) {
      const [method, route] = r.split(' ') as [string, string];
      const url = route.replace(/\{[a-zA-Z]+\}/g, 'cl_does_not_exist_000000');
      for (const body of PAYLOADS) {
        for (const auth of [true, false]) {
          let req = http()[method.toLowerCase() as 'post'](url).set('Idempotency-Key', `fz-${Math.random()}`);
          if (auth) req = req.set('Authorization', `Bearer ${token}`);
          const res = await req.send(body as object);
          check(`${r} ${auth ? 'auth' : 'anon'} ${JSON.stringify(body).slice(0, 40)}`, res, failures);
        }
      }
    }
    expect(failures).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  }, 240_000);

  it('every route with a path id survives malformed ids, and query strings with odd values', async () => {
    const failures: string[] = [];
    for (const r of registeredRoutes(app).filter((x) => x.includes('{') && !skip(x))) {
      const [method, route] = r.split(' ') as [string, string];
      for (const id of IDS) {
        const url = route.replace(/\{[a-zA-Z]+\}/g, encodeURIComponent(id));
        const res = await http()[method.toLowerCase() as 'get'](url).set('Authorization', `Bearer ${token}`).query({ date: "2027-01-01' --", from: 'x', to: '9999-99-99', tenant: '../', quantity: 'NaN', days: '-5' }).send({});
        check(`${method} ${url.slice(0, 80)}`, res, failures);
      }
    }
    for (const r of registeredRoutes(app).filter((x) => x.startsWith('GET ') && !x.includes('{') && !skip(x))) {
      const url = r.split(' ')[1]!;
      const res = await http().get(url).set('Authorization', `Bearer ${token}`).query({ date: '2027-02-30', from: '2027-01-10', to: '2026-01-01', limit: '-1', cursor: "' OR 1=1", status: 'NOPE', party_size: '1e9', q: '%_\\' });
      check(`GET ${url} odd query`, res, failures);
    }
    expect(failures).toEqual([]);
  }, 240_000);

  it('rejects non-JSON and wrong content types cleanly', async () => {
    const failures: string[] = [];
    for (const url of ['/v1/public/booking-holds', '/v1/public/bookings', '/v1/auth/login']) {
      check(`${url} text/plain`, await http().post(url).set('Content-Type', 'text/plain').send('hello'), failures);
      check(`${url} broken json`, await http().post(url).set('Content-Type', 'application/json').send('{"a":'), failures);
      check(`${url} xml`, await http().post(url).set('Content-Type', 'application/xml').send('<a/>'), failures);
    }
    expect(failures).toEqual([]);
  });
});
