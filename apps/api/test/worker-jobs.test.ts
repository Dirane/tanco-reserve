import './helpers/env';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ownerDb, resetDb } from './helpers/db';
import { createRestaurant } from './helpers/fixtures';
import { PrismaService } from '../src/db/prisma.service';
import { encrypt } from '../src/common/crypto';
import { HoldExpiryService } from '../src/worker/hold-expiry.service';
import { OutboxRelayService } from '../src/worker/outbox-relay.service';
import { MaintenanceService } from '../src/worker/maintenance.service';
import { CalendarSyncService } from '../src/worker/calendar-sync.service';
import { PgBossService } from '../src/worker/pg-boss.service';
import { WorkerModule } from '../src/worker/worker.module';
import { WorkerRunner } from '../src/worker/worker.runner';
import { GoogleCalendarProvider } from '../src/integrations/calendar/google-calendar.provider';
import { IcsCalendarProvider } from '../src/integrations/calendar/ics-calendar.provider';
import { QUEUES, jobId } from '../src/worker/jobs';
import { asTenant, createReservation, emitEvent, MemoryQueue, sysDb } from './worker-helpers';

const prisma = new PrismaService();

describe('worker jobs', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.onModuleDestroy();
    await ownerDb.$disconnect();
    await sysDb.$disconnect();
  });

  describe('expire-holds', () => {
    const holds = new HoldExpiryService(prisma);

    it('expires past-due holds once, even with two concurrent runs, and frees their tables', async () => {
      const { restaurant } = await createRestaurant();
      const past = new Date(Date.now() - 60_000);
      const expiredIds: string[] = [];
      for (let i = 0; i < 6; i++) {
        const { reservation } = await createReservation(restaurant.id, { status: i % 2 ? 'PENDING_PAYMENT' : 'HELD', holdExpiresAt: past, guest: null });
        expiredIds.push(reservation.id);
      }
      const live = await createReservation(restaurant.id, { status: 'HELD', holdExpiresAt: new Date(Date.now() + 5 * 60_000), guest: null });
      const confirmed = await createReservation(restaurant.id, { status: 'CONFIRMED', holdExpiresAt: past, guest: null });
      // A deposit that was never paid.
      await asTenant(restaurant.id, (tx) =>
        tx.payment.create({ data: { restaurantId: restaurant.id, reservationId: expiredIds[1]!, provider: 'simulated', sessionId: 'cs_sim_exp', amountMinor: 6000, currency: 'USD' } }),
      );
      await ownerDb.simCheckoutSession.create({
        data: { id: 'cs_sim_exp', restaurantId: restaurant.id, amountMinor: 6000, currency: 'USD', description: 'Deposit', successUrl: 'x', cancelUrl: 'y', metadata: {} },
      });

      const [a, b] = await Promise.all([holds.run(), holds.run()]);
      const all = [...a, ...b].map((r) => r.id).sort();
      expect(all).toEqual([...expiredIds].sort()); // each exactly once across both runs
      expect(await holds.run()).toEqual([]); // idempotent

      const rows = await sysDb.reservation.findMany({ where: { id: { in: expiredIds } } });
      expect(rows.every((r) => r.status === 'EXPIRED' && r.version === 3 && r.holdToken === null)).toBe(true);
      const active = await sysDb.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM "TableAllocation" WHERE active AND "reservationId" = ANY(${expiredIds}::text[])`;
      expect(active[0]!.n).toBe(0);
      expect((await sysDb.reservation.findUniqueOrThrow({ where: { id: live.reservation.id } })).status).toBe('HELD');
      expect((await sysDb.reservation.findUniqueOrThrow({ where: { id: confirmed.reservation.id } })).status).toBe('CONFIRMED');

      expect((await sysDb.payment.findFirstOrThrow()).status).toBe('EXPIRED');
      expect((await ownerDb.simCheckoutSession.findUniqueOrThrow({ where: { id: 'cs_sim_exp' } })).status).toBe('EXPIRED');
      expect(await sysDb.auditLog.count({ where: { action: 'reservation.expired' } })).toBe(6);
      const events = await sysDb.outboxEvent.findMany({ where: { type: 'reservation.status_changed.v1' } });
      expect(events).toHaveLength(6);
      expect(events[0]!.payload).toMatchObject({ to: 'EXPIRED', version: 3 });
    });
  });

  describe('outbox relay', () => {
    it('two concurrent relays process each event exactly once (SKIP LOCKED)', async () => {
      const { restaurant } = await createRestaurant();
      for (let i = 0; i < 120; i++) await emitEvent(restaurant.id, 'reservation.status_changed.v1', { reservationId: `r${i}`, version: 1 });
      // A slow queue keeps each relay's transaction (and its row locks) open for a while.
      class SlowQueue extends MemoryQueue {
        async send(...args: Parameters<MemoryQueue['send']>) {
          await new Promise((r) => setTimeout(r, 2));
          return super.send(...args);
        }
      }
      const q1 = new SlowQueue();
      const q2 = new SlowQueue();
      const r1 = new OutboxRelayService(prisma, q1);
      const r2 = new OutboxRelayService(prisma, q2);
      const [n1, n2] = await Promise.all([r1.drain(), r2.drain()]);
      expect(n1 + n2).toBe(120);
      expect(n1).toBeGreaterThan(0);
      expect(n2).toBeGreaterThan(0);
      const ids = [...q1.jobs, ...q2.jobs].map((j) => j.data.id);
      expect(new Set(ids).size).toBe(120);
      expect(ids).toHaveLength(120);
      expect(q1.jobs[0]!.name).toBe(QUEUES.HANDLE_EVENT);
      expect(q1.jobs[0]!.opts.id).toBe(jobId('event', q1.jobs[0]!.data.id));
      expect(await sysDb.outboxEvent.count({ where: { processedAt: null } })).toBe(0);
      expect(await r1.relayOnce()).toBe(0);
    });
  });

  describe('cleanup-idempotency', () => {
    it('deletes keys older than 24 h only', async () => {
      const { restaurant } = await createRestaurant();
      await asTenant(restaurant.id, async (tx) => {
        const base = { restaurantId: restaurant.id, scope: 'booking', requestHash: 'h', statusCode: 201, responseBody: {} };
        await tx.idempotencyKey.create({ data: { ...base, key: 'old', createdAt: new Date(Date.now() - 25 * 3600_000) } });
        await tx.idempotencyKey.create({ data: { ...base, key: 'new', createdAt: new Date(Date.now() - 3600_000) } });
      });
      expect(await new MaintenanceService(prisma).cleanupIdempotencyKeys()).toBe(1);
      expect((await sysDb.idempotencyKey.findMany()).map((k) => k.key)).toEqual(['new']);
    });
  });

  describe('calendar sync', () => {
    it('ics mode is a no-op', async () => {
      const sync = new CalendarSyncService(prisma, new IcsCalendarProvider());
      expect(await sync.sync({ restaurantId: 'x', reservationId: 'y', action: 'push' })).toBe('noop');
    });

    it('google: push stores a CalendarEventLink, retries never duplicate, update and delete use the link', async () => {
      const { restaurant } = await createRestaurant();
      const { reservation } = await createReservation(restaurant.id);
      await asTenant(restaurant.id, (tx) =>
        tx.calendarConnection.create({
          data: { restaurantId: restaurant.id, provider: 'google', calendarId: 'cal@example.com', encryptedToken: encrypt(JSON.stringify({ access_token: 'at', refresh_token: 'rt' })) },
        }),
      );
      const created = new Set<string>();
      const api = {
        events: {
          insert: vi.fn(async ({ requestBody }: any) => {
            if (created.has(requestBody.id)) throw Object.assign(new Error('duplicate'), { code: 409 });
            created.add(requestBody.id);
            return { data: { id: requestBody.id } };
          }),
          update: vi.fn(async () => ({ data: {} })),
          delete: vi.fn(async () => ({ data: {} })),
        },
        freebusy: { query: vi.fn() },
      };
      const factory = vi.fn((_t: object, _on: unknown) => api as any);
      const sync = new CalendarSyncService(prisma, new GoogleCalendarProvider(prisma, factory));
      const job = { restaurantId: restaurant.id, reservationId: reservation.id, action: 'push' as const };

      // Two workers race on the same push.
      const out = await Promise.all([sync.sync(job), sync.sync(job)]);
      expect(out.sort()).toEqual(expect.arrayContaining(['pushed']));
      expect(created.size).toBe(1);
      expect((factory.mock.calls[0] as any[])[0]).toMatchObject({ access_token: 'at', refresh_token: 'rt' });
      expect(api.events.insert.mock.calls[0]![0]).toMatchObject({ calendarId: 'cal@example.com' });
      const links = await sysDb.calendarEventLink.findMany();
      expect(links).toHaveLength(1);
      expect(links[0]).toMatchObject({ reservationId: reservation.id, provider: 'google' });

      expect(await sync.sync(job)).toBe('updated'); // a retried push updates
      expect(await sync.sync({ ...job, action: 'update' })).toBe('updated');
      expect(await sync.sync({ ...job, action: 'delete' })).toBe('deleted');
      expect(api.events.delete).toHaveBeenCalledWith({ calendarId: 'cal@example.com', eventId: links[0]!.externalEventId });
      expect(await sysDb.calendarEventLink.count()).toBe(0);
      expect(await sync.sync({ ...job, action: 'delete' })).toBe('skipped');
      expect((await sysDb.calendarConnection.findFirstOrThrow()).lastSyncAt).not.toBeNull();
    });

    it('google without a connection: skipped, nothing stored', async () => {
      const { restaurant } = await createRestaurant();
      const { reservation } = await createReservation(restaurant.id);
      const factory = vi.fn();
      const sync = new CalendarSyncService(prisma, new GoogleCalendarProvider(prisma, factory));
      expect(await sync.sync({ restaurantId: restaurant.id, reservationId: reservation.id, action: 'push' })).toBe('skipped');
      expect(factory).not.toHaveBeenCalled();
    });
  });

  describe('pg-boss', () => {
    it('smoke: start, send, work, stop', async () => {
      const svc = new PgBossService();
      await svc.start();
      try {
        const got = new Promise<unknown>((resolve) => {
          void svc.boss.work(QUEUES.CLEANUP_IDEMPOTENCY, { pollingIntervalSeconds: 0.5 }, async ([job]) => resolve(job!.data));
        });
        const id = jobId('smoke', Date.now());
        expect(await svc.send(QUEUES.CLEANUP_IDEMPOTENCY, { hello: 'world' }, { id })).toBe(id);
        expect(await svc.send(QUEUES.CLEANUP_IDEMPOTENCY, { hello: 'again' }, { id })).toBeNull(); // same id = one job
        expect(await got).toEqual({ hello: 'world' });
        const q = await svc.boss.getQueue(QUEUES.SEND_NOTIFICATION);
        expect(q).toMatchObject({ retryLimit: 5, retryBackoff: true });
      } finally {
        await svc.stop();
      }
    });

    it('end to end: the real worker relays a confirmed event and sends the email', async () => {
      process.env.OUTBOX_RELAY_INTERVAL_MS = '200';
      process.env.WORKER_POLL_SECONDS = '0.5';
      const mod = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
      mod.useLogger(false);
      await mod.init();
      try {
        await mod.get(WorkerRunner).start();
        const { restaurant } = await createRestaurant();
        const { reservation, guest } = await createReservation(restaurant.id);
        await emitEvent(restaurant.id, 'reservation.confirmed.v1', { reservationId: reservation.id, version: reservation.version });
        let msgs: { to: string }[] = [];
        for (let i = 0; i < 60 && !msgs.length; i++) {
          await new Promise((r) => setTimeout(r, 250));
          msgs = await ownerDb.simMessage.findMany({ where: { channel: 'email' } });
        }
        expect(msgs.map((m) => m.to)).toEqual([guest!.email]);
      } finally {
        await mod.close();
      }
    });
  });
});
