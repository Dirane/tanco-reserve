import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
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

/** Background worker (no HTTP). Booted by main.worker.ts with NestFactory.createApplicationContext. */
@Module({
  imports: [DbModule, IntegrationsModule, NotificationsModule],
  providers: [
    PgBossService,
    { provide: JOB_QUEUE, useExisting: PgBossService },
    OutboxRelayService,
    EventHandlerService,
    CalendarSyncService,
    HoldExpiryService,
    MaintenanceService,
    WorkerRunner,
  ],
  exports: [OutboxRelayService, EventHandlerService, CalendarSyncService, HoldExpiryService, MaintenanceService, NotificationsModule],
})
export class WorkerModule {}
