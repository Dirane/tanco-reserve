import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';
import { WaitlistOfferService } from '../booking/waitlist-offer.service';
import type { NotificationChannel, NotificationJob, NotificationType } from '../notifications/types';
import { JOB_QUEUE, QUEUES, jobId, type CalendarSyncJob, type JobQueue, type OutboxEventJob, type QueueName } from './jobs';

export const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;

export interface PlannedJob {
  name: QueueName;
  data: NotificationJob | CalendarSyncJob;
  id: string;
  startAfter?: Date;
}

/**
 * Maps one outbox event to the jobs it causes (emails, SMS, calendar sync, reminder).
 * Job ids are deterministic, so handling the same event twice enqueues nothing new, and the
 * Notification row dedupes again at send time.
 */
@Injectable()
export class EventHandlerService {
  private readonly log = new Logger('EventHandler');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Optional() @Inject(WaitlistOfferService) private readonly waitlist?: WaitlistOfferService,
  ) {}

  /**
   * Events that free inventory and so may produce a waitlist offer: a cancellation (not one caused
   * by a cancelled session), a rejection, or an expiry. Returns the reservation that freed it.
   */
  static waitlistTrigger(event: Pick<OutboxEventJob, 'type' | 'payload'>): string | null {
    const p = event.payload ?? {};
    const id = typeof p.reservationId === 'string' ? p.reservationId : null;
    if (!id) return null;
    if (event.type === 'reservation.cancelled.v1') return p.sessionCancelled === true ? null : id;
    if (event.type === 'reservation.rejected.v1') return id;
    if (event.type === 'reservation.status_changed.v1' && p.to === 'EXPIRED') return id;
    return null;
  }

  async handle(event: OutboxEventJob): Promise<PlannedJob[]> {
    const freed = EventHandlerService.waitlistTrigger(event);
    // The offer itself is idempotent per event id; its notification follows via waitlist.offered.v1.
    if (freed && this.waitlist) await this.waitlist.onInventoryFreed(event, freed);
    const jobs = await this.plan(event);
    for (const j of jobs) await this.queue.send(j.name, j.data, { id: j.id, startAfter: j.startAfter });
    return jobs;
  }

  async plan(event: OutboxEventJob, now = new Date()): Promise<PlannedJob[]> {
    const p = event.payload ?? {};
    const reservationId = typeof p.reservationId === 'string' ? p.reservationId : null;
    if (!reservationId) return [];
    const r = await this.prisma.system.reservation.findUnique({
      where: { id: reservationId },
      select: { id: true, restaurantId: true, startAt: true, version: true },
    });
    if (!r) {
      this.log.warn(`event ${event.id}: reservation ${reservationId} not found`);
      return [];
    }
    const restaurantId = r.restaurantId;
    const version = typeof p.version === 'number' ? p.version : r.version;
    const data: Record<string, unknown> = {};
    for (const k of ['paymentId', 'amountMinor', 'checkoutUrl'] as const) if (p[k] !== undefined) data[k] = p[k];

    const notify = (type: NotificationType, channel: NotificationChannel, opts: { queue?: QueueName; startAfter?: Date } = {}): PlannedJob => ({
      name: opts.queue ?? QUEUES.SEND_NOTIFICATION,
      id: jobId('notify', reservationId, type, channel, version),
      startAfter: opts.startAfter,
      data: { restaurantId, reservationId, type, channel, version, ...(Object.keys(data).length ? { data } : {}) },
    });
    const calendar = (action: CalendarSyncJob['action']): PlannedJob => ({
      name: QUEUES.CALENDAR_SYNC,
      id: jobId('calendar', reservationId, action, version),
      data: { restaurantId, reservationId, action },
    });
    const reminders = (): PlannedJob[] => {
      const at = new Date(r.startAt.getTime() - REMINDER_LEAD_MS);
      if (at <= now) return []; // booked less than 24 h ahead: the confirmation is the reminder
      return [
        notify('reminder_24h', 'email', { queue: QUEUES.SEND_REMINDER, startAfter: at }),
        notify('reminder_24h', 'sms', { queue: QUEUES.SEND_REMINDER, startAfter: at }),
      ];
    };

    switch (event.type) {
      case 'reservation.confirmed.v1':
        return [notify('confirmed', 'email'), notify('confirmed', 'sms'), calendar('push'), ...reminders()];
      case 'reservation.pending_payment.v1':
        return [notify('pending_payment', 'email')];
      case 'reservation.rescheduled.v1':
        return [notify('rescheduled', 'email'), calendar('update'), ...reminders()];
      case 'reservation.cancelled.v1':
        if (p.sessionCancelled === true) return [notify('session_cancelled', 'email'), notify('session_cancelled', 'sms'), calendar('delete')];
        return [notify('cancelled', 'email'), notify('cancelled_restaurant', 'email'), calendar('delete')];
      case 'reservation.pending_approval.v1':
        return [notify('pending_approval', 'email')];
      case 'reservation.approved.v1':
        return [notify('approved', 'email'), notify('approved', 'sms'), calendar('push'), ...reminders()];
      case 'reservation.rejected.v1':
        return [notify('rejected', 'email'), calendar('delete')];
      case 'booking.link_requested.v1':
        // "Find my booking": version is the hour index, so at most one link email per booking per hour.
        return [notify('manage_link', 'email')];
      case 'waitlist.offered.v1':
        return [notify('waitlist_offer', 'email'), notify('waitlist_offer', 'sms')];
      case 'reservation.status_changed.v1':
        // Staff moves (seated, completed, no-show) and expiries: keep the restaurant calendar in step.
        return p.to === 'NO_SHOW' || p.to === 'EXPIRED' ? [calendar('delete')] : [];
      case 'payment.succeeded.v1':
        return [notify('payment_receipt', 'email')];
      case 'payment.refunded.v1':
        return [notify('refund', 'email')];
      default:
        return [];
    }
  }
}
