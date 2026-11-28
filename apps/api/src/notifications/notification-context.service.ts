import { Inject, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { env } from '../config/env';
import { PrismaService } from '../db/prisma.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../integrations/ports';
import { formatMoney } from './templates';
import type { NotificationContext, NotificationJob } from './types';

export const manageUrl = (token: string) => `${env().PUBLIC_BOOKING_URL}/manage/${token}`;
export const reference = (reservationId: string) => `TR-${reservationId.slice(-6).toUpperCase()}`;

/** Loads a reservation with its guest, restaurant and payment into template variables (cross-tenant: system client). */
@Injectable()
export class NotificationContextService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  async load(job: Pick<NotificationJob, 'reservationId' | 'type' | 'data'>): Promise<NotificationContext | null> {
    const r = await this.prisma.system.reservation.findUnique({
      where: { id: job.reservationId },
      include: { guest: true, restaurant: true, payments: { orderBy: { createdAt: 'desc' } } },
    });
    if (!r) return null;
    const zone = r.restaurant.timeZone;
    const local = DateTime.fromJSDate(r.startAt, { zone });
    const ctx: NotificationContext = {
      reservation_id: r.id,
      reference: reference(r.id),
      status: r.status,
      version: r.version,
      guest_name: r.guest?.name ?? 'Guest',
      guest_email: r.guest?.email ?? null,
      guest_phone: r.guest?.phone ?? null,
      sms_consent: r.guest?.smsConsent ?? false,
      email_invalid: r.guest?.emailInvalid ?? false,
      party_size: r.partySize,
      start: r.startAt,
      end: r.endAt,
      local_date: local.toISODate()!,
      local_date_label: local.toFormat('cccc d LLLL yyyy'),
      local_date_short: local.toFormat('ccc d LLL'),
      local_time: local.toFormat('HH:mm'),
      local_time_label: local.toFormat('h:mm a'),
      timezone: zone,
      location: r.restaurant.address,
      note: r.note,
      cancel_reason: r.cancelReason,
      manage_url: manageUrl(r.manageToken),
      ics_url: `${env().API_PUBLIC_URL}/v1/public/bookings/${r.manageToken}/ics`,
      restaurant: {
        id: r.restaurant.id,
        name: r.restaurant.name,
        phone: r.restaurant.phone,
        email: r.restaurant.email,
        accent_color: r.restaurant.accentColor,
        logo_url: r.restaurant.logoUrl,
        address: r.restaurant.address,
        time_zone: zone,
      },
    };

    const data = job.data ?? {};
    const payment =
      (typeof data.paymentId === 'string' && r.payments.find((p) => p.id === data.paymentId)) || r.payments[0] || null;
    if (payment) {
      const minor =
        job.type === 'refund'
          ? Number(data.amountMinor ?? payment.refundedMinor)
          : job.type === 'cancelled'
            ? payment.refundedMinor
            : payment.amountMinor;
      if (minor > 0) ctx.amount = { minor, currency: payment.currency, formatted: formatMoney(minor, payment.currency) };
      if (job.type === 'pending_payment') {
        ctx.checkout_url =
          (typeof data.checkoutUrl === 'string' && data.checkoutUrl) ||
          (await this.payments.getCheckoutUrl?.(payment.sessionId).catch(() => null)) ||
          undefined;
      }
    }
    return ctx;
  }
}
