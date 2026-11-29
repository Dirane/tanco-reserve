import { Injectable } from '@nestjs/common';
import type { BookingSource, Prisma, Reservation, Restaurant } from '@prisma/client';
import { DateTime } from 'luxon';
import {
  computeSlots,
  occupancy,
  pickSlot,
  quoteFor,
  resolveDuration,
  sessionAvailability,
  stayCheck,
  type Quote,
  type SlotSearchInput,
  type UReason,
  type USlot,
} from '@tanco/shared';
import type { Tx } from '../db/prisma.service';
import { AppError, Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { AllocationService } from '../core/allocation.service';
import { AuditService, type Actor } from '../core/audit.service';
import { availabilityToken } from '../public/availability-cache';
import { engineRules, pricingRules, UniversalContextService, type LoadedService } from './universal-context.service';

/** What a customer (or staff member) asks for, model-agnostic (snake_case and camelCase inputs map to this). */
export interface ServiceRequest {
  quantity: number;
  start?: string;
  durationMinutes?: number;
  resourceId?: string;
  sessionId?: string;
  checkIn?: string;
  checkOut?: string;
}

export interface PlaceOptions {
  staff?: boolean;
  now?: Date;
  excludeReservationId?: string;
}

/** A verified place in the inventory: booking times, resources to occupy (buffers applied) and the frozen quote. */
export interface Placement {
  startAt: Date;
  endAt: Date;
  quantity: number;
  allocation: { resourceIds: string[]; start: Date; end: Date } | null;
  sessionId: string | null;
  durationMinutes: number | null;
  checkIn: string | null;
  checkOut: string | null;
  quote: Quote;
}

/** Engine reasons that are the customer's request breaking a rule (422), not a sold-out time (409). */
const POLICY_REASONS: UReason[] = ['QUANTITY_TOO_LARGE', 'INVALID_DURATION', 'INVALID_DATES', 'MIN_NIGHTS', 'MAX_NIGHTS'];
const POLICY_MESSAGES: Partial<Record<UReason, string>> = {
  QUANTITY_TOO_LARGE: 'That quantity cannot be booked online',
  INVALID_DURATION: 'That duration is not offered',
  INVALID_DATES: 'Check-out must be after check-in',
  MIN_NIGHTS: 'The stay is shorter than the minimum number of nights',
  MAX_NIGHTS: 'The stay is longer than the maximum number of nights',
};

export function publicSlot(restaurantId: string, s: USlot, quantity: number, quote: Quote) {
  return {
    start: s.start,
    end: s.end,
    label_local: s.label_local,
    local_time: s.local_time,
    remaining: s.remaining,
    availability_token: availabilityToken(restaurantId, s.start, quantity),
    quote,
  };
}
export type PublicServiceSlot = ReturnType<typeof publicSlot>;

export const localDateOf = (d: Date | string, zone: string) =>
  (typeof d === 'string' ? DateTime.fromISO(d) : DateTime.fromJSDate(d)).setZone(zone).toISODate()!;

/**
 * Universal inventory: verifies a request against the pure engine with fresh data inside the
 * caller's transaction and occupies it. The database exclusion constraint stays the final guard
 * (callers retry the whole transaction on 23P01); session seats are counted under a row lock.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly ctx: UniversalContextService,
    private readonly allocations: AllocationService,
    private readonly audit: AuditService,
  ) {}

  /** Bookable for customers: active and online. Staff may book any active service. 404 otherwise. */
  async bookableService(tx: Tx, serviceId: string, staff = false): Promise<LoadedService> {
    const s = await this.ctx.loadService(tx, serviceId);
    if (!s || !s.active || (!staff && !s.onlineBookable)) throw Errors.notFound('Service');
    return s;
  }

  quote(service: LoadedService, args: { quantity: number; durationMinutes?: number; nightly?: { date: string; priceMinor: number }[] }) {
    return quoteFor(pricingRules(service), args);
  }

  /** Up to 3 bookable slots nearest the wanted start. */
  alternatives(r: Pick<Restaurant, 'id'>, service: LoadedService, input: SlotSearchInput, wanted: Date) {
    const result = computeSlots(input);
    const duration = resolveDuration(engineRules(service), input.durationMinutes) ?? service.durationMinutes;
    const q = this.quote(service, { quantity: input.quantity, durationMinutes: duration });
    return [...result.slots]
      .sort((a, b) => Math.abs(Date.parse(a.start) - wanted.getTime()) - Math.abs(Date.parse(b.start) - wanted.getTime()))
      .slice(0, 3)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((s) => publicSlot(r.id, s, input.quantity, q));
  }

  private unavailable(reason: UReason | undefined | null, alternatives: unknown[] = []): AppError {
    if (reason && POLICY_REASONS.includes(reason)) return Errors.policy(POLICY_MESSAGES[reason] ?? 'Not bookable', { reason });
    return Errors.slotUnavailable({ reason: reason ?? null, alternatives });
  }

  async place(tx: Tx, restaurant: Restaurant, service: LoadedService, req: ServiceRequest, o: PlaceOptions = {}): Promise<Placement> {
    const now = o.now ?? new Date();
    switch (service.model) {
      case 'TIME_SLOT':
      case 'RESOURCE_WINDOW':
        return this.placeSlot(tx, restaurant, service, req, { ...o, now });
      case 'CAPACITY_SESSION':
        return this.placeSession(tx, restaurant, service, req, { ...o, now });
      case 'NIGHTLY_STAY':
        return this.placeStay(tx, restaurant, service, req, { ...o, now });
      default:
        throw Errors.notFound('Service');
    }
  }

  private async placeSlot(tx: Tx, r: Restaurant, service: LoadedService, req: ServiceRequest, o: PlaceOptions & { now: Date }): Promise<Placement> {
    if (!req.start) throw Errors.validation([{ path: 'start', message: 'start is required for this service' }]);
    const wanted = new Date(req.start);
    const input = await this.ctx.slotInput(tx, r, service, localDateOf(wanted, r.timeZone), {
      quantity: req.quantity,
      durationMinutes: req.durationMinutes,
      preferredResourceId: req.resourceId,
      staff: o.staff,
      now: o.now,
      excludeReservationId: o.excludeReservationId,
    });
    if (req.resourceId && !input.roles.some((role) => role.resourceIds.includes(req.resourceId!))) throw Errors.notFound('Resource');
    const picked = pickSlot({ ...input, start: req.start });
    if (!picked) {
      const res = computeSlots(input);
      const reason = res.reason && res.reason !== 'FULLY_BOOKED' ? res.reason : res.slots.length ? null : res.reason;
      throw this.unavailable(reason, o.staff ? [] : this.alternatives(r, service, input, wanted));
    }
    const duration = resolveDuration(engineRules(service), req.durationMinutes)!;
    const occ = occupancy(service, picked.start, picked.end);
    return {
      startAt: picked.start,
      endAt: picked.end,
      quantity: req.quantity,
      allocation: { resourceIds: picked.resourceIds, start: occ.start, end: occ.end },
      sessionId: null,
      durationMinutes: duration,
      checkIn: null,
      checkOut: null,
      quote: this.quote(service, { quantity: req.quantity, durationMinutes: duration }),
    };
  }

  private async placeSession(tx: Tx, r: Restaurant, service: LoadedService, req: ServiceRequest, o: PlaceOptions & { now: Date }): Promise<Placement> {
    if (!req.sessionId) throw Errors.validation([{ path: 'session_id', message: 'session_id is required for this service' }]);
    // Serialise every seat change of this session: the lock is held until our transaction commits.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Session" WHERE id = ${req.sessionId} FOR UPDATE`;
    const session = locked.length ? await tx.session.findUnique({ where: { id: req.sessionId } }) : null;
    if (!session || session.serviceId !== service.id) throw Errors.notFound('Session');
    const booked = (await this.ctx.bookedSeats(tx, [session.id], o.excludeReservationId)).get(session.id) ?? 0;
    const avail = sessionAvailability({ ...session, booked }, engineRules(service), o.now, r.timeZone, req.quantity, o.staff);
    if (!avail.bookable) {
      const alternatives = o.staff ? [] : await this.sessionAlternatives(tx, r, service, session.startAt, req.quantity, o.now);
      throw this.unavailable(avail.reason ?? 'FULLY_BOOKED', alternatives);
    }
    return {
      startAt: session.startAt,
      endAt: session.endAt,
      quantity: req.quantity,
      allocation: null,
      sessionId: session.id,
      durationMinutes: Math.round((session.endAt.getTime() - session.startAt.getTime()) / 60_000),
      checkIn: null,
      checkOut: null,
      quote: this.quote(service, { quantity: req.quantity }),
    };
  }

  /** Next 3 bookable sessions of the service after (or around) the wanted one. */
  private async sessionAlternatives(tx: Tx, r: Restaurant, service: LoadedService, around: Date, quantity: number, now: Date) {
    const sessions = await tx.session.findMany({
      where: { serviceId: service.id, status: 'SCHEDULED', startAt: { gte: new Date(Math.max(now.getTime(), around.getTime() - 7 * 86_400_000)) } },
      orderBy: { startAt: 'asc' },
      take: 30,
    });
    const booked = await this.ctx.bookedSeats(tx, sessions.map((s) => s.id));
    return sessions
      .map((s) => ({ s, a: sessionAvailability({ ...s, booked: booked.get(s.id) ?? 0 }, engineRules(service), now, r.timeZone, quantity) }))
      .filter((x) => x.a.bookable)
      .slice(0, 3)
      .map(({ s, a }) => ({ session_id: s.id, start: s.startAt.toISOString(), end: s.endAt.toISOString(), label_local: a.label_local, remaining: a.remaining }));
  }

  private async placeStay(tx: Tx, r: Restaurant, service: LoadedService, req: ServiceRequest, o: PlaceOptions & { now: Date }): Promise<Placement> {
    if (!req.checkIn || !req.checkOut) throw Errors.validation([{ path: 'check_in', message: 'check_in and check_out are required for this service' }]);
    const input = await this.ctx.stayInput(tx, r, service, { checkIn: req.checkIn, checkOut: req.checkOut }, {
      quantity: req.quantity,
      staff: o.staff,
      now: o.now,
      excludeReservationId: o.excludeReservationId,
    });
    const res = stayCheck(input);
    if (!res.available || !res.start || !res.end) throw this.unavailable(res.reason ?? 'FULLY_BOOKED', []);
    return {
      startAt: res.start,
      endAt: res.end,
      quantity: req.quantity,
      allocation: { resourceIds: res.roomIds, start: res.start, end: res.end },
      sessionId: null,
      durationMinutes: null,
      checkIn: req.checkIn,
      checkOut: req.checkOut,
      quote: this.quote(service, { quantity: req.quantity, nightly: res.nightly }),
    };
  }

  /** Occupy the placement's resources for a reservation (no-op for sessions: seats are counted). */
  async occupy(tx: Tx, restaurantId: string, reservationId: string, p: Placement) {
    // Insert in one global order (sorted ids): concurrent multi-resource holds then wait on each
    // other in the same order and cannot deadlock; the exclusion constraint decides who wins.
    if (p.allocation && p.allocation.resourceIds.length)
      await this.allocations.allocateResources(tx, restaurantId, { reservationId }, [...p.allocation.resourceIds].sort(), p.allocation.start, p.allocation.end);
  }

  /** Reservation columns that describe a placement (shared by create and reschedule). */
  placementColumns(p: Placement) {
    return {
      partySize: p.quantity,
      startAt: p.startAt,
      endAt: p.endAt,
      sessionId: p.sessionId,
      durationMinutes: p.durationMinutes,
      checkIn: p.checkIn,
      checkOut: p.checkOut,
      priceMinor: p.quote.total_minor,
      currency: p.quote.currency,
      quote: p.quote as unknown as Prisma.InputJsonValue,
    } satisfies Prisma.ReservationUncheckedUpdateInput;
  }

  /** Create a HELD reservation for a placement and occupy its resources (same tx). */
  async hold(
    tx: Tx,
    restaurant: Restaurant,
    service: LoadedService,
    p: Placement,
    opts: { source: BookingSource; holdMinutes: number | null; actor: Actor; now?: Date; guestId?: string | null; note?: string | null },
  ): Promise<Reservation> {
    const now = opts.now ?? new Date();
    const reservation = await tx.reservation.create({
      data: {
        restaurantId: restaurant.id,
        serviceId: service.id,
        model: service.model,
        status: 'HELD',
        source: opts.source,
        guestId: opts.guestId ?? null,
        note: opts.note ?? null,
        holdToken: randomToken(),
        manageToken: randomToken(),
        holdExpiresAt: opts.holdMinutes === null ? null : new Date(now.getTime() + opts.holdMinutes * 60_000),
        ...this.placementColumns(p),
      },
    });
    await this.occupy(tx, restaurant.id, reservation.id, p);
    await this.audit.record(tx, restaurant.id, opts.actor, 'reservation.held', 'Reservation', reservation.id, undefined, {
      status: 'HELD',
      serviceId: service.id,
      start: p.startAt,
      quantity: p.quantity,
      sessionId: p.sessionId,
      checkIn: p.checkIn,
      checkOut: p.checkOut,
      resourceIds: p.allocation?.resourceIds ?? [],
    });
    return reservation;
  }
}
