import { Inject, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { occasionLabel } from '@tanco/shared';
import { env } from '../config/env';
import { PrismaService } from '../db/prisma.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../integrations/ports';
import { bookedWhat, bookingSummary } from '../booking/wording';
import { formatMoney } from './templates';
import type { NotificationContext, NotificationJob } from './types';

export const manageUrl = (token: string) => `${env().PUBLIC_BOOKING_URL}/manage/${token}`;
export const reference = (reservationId: string) => `TR-${reservationId.slice(-6).toUpperCase()}`;

/** Loads a reservation with its guest, tenant and payment into template variables (cross-tenant: system client). */
@Injectable()
export class NotificationContextService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  async load(job: Pick<NotificationJob, 'reservationId' | 'type' | 'data'>): Promise<NotificationContext | null> {
    const r = await this.prisma.system.reservation.findUnique({
      where: { id: job.reservationId },
      include: {
        guest: true,
        tenant: true,
        payments: { orderBy: { createdAt: 'desc' } },
        service: { select: { name: true, checkInTime: true, checkOutTime: true } },
        session: { select: { resourceId: true } },
        resourceAllocations: { include: { resource: { select: { name: true, type: true } } }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!r) return null;
    const allocs = r.resourceAllocations;
    const shownAllocs = allocs.some((a) => a.active) ? allocs.filter((a) => a.active) : allocs.filter((a) => a.createdAt.getTime() === allocs[0]?.createdAt.getTime());
    const resources = shownAllocs.map((a) => a.resource);
    if (r.session?.resourceId) {
      const instructor = await this.prisma.system.resource.findUnique({ where: { id: r.session.resourceId }, select: { name: true, type: true } });
      if (instructor) resources.push(instructor);
    }
    const staffName = resources.find((x) => x.type === 'STAFF')?.name ?? null;
    const what = bookedWhat({ model: r.model, serviceName: r.service?.name, staffName, partySize: r.partySize });
    const quote = r.quote as { total_minor?: number; currency?: string } | null;
    // Waitlist offers have no guest yet: the contact comes from the waitlist entry.
    const entry = job.type === 'waitlist_offer' ? await this.prisma.system.waitlistEntry.findFirst({ where: { offerReservationId: r.id } }) : null;
    const zone = r.tenant.timeZone;
    const local = DateTime.fromJSDate(r.startAt, { zone });
    const ctx: NotificationContext = {
      reservation_id: r.id,
      reference: reference(r.id),
      status: r.status,
      version: r.version,
      guest_name: entry?.name ?? r.guest?.name ?? 'Guest',
      guest_email: entry ? entry.email : (r.guest?.email ?? null),
      guest_phone: entry ? entry.phone : (r.guest?.phone ?? null),
      // Joining the waitlist with a phone number asks for exactly this message.
      sms_consent: entry ? !!entry.phone : (r.guest?.smsConsent ?? false),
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
      location: r.tenant.address,
      note: r.note,
      occasion: occasionLabel(r.occasion),
      cancel_reason: r.cancelReason,
      manage_url: manageUrl(r.manageToken),
      ics_url: `${env().API_PUBLIC_URL}/v1/public/bookings/${r.manageToken}/ics`,
      tenant: {
        id: r.tenant.id,
        name: r.tenant.name,
        phone: r.tenant.phone,
        email: r.tenant.email,
        accent_color: r.tenant.accentColor,
        logo_url: r.tenant.logoUrl,
        address: r.tenant.address,
        time_zone: zone,
      },
      model: r.model,
      service_name: r.service?.name ?? null,
      what,
      summary: bookingSummary({ model: r.model, serviceName: r.service?.name, staffName, partySize: r.partySize, tenantName: r.tenant.name }),
      staff_name: staffName,
      resource_names: resources.map((x) => x.name),
      check_in_label: r.checkIn ? `${DateTime.fromJSDate(r.startAt, { zone }).toFormat('cccc d LLLL yyyy')} from ${DateTime.fromJSDate(r.startAt, { zone }).toFormat('h:mm a')}` : null,
      check_out_label: r.checkOut ? `${DateTime.fromJSDate(r.endAt, { zone }).toFormat('cccc d LLLL yyyy')} by ${DateTime.fromJSDate(r.endAt, { zone }).toFormat('h:mm a')}` : null,
      nights: r.checkIn && r.checkOut ? Math.round(DateTime.fromISO(r.checkOut).diff(DateTime.fromISO(r.checkIn), 'days').days) : null,
      duration_minutes: r.durationMinutes,
      total_formatted: quote?.total_minor && quote.currency ? formatMoney(quote.total_minor, quote.currency) : null,
      reject_reason: r.rejectReason,
    };
    if (entry && r.holdToken) {
      ctx.claim_url = `${env().PUBLIC_BOOKING_URL}/${r.tenant.slug}/claim/${r.holdToken}`;
      if (r.holdExpiresAt) ctx.offer_expires_label = DateTime.fromJSDate(r.holdExpiresAt, { zone }).toFormat('h:mm a');
    }

    const data = job.data ?? {};
    const payment =
      (typeof data.paymentId === 'string' && r.payments.find((p) => p.id === data.paymentId)) || r.payments[0] || null;
    if (payment) {
      const minor =
        job.type === 'refund'
          ? Number(data.amountMinor ?? payment.refundedMinor)
          : job.type === 'cancelled' || job.type === 'session_cancelled' || job.type === 'rejected'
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
