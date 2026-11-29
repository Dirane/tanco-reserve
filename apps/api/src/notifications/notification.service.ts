import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import {
  CALENDAR_PROVIDER,
  EMAIL_SENDER,
  SMS_PROVIDER,
  type CalendarProvider,
  type EmailMessage,
  type EmailSender,
  type SmsProvider,
} from '../integrations/ports';
import { reservationCalendarEvent } from '../integrations/calendar/reservation-event';
import { NotificationContextService } from './notification-context.service';
import { renderEmail, renderSms } from './templates';
import type { NotificationContext, NotificationJob } from './types';

export type SendOutcome = 'SENT' | 'SKIPPED' | 'ALREADY_SENT';

type Prepared =
  | { skip: string }
  | { channel: 'email'; message: EmailMessage }
  | { channel: 'sms'; to: string; body: string };

/**
 * Sends one notification exactly once. The Notification row (unique on reservationId, type,
 * channel, version) is the dedupe key and is locked FOR UPDATE while sending, so concurrent or
 * repeated jobs never send twice. A provider error marks the row FAILED with lastError and is
 * rethrown so pg-boss retries (exponential backoff); the booking itself is never touched.
 */
@Injectable()
export class NotificationService {
  private readonly log = new Logger('Notifications');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(NotificationContextService) private readonly context: NotificationContextService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(CALENDAR_PROVIDER) private readonly calendar: CalendarProvider,
  ) {}

  async send(job: NotificationJob): Promise<SendOutcome> {
    const key = { reservationId: job.reservationId, type: job.type, channel: job.channel, version: job.version };
    try {
      await this.prisma.system.notification.upsert({
        where: { reservationId_type_channel_version: key },
        create: { ...key, restaurantId: job.restaurantId },
        update: {},
      });
    } catch (e) {
      // Two workers created it at the same moment: the row exists, carry on.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }

    let failure: unknown;
    const outcome = await this.prisma.system.$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<{ id: string; status: string }[]>`
          SELECT id, status::text AS status FROM "Notification"
           WHERE "reservationId" = ${job.reservationId} AND type = ${job.type}
             AND channel = ${job.channel} AND version = ${job.version}
           FOR UPDATE`;
        if (!row) throw new Error('notification row vanished');
        if (row.status === 'SENT') return 'ALREADY_SENT' as const;
        if (row.status === 'SKIPPED') return 'SKIPPED' as const;

        const ctx = await this.context.load(job);
        const prepared = ctx ? this.prepare(job, ctx) : { skip: 'reservation not found' };
        if ('skip' in prepared) {
          await tx.notification.update({ where: { id: row.id }, data: { status: 'SKIPPED', lastError: prepared.skip } });
          return 'SKIPPED' as const;
        }
        try {
          const { messageId } =
            prepared.channel === 'email'
              ? await this.email.send(prepared.message)
              : await this.sms.send({ restaurantId: job.restaurantId, to: prepared.to, body: prepared.body });
          await tx.notification.update({
            where: { id: row.id },
            data: { status: 'SENT', attempts: { increment: 1 }, providerMessageId: messageId, lastError: null },
          });
          return 'SENT' as const;
        } catch (e) {
          failure = e;
          await tx.notification.update({
            where: { id: row.id },
            data: { status: 'FAILED', attempts: { increment: 1 }, lastError: String((e as Error)?.message ?? e).slice(0, 1000) },
          });
          return 'FAILED' as const;
        }
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    if (failure) {
      this.log.warn(`${job.type}/${job.channel} for ${job.reservationId} failed: ${String((failure as Error)?.message ?? failure)}`);
      throw failure;
    }
    return outcome as SendOutcome;
  }

  /** Decide whether the message still applies and build it. */
  prepare(job: NotificationJob, ctx: NotificationContext): Prepared {
    const s = ctx.status;
    switch (job.type) {
      case 'confirmed':
        if (s !== 'CONFIRMED' && s !== 'SEATED' && s !== 'CHECKED_IN') return { skip: `status is ${s}` };
        break;
      case 'rescheduled':
        if (s !== 'CONFIRMED') return { skip: `status is ${s}` };
        break;
      case 'pending_payment':
        if (s !== 'PENDING_PAYMENT') return { skip: `status is ${s}` };
        break;
      case 'cancelled':
      case 'cancelled_restaurant':
        if (s !== 'CANCELLED') return { skip: `status is ${s}` };
        break;
      case 'pending_approval':
        if (s !== 'PENDING_APPROVAL') return { skip: `status is ${s}` };
        break;
      case 'approved':
        if (s !== 'CONFIRMED' && s !== 'CHECKED_IN') return { skip: `status is ${s}` };
        break;
      case 'rejected':
        if (s !== 'REJECTED') return { skip: `status is ${s}` };
        break;
      case 'session_cancelled':
        if (s !== 'CANCELLED') return { skip: `status is ${s}` };
        break;
      case 'waitlist_offer':
        if (s !== 'HELD' || !ctx.claim_url) return { skip: `offer no longer open (status ${s})` };
        break;
      case 'manage_link':
        if (s !== 'CONFIRMED' && s !== 'PENDING_PAYMENT' && s !== 'PENDING_APPROVAL') return { skip: `status is ${s}` };
        break;
      case 'reminder_24h':
        if (s !== 'CONFIRMED') return { skip: `status is ${s}` };
        if (ctx.version !== job.version) return { skip: `booking changed (version ${job.version} -> ${ctx.version})` };
        break;
      default:
        break;
    }

    if (job.channel === 'sms') {
      if (!ctx.guest_phone) return { skip: 'no phone number' };
      if (!ctx.sms_consent) return { skip: 'no SMS consent' };
      const body = renderSms(job.type, ctx);
      if (!body) return { skip: `no SMS template for ${job.type}` };
      return { channel: 'sms', to: ctx.guest_phone, body };
    }

    const to = job.type === 'cancelled_restaurant' ? ctx.restaurant.email : ctx.guest_email;
    if (!to) return { skip: 'no email address' };
    if (job.type !== 'cancelled_restaurant' && ctx.email_invalid) return { skip: 'guest email marked invalid' };

    const rendered = renderEmail(job.type, ctx);
    const attachments: EmailMessage['attachments'] = [];
    if (job.type === 'confirmed' || job.type === 'rescheduled' || job.type === 'approved') {
      const ev = reservationCalendarEvent({
        id: ctx.reservation_id,
        startAt: ctx.start,
        endAt: ctx.end,
        partySize: ctx.party_size,
        version: ctx.version,
        guestName: ctx.guest_name,
        manageUrl: ctx.manage_url,
        restaurant: { name: ctx.restaurant.name, address: ctx.restaurant.address, phone: ctx.restaurant.phone, timeZone: ctx.timezone },
      });
      // Universal bookings get a generic title ("Haircut with Alex at Luxe Hair Studio").
      if (ctx.model && ctx.model !== 'TABLE_PARTY' && ctx.summary) ev.title = ctx.summary;
      attachments.push({ filename: 'booking.ics', content: this.calendar.toIcs(ev), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' });
    }
    return {
      channel: 'email',
      message: {
        restaurantId: job.restaurantId,
        to,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        attachments,
        tags: { type: job.type, reservation: ctx.reference },
      },
    };
  }
}
