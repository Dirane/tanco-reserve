/** Shared fixtures for the worker tests (not a test file itself). */
import './helpers/env';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { WorkerModule } from '../src/worker/worker.module';
import { PgBossService } from '../src/worker/pg-boss.service';
import { QUEUES, type JobQueue, type QueueName, type SendJobOptions } from '../src/worker/jobs';
import { EventHandlerService } from '../src/worker/event-handler.service';
import { NotificationService } from '../src/notifications/notification.service';
import { CalendarSyncService } from '../src/worker/calendar-sync.service';
import { EMAIL_SENDER, type EmailMessage, type EmailSender } from '../src/integrations/ports';
import { SimulatedEmailSender } from '../src/integrations/email/simulated-email.sender';
import { ownerDb } from './helpers/db';

/** In-memory stand-in for pg-boss: records jobs, drops duplicate ids like pg-boss does. */
export class MemoryQueue implements JobQueue {
  jobs: { name: QueueName; data: any; opts: SendJobOptions }[] = [];
  private ids = new Set<string>();
  async send(name: QueueName, data: object, opts: SendJobOptions = {}) {
    if (opts.id && this.ids.has(opts.id)) return null;
    if (opts.id) this.ids.add(opts.id);
    this.jobs.push({ name, data, opts });
    return opts.id ?? String(this.jobs.length);
  }
  async start() {}
  async stop() {}
  take(names?: QueueName[]) {
    const out = this.jobs.filter((j) => !names || names.includes(j.name));
    this.jobs = this.jobs.filter((j) => !out.includes(j));
    return out;
  }
}

/** Email sender that can be told to fail, delegating to the simulated one. */
export class FlakyEmailSender implements EmailSender {
  readonly name = 'simulated' as const;
  inner!: EmailSender;
  failWith: string | null = null;
  calls = 0;
  async send(msg: EmailMessage) {
    this.calls++;
    if (this.failWith) throw new Error(this.failWith);
    return this.inner.send(msg);
  }
}

export async function workerTestModule() {
  const queue = new MemoryQueue();
  const flaky = new FlakyEmailSender();
  const mod: TestingModule = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(PgBossService)
    .useValue(queue)
    .overrideProvider(EMAIL_SENDER)
    .useValue(flaky)
    .compile();
  mod.useLogger(false);
  await mod.init();
  flaky.inner = mod.get(SimulatedEmailSender);
  const events = mod.get(EventHandlerService);
  const notifications = mod.get(NotificationService);
  const calendar = mod.get(CalendarSyncService);

  /** Run queued jobs until none are left (reminders only when asked). */
  async function runQueued(opts: { reminders?: boolean } = {}) {
    const names: QueueName[] = [QUEUES.HANDLE_EVENT, QUEUES.SEND_NOTIFICATION, QUEUES.CALENDAR_SYNC];
    if (opts.reminders) names.push(QUEUES.SEND_REMINDER);
    for (let batch = queue.take(names); batch.length; batch = queue.take(names)) {
      for (const j of batch) {
        if (j.name === QUEUES.HANDLE_EVENT) await events.handle(j.data);
        else if (j.name === QUEUES.CALENDAR_SYNC) await calendar.sync(j.data);
        else await notifications.send(j.data);
      }
    }
  }
  return { mod, queue, flaky, events, notifications, calendar, runQueued };
}

/** Run fn as the owner with the tenant set (RLS is forced even for the owner). */
export async function asTenant<T>(rid: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${rid}, true)`;
    return fn(tx);
  });
}

export async function createReservation(
  rid: string,
  opts: {
    status?: 'HELD' | 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
    startAt?: Date;
    version?: number;
    holdExpiresAt?: Date | null;
    guest?: { name?: string; email?: string | null; phone?: string | null; smsConsent?: boolean } | null;
    allocate?: boolean;
  } = {},
) {
  const startAt = opts.startAt ?? new Date(Date.now() + 3 * 24 * 3600_000);
  const endAt = new Date(startAt.getTime() + 90 * 60_000);
  return asTenant(rid, async (tx) => {
    const g = opts.guest === null ? null : opts.guest ?? {};
    const guest = g
      ? await tx.guest.create({
          data: {
            restaurantId: rid,
            name: g.name ?? 'Ana Diner',
            email: g.email === undefined ? `ana-${randomBytes(3).toString('hex')}@example.com` : g.email,
            phone: g.phone === undefined ? '+13125550100' : g.phone,
            smsConsent: g.smsConsent ?? false,
          },
        })
      : null;
    const r = await tx.reservation.create({
      data: {
        restaurantId: rid,
        guestId: guest?.id,
        partySize: 4,
        startAt,
        endAt,
        status: opts.status ?? 'CONFIRMED',
        manageToken: randomBytes(16).toString('base64url'),
        holdToken: opts.status === 'HELD' || opts.status === 'PENDING_PAYMENT' ? randomBytes(16).toString('base64url') : null,
        holdExpiresAt: opts.holdExpiresAt ?? null,
        version: opts.version ?? 2,
      },
    });
    if (opts.allocate !== false) {
      const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "TableAllocation"`;
      const tables = await tx.diningTable.findMany({ where: { restaurantId: rid }, orderBy: { name: 'asc' } });
      const t = tables[n % tables.length]!;
      await tx.$executeRaw`
        INSERT INTO "TableAllocation" ("id","restaurantId","reservationId","tableId","period","active")
        VALUES (gen_random_uuid()::text, ${rid}, ${r.id}, ${t.id}, tstzrange(${startAt}::timestamptz, ${endAt}::timestamptz, '[)'), true)`;
    }
    return { reservation: r, guest };
  });
}

export async function emitEvent(rid: string, type: string, payload: Record<string, unknown>) {
  return asTenant(rid, (tx) => tx.outboxEvent.create({ data: { restaurantId: rid, type, payload: payload as Prisma.InputJsonValue } }));
}

/** BYPASSRLS connection (tanco_worker) for assertions across tenants. */
import { PrismaClient } from '@prisma/client';
export const sysDb = new PrismaClient({ datasourceUrl: process.env.SYSTEM_DATABASE_URL });
