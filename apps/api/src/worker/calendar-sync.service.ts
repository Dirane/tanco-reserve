import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';
import { CALENDAR_PROVIDER, type CalendarProvider } from '../integrations/ports';
import { reservationCalendarEvent } from '../integrations/calendar/reservation-event';
import { manageUrl } from '../notifications/notification-context.service';
import type { CalendarSyncJob } from './jobs';

export type CalendarSyncOutcome = 'noop' | 'pushed' | 'updated' | 'deleted' | 'skipped';

/**
 * Keeps the restaurant's external calendar (Google, when connected) in step with bookings.
 * CalendarEventLink (unique per reservation) remembers the external id, so a retried push
 * updates the existing event instead of creating a second one.
 */
@Injectable()
export class CalendarSyncService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CALENDAR_PROVIDER) private readonly calendar: CalendarProvider,
  ) {}

  async sync(job: CalendarSyncJob): Promise<CalendarSyncOutcome> {
    if (this.calendar.name === 'ics') return 'noop'; // free mode: diners get .ics files, nothing to push
    const db = this.prisma.system;
    const r = await db.reservation.findUnique({ where: { id: job.reservationId }, include: { restaurant: true, guest: true } });
    const link = await db.calendarEventLink.findUnique({ where: { reservationId: job.reservationId } });
    const gone = !r || !['CONFIRMED', 'SEATED', 'COMPLETED'].includes(r.status);

    if (job.action === 'delete' || gone) {
      if (!link) return 'skipped';
      await this.calendar.deleteEvent(job.restaurantId, link.externalEventId);
      await db.calendarEventLink.deleteMany({ where: { reservationId: job.reservationId } });
      return 'deleted';
    }

    const ev = reservationCalendarEvent({
      id: r.id,
      startAt: r.startAt,
      endAt: r.endAt,
      partySize: r.partySize,
      version: r.version,
      status: r.status,
      guestName: r.guest?.name,
      manageUrl: manageUrl(r.manageToken),
      restaurant: { name: r.restaurant.name, address: r.restaurant.address, phone: r.restaurant.phone, timeZone: r.restaurant.timeZone },
      audience: 'restaurant',
    });
    if (link) {
      await this.calendar.updateEvent(job.restaurantId, link.externalEventId, ev);
      return 'updated';
    }
    const pushed = await this.calendar.pushEvent(job.restaurantId, ev);
    if (!pushed) return 'skipped'; // restaurant has not connected a calendar
    await db.calendarEventLink.upsert({
      where: { reservationId: r.id },
      create: { restaurantId: r.restaurantId, reservationId: r.id, externalEventId: pushed.externalEventId, provider: this.calendar.name },
      update: { externalEventId: pushed.externalEventId, provider: this.calendar.name },
    });
    return 'pushed';
  }
}
