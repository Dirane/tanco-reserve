import type { BookingRules, Guest, Payment, Reservation, Restaurant, Service } from '@prisma/client';
import { DateTime } from 'luxon';
import { env } from '../config/env';

/** TR- + last 6 chars of the reservation id, uppercased (no internal ids leave the API). */
export const bookingReference = (reservationId: string) => `TR-${reservationId.slice(-6).toUpperCase()}`;

export const manageUrl = (manageToken: string) => `${env().PUBLIC_BOOKING_URL}/manage/${manageToken}`;

/** "Thu 10 Jun 2027, 7:00 PM" in the restaurant zone. */
export const labelLocal = (d: Date, zone: string) => DateTime.fromJSDate(d).setZone(zone).toFormat('ccc d LLL yyyy, h:mm a');

export const cancelCutoffAt = (startAt: Date, cutoffMinutes: number) => new Date(startAt.getTime() - cutoffMinutes * 60_000);

/** Diner self-service rules: cancel/reschedule only for live bookings before the cutoff. */
export function selfService(r: Pick<Reservation, 'status' | 'startAt'>, cutoffMinutes: number, now = new Date()) {
  const beforeCutoff = now < cancelCutoffAt(r.startAt, cutoffMinutes);
  return {
    beforeCutoff,
    canCancel: beforeCutoff && ['HELD', 'PENDING_PAYMENT', 'PENDING_APPROVAL', 'CONFIRMED'].includes(r.status),
    canReschedule: beforeCutoff && (r.status === 'CONFIRMED' || r.status === 'PENDING_APPROVAL'),
  };
}

export type ReservationWithRelations = Reservation & { guest: Guest | null; payments: Payment[] };

/** Universal additions to PublicBooking (service bookings); restaurant bookings pass nothing. */
export interface PublicBookingExtras {
  service?: Pick<Service, 'id' | 'name' | 'model' | 'cancelCutoffMinutes'> | null;
  resources?: { name: string; type: string }[];
}

/** PublicBooking (docs/api-contract.md). snake_case, no internal ids. */
export function toPublicBooking(
  r: ReservationWithRelations,
  restaurant: Pick<Restaurant, 'slug' | 'name' | 'address' | 'phone' | 'timeZone'>,
  rules: Pick<BookingRules, 'cancelCutoffMinutes'> | null,
  now = new Date(),
  extras: PublicBookingExtras = {},
) {
  const zone = restaurant.timeZone;
  const local = DateTime.fromJSDate(r.startAt).setZone(zone);
  const cutoff = extras.service?.cancelCutoffMinutes ?? rules?.cancelCutoffMinutes ?? 0;
  const s = selfService(r, cutoff, now);
  const payment = [...r.payments].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return {
    reference: bookingReference(r.id),
    status: r.status,
    start: r.startAt.toISOString(),
    end: r.endAt.toISOString(),
    local_date: local.toISODate(),
    local_time: local.toFormat('HH:mm'),
    label_local: labelLocal(r.startAt, zone),
    time_zone: zone,
    party_size: r.partySize,
    guest_name: r.guest?.name ?? null,
    note: r.note,
    can_cancel: s.canCancel,
    can_reschedule: s.canReschedule,
    cancel_cutoff_at: cancelCutoffAt(r.startAt, cutoff).toISOString(),
    deposit: payment ? { amount_minor: payment.amountMinor, currency: payment.currency, status: payment.status } : null,
    restaurant: {
      slug: restaurant.slug,
      name: restaurant.name,
      address: restaurant.address,
      phone: restaurant.phone,
      time_zone: zone,
    },
    model: r.model,
    service: extras.service ? { id: extras.service.id, name: extras.service.name, model: extras.service.model } : null,
    quantity: r.partySize,
    duration_minutes: r.durationMinutes,
    check_in: r.checkIn,
    check_out: r.checkOut,
    quote: r.quote ?? null,
    resources: extras.resources ?? [],
    custom_fields: r.customFields ?? null,
  };
}
export type PublicBooking = ReturnType<typeof toPublicBooking>;

/** Deposit rule: party size at or above depositFromPartySize pays depositPerGuestMinor per guest. */
export function depositFor(rules: Pick<BookingRules, 'depositFromPartySize' | 'depositPerGuestMinor' | 'currency'>, partySize: number) {
  if (rules.depositFromPartySize == null || partySize < rules.depositFromPartySize || rules.depositPerGuestMinor <= 0) return null;
  return { amount_minor: rules.depositPerGuestMinor * partySize, currency: rules.currency };
}
