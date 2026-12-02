import { Injectable, Logger, OnApplicationShutdown, Inject } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { NotificationService } from '../notifications/notification.service';
import type { NotificationJob } from '../notifications/types';
import { CalendarSyncService } from './calendar-sync.service';
import { EventHandlerService } from './event-handler.service';
import { HoldExpiryService } from './hold-expiry.service';
import { QUEUES, SCHEDULES, type CalendarSyncJob, type OutboxEventJob, type QueueName } from './jobs';
import { MaintenanceService } from './maintenance.service';
import { OutboxRelayService } from './outbox-relay.service';
import { PgBossService } from './pg-boss.service';
import { WebhookDeliveryService, type WebhookDeliverJob } from './webhook-delivery.service';
import { BillingService } from '../billing/billing.service';
import { RemindersService } from '../control-plane/reminders.service';

/** Relay poll interval (OUTBOX_RELAY_INTERVAL_MS, default 2000) and pg-boss poll (WORKER_POLL_SECONDS, default 2). */
const relayIntervalMs = () => Number(process.env.OUTBOX_RELAY_INTERVAL_MS || 2000);
const pollSeconds = () => Number(process.env.WORKER_POLL_SECONDS || 2);

/**
 * Wires the plain services to pg-boss: registers a worker per queue, the cron schedules,
 * and the outbox relay loop. Only main.worker.ts calls start(); tests call the services directly.
 */
@Injectable()
export class WorkerRunner implements OnApplicationShutdown {
  private readonly log = new Logger('Worker');
  private relayTimer?: NodeJS.Timeout;
  private relaying = false;

  constructor(
    @Inject(PgBossService) private readonly pgboss: PgBossService,
    @Inject(OutboxRelayService) private readonly relay: OutboxRelayService,
    @Inject(EventHandlerService) private readonly events: EventHandlerService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(CalendarSyncService) private readonly calendar: CalendarSyncService,
    @Inject(HoldExpiryService) private readonly holds: HoldExpiryService,
    @Inject(MaintenanceService) private readonly maintenance: MaintenanceService,
    @Inject(WebhookDeliveryService) private readonly webhooks: WebhookDeliveryService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(RemindersService) private readonly reminders: RemindersService,
  ) {}

  async start() {
    await this.pgboss.start();
    const boss = this.pgboss.boss;
    const work = async <T>(name: QueueName, fn: (data: T) => Promise<unknown>) => {
      await boss.work<T>(name, { batchSize: 1, pollingIntervalSeconds: pollSeconds() }, async (jobs: PgBoss.Job<T>[]) => {
        for (const job of jobs) await fn(job.data);
      });
    };
    await work<OutboxEventJob>(QUEUES.HANDLE_EVENT, (e) => this.events.handle(e));
    await work<NotificationJob>(QUEUES.SEND_NOTIFICATION, (j) => this.notifications.send(j));
    await work<NotificationJob>(QUEUES.SEND_REMINDER, (j) => this.notifications.send(j));
    await work<CalendarSyncJob>(QUEUES.CALENDAR_SYNC, (j) => this.calendar.sync(j));
    await work(QUEUES.EXPIRE_HOLDS, async () => {
      const expired = await this.holds.run();
      if (expired.length) this.log.log(`expired ${expired.length} hold(s)`);
    });
    await work(QUEUES.CLEANUP_IDEMPOTENCY, async () => {
      const n = await this.maintenance.cleanupIdempotencyKeys();
      if (n) this.log.log(`deleted ${n} idempotency key(s)`);
    });
    await work(QUEUES.RENEW_SUBSCRIPTIONS, async () => {
      const r = await this.billing.renewDue();
      if (r.renewed || r.canceled) this.log.log(`subscriptions: ${r.renewed} billed, ${r.canceled} ended`);
    });
    await work(QUEUES.BILLING_REMINDERS, async () => {
      const n = await this.reminders.sendDue();
      if (n) this.log.log(`sent ${n} payment reminder(s)`);
    });
    await work<WebhookDeliverJob>(QUEUES.WEBHOOK_DELIVER, async (j) => {
      await this.webhooks.deliver(j.deliveryId);
    });
    for (const [name, cron] of Object.entries(SCHEDULES)) await boss.schedule(name, cron!, {}, { tz: 'UTC' });

    // Holds should not wait up to a minute for the first cron tick after a restart.
    await this.holds.run().catch((e) => this.log.error(e));
    this.relayTimer = setInterval(() => void this.tick(), relayIntervalMs());
    this.log.log(`worker started (relay every ${relayIntervalMs()} ms)`);
  }

  private async tick() {
    if (this.relaying) return;
    this.relaying = true;
    try {
      const n = await this.relay.drain();
      if (n) this.log.log(`relayed ${n} outbox event(s)`);
      // Webhook retries, test events and replays become due here (deliveries carry nextAttemptAt).
      await this.webhooks.enqueueDue();
    } catch (e) {
      this.log.error(`outbox relay failed: ${String((e as Error)?.message ?? e)}`);
    } finally {
      this.relaying = false;
    }
  }

  async onApplicationShutdown() {
    if (this.relayTimer) clearInterval(this.relayTimer);
    await this.pgboss.stop();
  }
}
