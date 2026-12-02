import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { CoreModule } from '../core/core.module';
import { UniversalWorkerProviders } from '../booking/worker-providers';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CalendarSyncService } from './calendar-sync.service';
import { EventHandlerService } from './event-handler.service';
import { HoldExpiryService } from './hold-expiry.service';
import { JOB_QUEUE } from './jobs';
import { MaintenanceService } from './maintenance.service';
import { OutboxRelayService } from './outbox-relay.service';
import { PgBossService } from './pg-boss.service';
import { WorkerRunner } from './worker.runner';
import { WebhookDeliveryService } from './webhook-delivery.service';
import { BillingService } from '../billing/billing.service';
import { RemindersService } from '../control-plane/reminders.service';

/** Background worker (no HTTP). Booted by main.worker.ts with NestFactory.createApplicationContext. */
@Module({
  imports: [DbModule, CoreModule, IntegrationsModule, NotificationsModule],
  providers: [
    PgBossService,
    { provide: JOB_QUEUE, useExisting: PgBossService },
    OutboxRelayService,
    EventHandlerService,
    CalendarSyncService,
    HoldExpiryService,
    ...UniversalWorkerProviders,
    MaintenanceService,
    WebhookDeliveryService,
    BillingService,
    RemindersService,
    WorkerRunner,
  ],
  exports: [OutboxRelayService, EventHandlerService, CalendarSyncService, HoldExpiryService, MaintenanceService, WebhookDeliveryService, BillingService, NotificationsModule],
})
export class WorkerModule {}
