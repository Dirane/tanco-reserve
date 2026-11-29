import { Injectable } from '@nestjs/common';
import type { BookingSource, Guest, Prisma, Restaurant } from '@prisma/client';
import { DateTime } from 'luxon';
import {
  CONSENT_VERSION,
  HOLD_MINUTES,
  PAYMENT_HOLD_MINUTES,
  computeAvailability,
  pickTable,
  type AvailabilityInput,
  type AvailabilityQuery,
  type ConfirmBookingInput,
  type CreateHoldInput,
  type Slot,
} from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { isExclusionViolation } from '../db/pg-errors';
import { AppError, Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { requestHash } from '../common/idempotency';
import { AllocationService } from '../core/allocation.service';
import { AuditService, GUEST_ACTOR, SYSTEM_ACTOR } from '../core/audit.service';
import { BookingContextService } from '../core/booking-context.service';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { PaymentsService } from '../payments/payments.service';
import { ServiceBookingService } from '../booking/service-booking.service';
import { TenantResolver, type PublicCaller } from '../booking/tenant-resolver.service';
import { toPublicService } from '../booking/booking.util';
import { AvailabilityCache, availabilityToken } from './availability-cache';
import { buildIcs, icsUidFor } from './ics';
import { bookingReference, depositFor, manageUrl, selfService, toPublicBooking, type ReservationWithRelations } from './mappers';

export const MAX_TX_ATTEMPTS = 3;
export const HOLD_SCOPE = 'POST /v1/public/booking-holds';
export const BOOKING_SCOPE = 'POST /v1/public/bookings';

export const POLICY_TEXT =
  'By booking you agree that the restaurant may contact you about this reservation. ' +
  'Please cancel at least the stated cutoff before your booking time; deposits are refunded in full when you cancel in time. ' +
  'Your details are used only to manage your booking unless you opt in to marketing.';

type PublicSlot = Omit<Slot, 'tableId'> & { availability_token: string };

/** Diner-facing booking flow: catalog, availability, holds, bookings, self-service manage links. */
@Injectable()
export class PublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: BookingContextService,
    private readonly allocations: AllocationService,
    private readonly state: ReservationStateService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly payments: PaymentsService,
    private readonly cache: AvailabilityCache,
    private readonly tenants: TenantResolver,
    private readonly services: ServiceBookingService,
  ) {}

  /* ---------------- resolution (system client: slug / token lookups only) ---------------- */

  /* Resolution delegates to TenantResolver: public key (404 when foreign) + embed origin (403). */

  async restaurantBySlug(slug: string, caller: PublicCaller = {}) {
    return this.tenants.bySlug(slug, caller);
  }

  async liveRestaurantBySlug(slug: string, caller: PublicCaller = {}) {
    return this.tenants.liveBySlug(slug, caller);
  }

  async restaurantByHoldToken(holdToken: string, caller: PublicCaller = {}) {
    return this.tenants.byHoldToken(holdToken, caller);
  }

  /**
   * Restaurant for POST /bookings. The hold token is cleared once a booking is confirmed, so an
   * Idempotency-Key replay is resolved through its stored key row instead (scope + key + body hash).
   */
  async restaurantForBooking(holdToken: string, caller: PublicCaller, key: string | undefined, body: unknown) {
    try {
      return await this.restaurantByHoldToken(holdToken, caller);
    } catch (e) {
      if (!key || !(e instanceof AppError) || e.code !== 'NOT_FOUND') throw e;
      const rows = await this.prisma.system.idempotencyKey.findMany({
        where: { scope: BOOKING_SCOPE, key },
        select: { restaurantId: true, requestHash: true },
        take: 10,
      });
      const hash = requestHash(body);
      const row = rows.find((x) => x.requestHash === hash) ?? rows[0];
      if (!row) throw e;
      const r = await this.prisma.system.restaurant.findUniqueOrThrow({ where: { id: row.restaurantId } });
      return this.tenants.check(r, caller);
    }
  }

  notLive() {
    return Errors.notLive();
  }

  async restaurantByManageToken(manageToken: string, caller: PublicCaller = {}) {
    return (await this.tenants.byManageToken(manageToken, caller)).restaurant;
  }

  /** Restaurant plus whether the booking is a service (universal) booking. */
  manageTarget(manageToken: string, caller: PublicCaller = {}) {
    return this.tenants.byManageToken(manageToken, caller);
  }

  /* ---------------- catalog & availability ---------------- */

  async catalog(slug: string, caller: PublicCaller = {}) {
    const r = await this.restaurantBySlug(slug, caller);
    const { areas, rules, services, periods } = await this.prisma.tenantTx(r.id, async (tx) => ({
      periods: await tx.servicePeriod.findMany({ orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] }),
      areas: await tx.area.findMany({ where: { onlineBookable: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      rules: await tx.bookingRules.findUnique({ where: { restaurantId: r.id } }),
      services: await tx.service.findMany({
        // Only services a customer can actually book: session services need a future scheduled
        // session, every other model needs at least one active linked resource.
        where: {
          active: true,
          onlineBookable: true,
          OR: [
            { model: { not: 'CAPACITY_SESSION' }, links: { some: { resource: { active: true } } } },
            { model: 'CAPACITY_SESSION', sessions: { some: { status: 'SCHEDULED', startAt: { gt: new Date() } } } },
          ],
        },
        include: { links: { include: { resource: { include: { hours: true } } } } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    }));
    return {
      restaurant: {
        slug: r.slug,
        name: r.name,
        description: r.description,
        address: r.address,
        phone: r.phone,
        time_zone: r.timeZone,
        status: r.status,
        accent_color: r.accentColor,
        logo_url: r.logoUrl,
        industry: r.industry,
        links: {
          menu_url: r.menuUrl,
          website_url: r.websiteUrl,
          instagram_url: r.instagram ? `https://www.instagram.com/${encodeURIComponent(r.instagram)}/` : null,
        },
      },
      /** Weekly booking hours (business hours), local time, ISO weekday 1 = Monday. */
      opening_hours: periods.map((p) => ({ weekday: p.weekday, name: p.name, start: p.startTime, end: p.endTime })),
      booking_model: r.industry === 'restaurant' ? 'TABLE_PARTY' : 'SERVICES',
      embed_origins: r.allowedOrigins,
      services: services.map(toPublicService),
      areas: areas.map((a) => ({ id: a.id, name: a.name })),
      rules: rules
        ? {
            min_party: rules.minParty,
            max_party: rules.maxParty,
            max_days_ahead: rules.maxDaysAhead,
            slot_minutes: rules.slotMinutes,
            cancel_cutoff_minutes: rules.cancelCutoffMinutes,
            deposit_from_party_size: rules.depositFromPartySize,
            deposit_per_guest_minor: rules.depositPerGuestMinor,
            currency: rules.currency,
          }
        : null,
      policy: { consent_version: CONSENT_VERSION, text: POLICY_TEXT },
    };
  }

  private publicSlots(restaurantId: string, slots: Slot[], partySize: number): PublicSlot[] {
    return slots.map(({ tableId: _hidden, ...s }) => ({ ...s, availability_token: availabilityToken(restaurantId, s.start, partySize) }));
  }

  async availability(q: AvailabilityQuery, caller: PublicCaller = {}) {
    const r = await this.liveRestaurantBySlug(q.tenant, caller);
    const cached = this.cache.get<object>(r.id, q.date, q.party_size, q.area_id);
    if (cached) return cached;
    const result = await this.prisma.tenantTx(r.id, async (tx) =>
      computeAvailability(await this.ctx.engineInput(tx, r, q.date, q.party_size, { areaId: q.area_id })),
    );
    const body = {
      date: result.date,
      time_zone: result.timeZone,
      party_size: result.partySize,
      turn_minutes: result.turnMinutes,
      reason: result.reason ?? null,
      ...(result.reason === 'PARTY_TOO_LARGE' ? { phone: r.phone } : {}),
      slots: this.publicSlots(r.id, result.slots, q.party_size),
    };
    this.cache.set(r.id, q.date, q.party_size, q.area_id, body);
    return body;
  }

  /** Up to 3 free slots nearest the requested start, in time order. */
  private alternatives(restaurantId: string, input: AvailabilityInput, wanted: Date) {
    const slots = computeAvailability(input).slots;
    const nearest = [...slots]
      .sort((a, b) => Math.abs(Date.parse(a.start) - wanted.getTime()) - Math.abs(Date.parse(b.start) - wanted.getTime()))
      .slice(0, 3)
      .sort((a, b) => a.start.localeCompare(b.start));
    return this.publicSlots(restaurantId, nearest, input.partySize);
  }

  /** Why a requested start cannot be booked: party-size problems are policy (422), the rest 409. */
  private unavailable(r: Restaurant, input: AvailabilityInput, wanted: Date): AppError {
    const result = computeAvailability(input);
    if (result.reason === 'PARTY_TOO_LARGE' || result.reason === 'PARTY_TOO_SMALL') {
      return Errors.policy(
        result.reason === 'PARTY_TOO_LARGE' ? 'Party too large to book online, please call the restaurant' : 'Party too small',
        { reason: result.reason, phone: r.phone },
      );
    }
    return Errors.slotUnavailable({ reason: result.reason ?? null, alternatives: this.alternatives(r.id, input, wanted) });
  }

  private localDateOf(start: Date, zone: string) {
    return DateTime.fromJSDate(start).setZone(zone).toISODate()!;
  }

  /**
   * Run a booking transaction, retrying the whole thing (fresh reads included) when the
   * exclusion constraint rejects the allocation, i.e. someone took the table between our read
   * and our insert. After the last attempt the caller turns it into a 409 with alternatives.
   */
  private async withAllocationRetry<T>(fn: () => Promise<T>, onExhausted: () => Promise<never>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (!isExclusionViolation(e)) throw e;
        if (attempt >= MAX_TX_ATTEMPTS) return onExhausted();
      }
    }
  }

  /* ---------------- holds ---------------- */

  async createHold(r: Restaurant, input: CreateHoldInput, source: BookingSource) {
    const start = new Date(input.start);
    const date = this.localDateOf(start, r.timeZone);
    const rid = r.id;

    const created = await this.withAllocationRetry(
      () =>
        this.prisma.tenantTx(rid, async (tx) => {
          const rules = await this.ctx.rules(tx, rid);
          const engine = await this.ctx.engineInput(tx, r, date, input.party_size, { areaId: input.area_id });
          const picked = pickTable({ ...engine, start: input.start });
          if (!picked) throw this.unavailable(r, engine, start);
          const now = new Date();
          const reservation = await tx.reservation.create({
            data: {
              restaurantId: rid,
              tableId: picked.table.id,
              areaId: picked.table.areaId,
              partySize: input.party_size,
              startAt: picked.start,
              endAt: picked.end,
              status: 'HELD',
              source,
              holdToken: randomToken(),
              manageToken: randomToken(),
              holdExpiresAt: new Date(now.getTime() + HOLD_MINUTES * 60_000),
            },
          });
          await this.allocations.allocate(tx, rid, reservation.id, picked.table.id, picked.start, picked.end);
          await this.audit.record(tx, rid, GUEST_ACTOR, 'reservation.held', 'Reservation', reservation.id, undefined, {
            status: 'HELD',
            start: picked.start,
            partySize: input.party_size,
          });
          return { reservation, deposit: depositFor(rules, input.party_size) };
        }),
      async () => {
        const engine = await this.prisma.tenantTx(rid, (tx) => this.ctx.engineInput(tx, r, date, input.party_size, { areaId: input.area_id }));
        throw this.unavailable(r, engine, start);
      },
    );
    this.cache.invalidate(rid, date);
    const { reservation, deposit } = created;
    return {
      hold_id: bookingReference(reservation.id),
      hold_token: reservation.holdToken!,
      expires_at: reservation.holdExpiresAt!.toISOString(),
      start: reservation.startAt.toISOString(),
      end: reservation.endAt.toISOString(),
      party_size: reservation.partySize,
      deposit_required: deposit !== null,
      deposit,
    };
  }

  /* ---------------- bookings ---------------- */

  private async upsertGuest(tx: Tx, restaurantId: string, g: ConfirmBookingInput['guest']): Promise<Guest> {
    const consents = { marketingConsent: g.marketing_consent ?? false, smsConsent: g.sms_consent ?? false };
    if (g.email) {
      return tx.guest.upsert({
        where: { restaurantId_email: { restaurantId, email: g.email } },
        create: { restaurantId, name: g.name, email: g.email, phone: g.phone ?? null, ...consents },
        update: { name: g.name, ...(g.phone ? { phone: g.phone } : {}), ...consents },
      });
    }
    const byPhone = await tx.guest.findFirst({ where: { restaurantId, phone: g.phone }, orderBy: { createdAt: 'asc' } });
    if (byPhone) return tx.guest.update({ where: { id: byPhone.id }, data: { name: g.name, ...consents } });
    return tx.guest.create({ data: { restaurantId, name: g.name, phone: g.phone ?? null, ...consents } });
  }

  async confirmBooking(r: Restaurant, input: ConfirmBookingInput, source: BookingSource) {
    if (input.consent_version !== CONSENT_VERSION) {
      throw Errors.policy('The booking policy has been updated, please review it and accept again', {
        consent_version: CONSENT_VERSION,
      });
    }
    const rid = r.id;
    const out = await this.prisma.tenantTx(rid, async (tx) => {
      const held = await tx.reservation.findUnique({ where: { holdToken: input.hold_token } });
      if (!held) throw Errors.notFound('Hold');
      if (held.status === 'EXPIRED') return { expired: true as const, date: this.localDateOf(held.startAt, r.timeZone) };
      if (held.status !== 'HELD') throw Errors.invalidTransition(held.status, 'CONFIRMED');
      const now = new Date();
      if (held.holdExpiresAt && held.holdExpiresAt <= now) {
        // Expire it now (releases the table) and commit that, then answer 410.
        await this.state.transition(tx, held, 'EXPIRED', SYSTEM_ACTOR, { reason: 'hold expired', now });
        return { expired: true as const, date: this.localDateOf(held.startAt, r.timeZone) };
      }
      const guest = await this.upsertGuest(tx, rid, input.guest);
      const extra: Prisma.ReservationUncheckedUpdateManyInput = {
        guestId: guest.id,
        note: input.note ?? null,
        consentVersion: input.consent_version,
        source,
      };
      // A claimed waitlist offer is BOOKED in the same transaction.
      await tx.waitlistEntry.updateMany({ where: { offerReservationId: held.id, status: 'OFFERED' }, data: { status: 'BOOKED' } });
      if (held.serviceId) {
        const done = await this.services.confirmHeld(tx, held, extra, input.custom_fields, now);
        return { expired: false as const, ...done, guest };
      }
      if (input.custom_fields && Object.keys(input.custom_fields).length)
        throw Errors.validation([{ path: 'custom_fields', message: 'This booking has no intake fields' }]);
      const rules = await this.ctx.rules(tx, rid);
      const deposit = depositFor(rules, held.partySize);
      if (deposit) {
        const after = await this.state.transition(tx, held, 'PENDING_PAYMENT', GUEST_ACTOR, {
          now,
          extra: { ...extra, holdExpiresAt: new Date(now.getTime() + PAYMENT_HOLD_MINUTES * 60_000) },
        });
        const payment = await this.payments.createPendingPayment(tx, after, deposit.amount_minor, deposit.currency);
        return { expired: false as const, reservation: after, guest, payment, serviceName: null };
      }
      const after = await this.state.transition(tx, held, 'CONFIRMED', GUEST_ACTOR, { now, extra: { ...extra, holdExpiresAt: null } });
      return { expired: false as const, reservation: after, guest, payment: null, serviceName: null };
    });

    if (out.expired) {
      this.cache.invalidate(rid, out.date);
      this.services.invalidate(rid);
      throw Errors.holdExpired();
    }
    const { reservation, guest, payment, serviceName } = out;
    let checkoutUrl: string | undefined;
    if (payment) {
      const session = await this.payments.startCheckout({
        payment,
        restaurant: r,
        manageToken: reservation.manageToken,
        partySize: reservation.partySize,
        customerEmail: guest.email,
        ...(serviceName ? { description: `${serviceName} at ${r.name}` } : {}),
      });
      checkoutUrl = session.checkoutUrl;
    }
    const booking = reservation.serviceId ? await this.services.loadBooking(r, reservation.manageToken) : await this.loadBooking(r, reservation.manageToken);
    return {
      status: reservation.status,
      booking,
      manage_token: reservation.manageToken,
      manage_url: manageUrl(reservation.manageToken),
      ...(checkoutUrl ? { checkout_url: checkoutUrl } : {}),
    };
  }

  /* ---------------- manage by token ---------------- */

  private async findByManageToken(tx: Tx, manageToken: string): Promise<ReservationWithRelations> {
    const res = await tx.reservation.findUnique({ where: { manageToken }, include: { guest: true, payments: true } });
    if (!res) throw Errors.notFound('Booking');
    return res;
  }

  async loadBooking(r: Restaurant, manageToken: string) {
    return this.prisma.tenantTx(r.id, async (tx) => {
      const res = await this.findByManageToken(tx, manageToken);
      const rules = await tx.bookingRules.findUnique({ where: { restaurantId: r.id } });
      return toPublicBooking(res, r, rules);
    });
  }

  async reschedule(r: Restaurant, manageToken: string, input: { start: string; party_size?: number }) {
    const rid = r.id;
    const newStart = new Date(input.start);
    const newDate = this.localDateOf(newStart, r.timeZone);
    let oldDate: string | undefined;
    let partySize = input.party_size;

    await this.withAllocationRetry(
      () =>
        this.prisma.tenantTx(rid, async (tx) => {
          const res = await this.findByManageToken(tx, manageToken);
          const rules = await this.ctx.rules(tx, rid);
          if (res.status !== 'CONFIRMED') throw Errors.invalidTransition(res.status, 'CONFIRMED');
          if (!selfService(res, rules.cancelCutoffMinutes).beforeCutoff) {
            throw Errors.policy('Too close to the booking time to change it online, please call the restaurant', { phone: r.phone });
          }
          partySize = input.party_size ?? res.partySize;
          const needed = depositFor(rules, partySize);
          const paid = res.payments.find((p) => p.status === 'SUCCEEDED');
          if (needed && (!paid || paid.amountMinor < needed.amount_minor)) {
            throw Errors.policy('This party size needs a deposit, please call the restaurant to change it', { phone: r.phone });
          }
          oldDate = this.localDateOf(res.startAt, r.timeZone);

          const engine = await this.ctx.engineInput(tx, r, newDate, partySize, { excludeReservationId: res.id });
          const picked = pickTable({ ...engine, start: input.start });
          if (!picked) throw this.unavailable(r, engine, newStart);

          // One transaction: free the old table and take the new one. If the insert hits the
          // exclusion constraint the whole tx rolls back and the original booking is untouched.
          await this.allocations.release(tx, res.id);
          await this.allocations.allocate(tx, rid, res.id, picked.table.id, picked.start, picked.end);
          const updated = await tx.reservation.updateMany({
            where: { id: res.id, version: res.version, status: 'CONFIRMED' },
            data: {
              startAt: picked.start,
              endAt: picked.end,
              tableId: picked.table.id,
              areaId: picked.table.areaId,
              partySize,
              version: { increment: 1 },
            },
          });
          if (updated.count !== 1) throw new AppError('INVALID_TRANSITION', 409, 'The booking changed meanwhile, please reload');
          const after = await tx.reservation.findUniqueOrThrow({ where: { id: res.id } });
          const before = { start: res.startAt, end: res.endAt, partySize: res.partySize };
          const now = { start: after.startAt, end: after.endAt, partySize: after.partySize };
          await this.audit.record(tx, rid, GUEST_ACTOR, 'reservation.rescheduled', 'Reservation', res.id, before, now);
          await this.outbox.emit(tx, rid, 'reservation.rescheduled.v1', {
            reservationId: res.id,
            version: after.version,
            from: before,
            to: now,
          });
        }),
      async () => {
        const engine = await this.prisma.tenantTx(rid, (tx) => this.ctx.engineInput(tx, r, newDate, partySize ?? 1));
        throw this.unavailable(r, engine, newStart);
      },
    );
    this.cache.invalidate(rid, newDate);
    if (oldDate && oldDate !== newDate) this.cache.invalidate(rid, oldDate);
    return this.loadBooking(r, manageToken);
  }

  async cancel(r: Restaurant, manageToken: string, reason?: string) {
    const rid = r.id;
    const date = await this.prisma.tenantTx(rid, async (tx) => {
      const res = await this.findByManageToken(tx, manageToken);
      if (res.status === 'CANCELLED') return null; // already cancelled: idempotent
      if (!['HELD', 'PENDING_PAYMENT', 'CONFIRMED'].includes(res.status)) throw Errors.invalidTransition(res.status, 'CANCELLED');
      const rules = await this.ctx.rules(tx, rid);
      if (!selfService(res, rules.cancelCutoffMinutes).beforeCutoff) {
        throw Errors.policy('Too close to the booking time to cancel online, please call the restaurant', { phone: r.phone });
      }
      await this.state.transition(tx, res, 'CANCELLED', GUEST_ACTOR, { reason: reason ?? 'cancelled by guest' });
      await this.payments.refundIfPaid(tx, res.id, 'cancelled by guest');
      return this.localDateOf(res.startAt, r.timeZone);
    });
    if (date) this.cache.invalidate(rid, date);
    return this.loadBooking(r, manageToken);
  }

  async ics(r: Restaurant, manageToken: string) {
    const res = await this.prisma.tenantTx(r.id, (tx) => this.findByManageToken(tx, manageToken));
    const ref = bookingReference(res.id);
    const url = manageUrl(res.manageToken);
    return {
      filename: `${ref}.ics`,
      body: buildIcs({
        uid: icsUidFor(res.id),
        start: res.startAt,
        end: res.endAt,
        sequence: res.version,
        status: res.status === 'CANCELLED' ? 'CANCELLED' : res.status === 'CONFIRMED' || res.status === 'SEATED' ? 'CONFIRMED' : 'TENTATIVE',
        summary: `Table for ${res.partySize} at ${r.name}`,
        location: r.address,
        description: `Booking ${ref} for ${res.partySize} at ${r.name}.\nManage or cancel: ${url}`,
        url,
      }),
    };
  }
}

