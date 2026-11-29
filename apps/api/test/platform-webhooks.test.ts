import './helpers/env';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bootApp } from './helpers/app';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';
import { emitEvent, sysDb, workerTestModule } from './worker-helpers';
import { resetEnvCache } from '../src/config/env';
import { decrypt } from '../src/common/crypto';
import { OutboxRelayService } from '../src/worker/outbox-relay.service';
import { WebhookDeliveryService } from '../src/worker/webhook-delivery.service';
import { QUEUES } from '../src/worker/jobs';
import { checkWebhookUrl, computeSignature, guardedPost, isBlockedAddress, verifyTancoSignature } from '../src/platform/webhook-security';
import { WEBHOOK_BACKOFF_MS, WEBHOOK_MAX_ATTEMPTS } from '../src/platform/webhook-events';

interface Hit {
  headers: IncomingHttpHeaders;
  body: string;
  url: string;
}

/** Local receiver whose answers can be scripted (status codes in order; last one repeats). */
function receiver() {
  const hits: Hit[] = [];
  let script: (number | 'hang' | 'redirect')[] = [200];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ headers: req.headers, body, url: req.url ?? '' });
      const step = script.length > 1 ? script.shift()! : script[0]!;
      if (step === 'hang') return; // never answers
      if (step === 'redirect') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      res.writeHead(step, { 'Content-Type': 'text/plain' });
      res.end(step >= 300 ? 'x'.repeat(10_000) : 'ok');
    });
  });
  return {
    hits,
    server,
    set: (s: (number | 'hang' | 'redirect')[]) => (script = [...s]),
    start: () => new Promise<string>((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks`))),
    stop: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe('platform: outbound webhooks', () => {
  let app: INestApplication;
  let worker: Awaited<ReturnType<typeof workerTestModule>>;
  let relay: OutboxRelayService;
  let webhooks: WebhookDeliveryService;
  let fx: Awaited<ReturnType<typeof createRestaurant>>;
  let owner: string;
  const rx = receiver();
  let url: string;
  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const login = async (email: string) => (await http().post('/v1/auth/login').send({ email, password: 'password123' }).expect(200)).body.accessToken as string;
  const createEndpoint = (body: Record<string, unknown>, tok = owner) => http().post('/v1/admin/webhook-endpoints').set(auth(tok)).send(body);

  beforeAll(async () => {
    app = await bootApp();
    worker = await workerTestModule();
    relay = worker.mod.get(OutboxRelayService);
    webhooks = worker.mod.get(WebhookDeliveryService);
    url = await rx.start();
  });
  afterAll(async () => {
    await rx.stop();
    await worker.mod.close();
    await app.close();
    await ownerDb.$disconnect();
    await sysDb.$disconnect();
  });
  beforeEach(async () => {
    await resetDb();
    rx.hits.length = 0;
    rx.set([200]);
    worker.queue.jobs = [];
    fx = await createRestaurant();
    owner = await login(fx.users.OWNER.email);
  });
  afterEach(() => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE;
    resetEnvCache();
  });

  describe('admin CRUD', () => {
    it('create returns the secret once; it is stored encrypted; list/get never show it; rotate issues a new one', async () => {
      const c = await createEndpoint({ url, description: 'CRM sync', events: ['reservation.confirmed.v1', 'reservation.cancelled.v1'] }).expect(201);
      expect(c.body).toMatchObject({ id: expect.any(String), url, description: 'CRM sync', events: ['reservation.confirmed.v1', 'reservation.cancelled.v1'], active: true });
      expect(c.body.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
      const row = await sysDb.webhookEndpoint.findUniqueOrThrow({ where: { id: c.body.id } });
      expect(row.secretEnc).not.toContain(c.body.secret);
      expect(decrypt(row.secretEnc)).toBe(c.body.secret);

      const list = await http().get('/v1/admin/webhook-endpoints').set(auth(owner)).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(JSON.stringify(list.body)).not.toContain('whsec_');
      expect(list.body.items[0].secret).toBeUndefined();
      const one = await http().get(`/v1/admin/webhook-endpoints/${c.body.id}`).set(auth(owner)).expect(200);
      expect(one.body.secret).toBeUndefined();

      const rot = await http().post(`/v1/admin/webhook-endpoints/${c.body.id}/rotate-secret`).set(auth(owner)).expect(200);
      expect(rot.body.secret).toMatch(/^whsec_/);
      expect(rot.body.secret).not.toBe(c.body.secret);
      expect(decrypt((await sysDb.webhookEndpoint.findUniqueOrThrow({ where: { id: c.body.id } })).secretEnc)).toBe(rot.body.secret);

      const p = await http().patch(`/v1/admin/webhook-endpoints/${c.body.id}`).set(auth(owner)).send({ events: ['*'], active: false, description: null }).expect(200);
      expect(p.body).toMatchObject({ events: ['*'], active: false, description: null });

      const audits = await sysDb.auditLog.findMany({ where: { restaurantId: fx.restaurant.id, entity: 'WebhookEndpoint' } });
      expect(audits.map((a) => a.action).sort()).toEqual(['webhook_endpoint.created', 'webhook_endpoint.secret_rotated', 'webhook_endpoint.updated']);
      expect(JSON.stringify(audits)).not.toContain('whsec_');

      await http().delete(`/v1/admin/webhook-endpoints/${c.body.id}`).set(auth(owner)).expect(204);
      await http().get(`/v1/admin/webhook-endpoints/${c.body.id}`).set(auth(owner)).expect(404);
    });

    it('roles, validation and tenant isolation', async () => {
      await createEndpoint({ url }, await login(fx.users.MANAGER.email)).expect(201);
      await createEndpoint({ url }, await login(fx.users.HOST.email)).expect(403);
      await http().get('/v1/admin/webhook-endpoints').set(auth(await login(fx.users.HOST.email))).expect(403);
      await createEndpoint({ url: 'not a url' }).expect(400);
      await createEndpoint({ url, events: ['made.up.v1'] }).expect(400);
      await createEndpoint({ url, events: [] }).expect(400);
      expect((await createEndpoint({ url: 'ftp://example.com/x' }).expect(422)).body.error.message).toMatch(/http and https/);
      await createEndpoint({ url: 'https://user:pw@example.com/x' }).expect(422);

      const mine = await createEndpoint({ url }).expect(201);
      const other = await createRestaurant();
      const otherOwner = await login(other.users.OWNER.email);
      await http().get(`/v1/admin/webhook-endpoints/${mine.body.id}`).set(auth(otherOwner)).expect(404);
      await http().patch(`/v1/admin/webhook-endpoints/${mine.body.id}`).set(auth(otherOwner)).send({ active: false }).expect(404);
      await http().delete(`/v1/admin/webhook-endpoints/${mine.body.id}`).set(auth(otherOwner)).expect(404);
      await http().post(`/v1/admin/webhook-endpoints/${mine.body.id}/test`).set(auth(otherOwner)).expect(404);
      await http().get(`/v1/admin/webhook-endpoints/${mine.body.id}/deliveries`).set(auth(otherOwner)).expect(404);
      expect((await http().get('/v1/admin/webhook-endpoints').set(auth(otherOwner)).expect(200)).body.items).toEqual([]);
      const types = await http().get('/v1/admin/webhook-event-types').set(auth(owner)).expect(200);
      expect(types.body.items).toContain('reservation.confirmed.v1');
      expect(types.body.items).not.toContain('auth.mfa_code.v1');
    });
  });

  describe('fan-out and delivery', () => {
    it('relay fans out to subscribed active endpoints only, idempotently; deliveries are signed and verifiable', async () => {
      const all = await createEndpoint({ url, events: ['*'] }).expect(201);
      const confirmedOnly = await createEndpoint({ url: `${url}?b`, events: ['reservation.confirmed.v1'] }).expect(201);
      await createEndpoint({ url: `${url}?c`, events: ['reservation.cancelled.v1'] }).expect(201);
      const off = await createEndpoint({ url: `${url}?d` }).expect(201);
      await http().patch(`/v1/admin/webhook-endpoints/${off.body.id}`).set(auth(owner)).send({ active: false }).expect(200);
      const other = await createRestaurant();
      await createEndpoint({ url: `${url}?other` }, await login(other.users.OWNER.email)).expect(201);

      const ev = await emitEvent(fx.restaurant.id, 'reservation.confirmed.v1', { reservationId: 'cres_abc123xyz', from: 'HELD', to: 'CONFIRMED', version: 2 });
      await emitEvent(fx.restaurant.id, 'auth.mfa_code.v1', { userId: 'u1' }); // internal: never leaves
      expect(await relay.drain()).toBe(2);
      const ds = await sysDb.webhookDelivery.findMany({ orderBy: { createdAt: 'asc' } });
      expect(ds.map((d) => d.endpointId).sort()).toEqual([all.body.id, confirmedOnly.body.id].sort());
      expect(ds.every((d) => d.status === 'PENDING' && d.eventId === ev.id && d.restaurantId === fx.restaurant.id)).toBe(true);
      const jobs = worker.queue.jobs.filter((j) => j.name === QUEUES.WEBHOOK_DELIVER);
      expect(jobs.map((j) => j.data.deliveryId).sort()).toEqual(ds.map((d) => d.id).sort());

      // Re-relaying the same event (at-least-once) creates no duplicates.
      await sysDb.outboxEvent.updateMany({ data: { processedAt: null } });
      await relay.drain();
      expect(await sysDb.webhookDelivery.count()).toBe(2);
      // enqueueDue re-sends the same deterministic job ids -> no new jobs.
      const before = worker.queue.jobs.length;
      expect(await webhooks.enqueueDue()).toBe(2);
      expect(worker.queue.jobs.length).toBe(before);

      const d = ds.find((x) => x.endpointId === all.body.id)!;
      expect(await webhooks.deliver(d.id)).toBe('succeeded');
      const hit = rx.hits.at(-1)!;
      const body = JSON.parse(hit.body);
      expect(body).toEqual({
        id: ev.id,
        type: 'reservation.confirmed.v1',
        occurred_at: ev.createdAt.toISOString(),
        tenant_id: fx.restaurant.id,
        data: { reservation_id: 'cres_abc123xyz', from: 'HELD', to: 'CONFIRMED', version: 2, reference: 'TR-123XYZ', status: 'CONFIRMED' },
      });
      expect(hit.headers['content-type']).toBe('application/json');
      expect(hit.headers['x-tanco-event-id']).toBe(ev.id);
      const ts = hit.headers['x-tanco-timestamp'] as string;
      expect(Math.abs(Number(ts) - Date.now() / 1000)).toBeLessThan(5);
      expect(hit.headers['x-tanco-signature']).toBe(`v1=${computeSignature(all.body.secret, ts, hit.body)}`);
      expect(verifyTancoSignature(all.body.secret, ts, hit.body, hit.headers['x-tanco-signature'] as string)).toBe(true);
      expect(verifyTancoSignature(confirmedOnly.body.secret, ts, hit.body, hit.headers['x-tanco-signature'] as string)).toBe(false);
      expect(await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({ status: 'SUCCEEDED', attempts: 1, lastStatusCode: 200, nextAttemptAt: null });
      // Delivered rows are not attempted again.
      expect(await webhooks.deliver(d.id)).toBe('skipped');
    });

    it('retries with exponential backoff, then succeeds; after 8 failures the delivery is DEAD; replay sends it again', async () => {
      const e = await createEndpoint({ url }).expect(201);
      await emitEvent(fx.restaurant.id, 'reservation.cancelled.v1', { reservationId: 'r1', version: 3 });
      await relay.drain();
      const d0 = await sysDb.webhookDelivery.findFirstOrThrow();
      rx.set([500, 503, 200]);
      let now = new Date();
      expect(await webhooks.deliver(d0.id, now)).toBe('failed');
      let d = await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: d0.id } });
      expect(d).toMatchObject({ status: 'FAILED', attempts: 1, lastStatusCode: 500 });
      expect(d.lastError).toMatch(/^HTTP 500/);
      expect(d.lastError!.length).toBeLessThanOrEqual(500); // response body is capped
      expect(d.nextAttemptAt!.getTime()).toBe(now.getTime() + WEBHOOK_BACKOFF_MS[0]!);
      // Not due yet: not attempted, not enqueued.
      expect(await webhooks.deliver(d0.id, new Date(now.getTime() + 30_000))).toBe('skipped');
      expect(await webhooks.enqueueDue(new Date(now.getTime() + 30_000))).toBe(0);
      expect(await webhooks.enqueueDue(new Date(now.getTime() + WEBHOOK_BACKOFF_MS[0]!))).toBe(1);

      now = new Date(now.getTime() + WEBHOOK_BACKOFF_MS[0]!);
      expect(await webhooks.deliver(d0.id, now)).toBe('failed');
      d = await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: d0.id } });
      expect(d).toMatchObject({ attempts: 2, lastStatusCode: 503 });
      expect(d.nextAttemptAt!.getTime()).toBe(now.getTime() + WEBHOOK_BACKOFF_MS[1]!);
      now = new Date(now.getTime() + WEBHOOK_BACKOFF_MS[1]!);
      expect(await webhooks.deliver(d0.id, now)).toBe('succeeded');
      expect(await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: d0.id } })).toMatchObject({ status: 'SUCCEEDED', attempts: 3, lastError: null });
      // The same event id and body every attempt (receivers de-duplicate on X-Tanco-Event-ID).
      expect(new Set(rx.hits.map((h) => h.headers['x-tanco-event-id'])).size).toBe(1);
      expect(new Set(rx.hits.map((h) => h.body)).size).toBe(1);

      // Always failing -> DEAD after WEBHOOK_MAX_ATTEMPTS.
      await emitEvent(fx.restaurant.id, 'reservation.cancelled.v1', { reservationId: 'r2', version: 3 });
      await relay.drain();
      const dead = await sysDb.webhookDelivery.findFirstOrThrow({ where: { status: 'PENDING' } });
      rx.set([500]);
      now = new Date();
      const outcomes: string[] = [];
      for (let i = 0; i < WEBHOOK_MAX_ATTEMPTS + 1; i++) {
        outcomes.push(await webhooks.deliver(dead.id, now));
        now = new Date(now.getTime() + 25 * 3600_000);
      }
      expect(outcomes).toEqual([...Array(WEBHOOK_MAX_ATTEMPTS - 1).fill('failed'), 'dead', 'skipped']);
      expect(await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: dead.id } })).toMatchObject({ status: 'DEAD', attempts: 8, nextAttemptAt: null });

      // Admin view + replay.
      const list = await http().get(`/v1/admin/webhook-endpoints/${e.body.id}/deliveries?status=DEAD`).set(auth(owner)).expect(200);
      expect(list.body.items).toEqual([expect.objectContaining({ id: dead.id, status: 'DEAD', attempts: 8, nextAttemptAt: null, eventType: 'reservation.cancelled.v1' })]);
      const rep = await http().post(`/v1/admin/webhook-deliveries/${dead.id}/replay`).set(auth(owner)).expect(202);
      expect(rep.body).toMatchObject({ status: 'PENDING', attempts: 0 });
      rx.set([200]);
      expect(await webhooks.enqueueDue()).toBe(1);
      expect(await webhooks.deliver(dead.id)).toBe('succeeded');
      const detail = await http().get(`/v1/admin/webhook-deliveries/${dead.id}`).set(auth(owner)).expect(200);
      expect(detail.body).toMatchObject({ status: 'SUCCEEDED', attempts: 1, payload: { type: 'reservation.cancelled.v1' } });
      const other = await createRestaurant();
      await http().post(`/v1/admin/webhook-deliveries/${dead.id}/replay`).set(auth(await login(other.users.OWNER.email))).expect(404);
    });

    it('redirects are not followed, timeouts fail, disabled endpoints go DEAD', async () => {
      const e = await createEndpoint({ url }).expect(201);
      await emitEvent(fx.restaurant.id, 'reservation.confirmed.v1', { reservationId: 'r1', version: 2 });
      await relay.drain();
      const d = await sysDb.webhookDelivery.findFirstOrThrow();
      rx.set(['redirect']);
      expect(await webhooks.deliver(d.id)).toBe('failed');
      expect(rx.hits).toHaveLength(1);
      expect((await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } })).lastError).toMatch(/^HTTP 302/);

      rx.set(['hang']);
      await expect(guardedPost(url, '{}', {}, { timeoutMs: 300 })).rejects.toThrow(/Timed out/);
      rx.set([200]);

      await http().patch(`/v1/admin/webhook-endpoints/${e.body.id}`).set(auth(owner)).send({ active: false }).expect(200);
      expect(await webhooks.deliver(d.id, new Date(Date.now() + 3600_000))).toBe('dead');
      await http().post(`/v1/admin/webhook-deliveries/${d.id}/replay`).set(auth(owner)).expect(422);
    });

    it('test event + cursor pagination of deliveries', async () => {
      const e = await createEndpoint({ url }).expect(201);
      const t = await http().post(`/v1/admin/webhook-endpoints/${e.body.id}/test`).set(auth(owner)).expect(202);
      expect(t.body).toMatchObject({ eventType: 'webhook.test.v1', status: 'PENDING', payload: { type: 'webhook.test.v1', tenant_id: fx.restaurant.id, data: { endpoint_id: e.body.id } } });
      expect(await webhooks.enqueueDue()).toBe(1);
      const job = worker.queue.jobs.find((j) => j.name === QUEUES.WEBHOOK_DELIVER)!;
      expect(await webhooks.deliver(job.data.deliveryId)).toBe('succeeded');
      expect(JSON.parse(rx.hits.at(-1)!.body).type).toBe('webhook.test.v1');

      for (let i = 0; i < 4; i++) await http().post(`/v1/admin/webhook-endpoints/${e.body.id}/test`).set(auth(owner)).expect(202);
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const q: string = cursor ? `?limit=2&cursor=${cursor}` : '?limit=2';
        const page = await http().get(`/v1/admin/webhook-endpoints/${e.body.id}/deliveries${q}`).set(auth(owner)).expect(200);
        seen.push(...page.body.items.map((x: { id: string }) => x.id));
        cursor = page.body.nextCursor;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(5);
      await http().get(`/v1/admin/webhook-endpoints/${e.body.id}/deliveries?cursor=nope`).set(auth(owner)).expect(400);
      await http().get(`/v1/admin/webhook-endpoints/${e.body.id}/deliveries?limit=1000`).set(auth(owner)).expect(400);
    });

    it('dev webhook sink records deliveries in the Dev Inbox with the signature check result', async () => {
      await new Promise<void>((r) => app.getHttpServer().listen(0, '127.0.0.1', () => r()));
      const port = (app.getHttpServer().address() as AddressInfo).port;
      try {
        const e = await createEndpoint({ url: `http://127.0.0.1:${port}/v1/dev/webhook-sink` }).expect(201);
        const t = await http().post(`/v1/admin/webhook-endpoints/${e.body.id}/test`).set(auth(owner)).expect(202);
        expect(await webhooks.deliver(t.body.id)).toBe('succeeded');
        const inbox = await http().get('/v1/dev/inbox?channel=webhook').expect(200);
        expect(inbox.body.items).toHaveLength(1);
        expect(inbox.body.items[0]).toMatchObject({ channel: 'webhook', to: 'webhook-sink', status: 'DELIVERED', subject: expect.stringContaining('webhook.test.v1') });
        expect(JSON.parse(inbox.body.items[0].body).id).toBe(t.body.eventId);
        const row = await sysDb.simMessage.findFirstOrThrow({ where: { channel: 'webhook' } });
        expect(row.meta).toMatchObject({ signatureValid: true, eventId: t.body.eventId });
        // A forged call is recorded as invalid.
        const forged = await http().post('/v1/dev/webhook-sink').set('X-Tanco-Event-ID', t.body.eventId).set('X-Tanco-Timestamp', String(Math.floor(Date.now() / 1000))).set('X-Tanco-Signature', 'v1=00').send({ type: 'x' }).expect(200);
        expect(forged.body.signature_valid).toBe(false);
        // The combined inbox listing includes webhooks next to email/SMS.
        expect((await http().get('/v1/dev/inbox').expect(200)).body.items.some((i: { channel: string }) => i.channel === 'webhook')).toBe(true);
      } finally {
        await new Promise<void>((r) => app.getHttpServer().close(() => r()));
      }
    });
  });

  describe('SSRF guard', () => {
    it('refuses private, loopback, link-local, metadata and localhost targets when WEBHOOK_ALLOW_PRIVATE=false', async () => {
      process.env.WEBHOOK_ALLOW_PRIVATE = 'false';
      resetEnvCache();
      for (const bad of [
        'http://127.0.0.1:8080/x',
        'http://10.1.2.3/x',
        'http://172.16.0.9/x',
        'http://192.168.1.1/x',
        'http://169.254.169.254/latest/meta-data/',
        'http://100.64.0.1/x',
        'http://0.0.0.0/x',
        'http://localhost:3001/x',
        'http://api.localhost/x',
        'http://[::1]/x',
        'http://[::ffff:127.0.0.1]/x',
        'http://[fd00:ec2::254]/x',
        'http://2130706433/x', // 127.0.0.1 as an integer
        'http://0x7f.1/x',
      ]) {
        const r = await createEndpoint({ url: bad });
        expect(r.status, bad).toBe(422);
        expect(r.body.error.message).toMatch(/refused/);
      }
      expect(await sysDb.webhookEndpoint.count()).toBe(0);
    });

    it('re-checks at delivery time (an endpoint created while allowed is refused later, nothing is sent)', async () => {
      const e = await createEndpoint({ url }).expect(201);
      await emitEvent(fx.restaurant.id, 'reservation.confirmed.v1', { reservationId: 'r1', version: 2 });
      await relay.drain();
      process.env.WEBHOOK_ALLOW_PRIVATE = 'false';
      resetEnvCache();
      const d = await sysDb.webhookDelivery.findFirstOrThrow({ where: { endpointId: e.body.id } });
      expect(await webhooks.deliver(d.id)).toBe('failed');
      expect(rx.hits).toHaveLength(0);
      expect((await sysDb.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } })).lastError).toMatch(/Private or local/);
      await expect(guardedPost('http://localhost:1/x', '{}', {})).rejects.toThrow(/Private or local/);
    });

    it('address classification and https-only policy', () => {
      for (const ip of ['127.0.0.1', '10.0.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.127.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'not-an-ip'])
        expect(isBlockedAddress(ip), ip).toBe(true);
      for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) expect(isBlockedAddress(ip), ip).toBe(false);
      const prod = { allowPrivate: false, requireHttps: true };
      expect(() => checkWebhookUrl('http://example.com/x', prod)).toThrow(/https/);
      expect(checkWebhookUrl('https://example.com/x', prod).hostname).toBe('example.com');
      expect(() => checkWebhookUrl('javascript:alert(1)', prod)).toThrow();
      expect(() => checkWebhookUrl('file:///etc/passwd', { allowPrivate: true, requireHttps: false })).toThrow(/http and https/);
    });
  });

  describe('verifyTancoSignature (receiver helper)', () => {
    const secret = 'whsec_' + 'ab'.repeat(32);
    const body = JSON.stringify({ id: 'evt_1', type: 'reservation.confirmed.v1' });
    const now = Date.now();
    const ts = Math.floor(now / 1000);
    const header = `v1=${computeSignature(secret, ts, body)}`;

    it('accepts a valid signature (string or Buffer body, several v1 entries)', () => {
      expect(verifyTancoSignature(secret, String(ts), body, header, 300, now)).toBe(true);
      expect(verifyTancoSignature(secret, ts, Buffer.from(body), header, 300, now)).toBe(true);
      expect(verifyTancoSignature(secret, ts, body, `v1=deadbeef, ${header}`, 300, now)).toBe(true);
    });

    it('rejects tampering, wrong secret, missing header and malformed timestamps', () => {
      expect(verifyTancoSignature(secret, ts, body.replace('evt_1', 'evt_2'), header, 300, now)).toBe(false);
      expect(verifyTancoSignature('whsec_other', ts, body, header, 300, now)).toBe(false);
      expect(verifyTancoSignature(secret, ts, body, undefined, 300, now)).toBe(false);
      expect(verifyTancoSignature(secret, ts, body, 'v0=abc', 300, now)).toBe(false);
      expect(verifyTancoSignature(secret, `${ts}abc`, body, header, 300, now)).toBe(false);
      expect(verifyTancoSignature(secret, '', body, header, 300, now)).toBe(false);
    });

    it('replay guard: an old (or far-future) timestamp fails, and a captured signature does not fit a new timestamp', () => {
      expect(verifyTancoSignature(secret, ts, body, header, 300, now + 301_000)).toBe(false);
      expect(verifyTancoSignature(secret, ts, body, header, 300, now - 301_000)).toBe(false);
      expect(verifyTancoSignature(secret, ts, body, header, 300, now + 299_000)).toBe(true);
      expect(verifyTancoSignature(secret, ts + 600, body, header, 300, now + 600_000)).toBe(false);
    });
  });
});
