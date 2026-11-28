import { Module } from '@nestjs/common';
import { NotificationContextService } from './notification-context.service';
import { NotificationService } from './notification.service';

/** Reservation emails/SMS. Imported by the worker (not the HTTP app); relies on the global Db/Integrations modules. */
@Module({
  providers: [NotificationContextService, NotificationService],
  exports: [NotificationContextService, NotificationService],
})
export class NotificationsModule {}
