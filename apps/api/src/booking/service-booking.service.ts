import { Injectable } from '@nestjs/common';
import type { BookingSource, Guest, Payment, Prisma, Reservation, Restaurant } from '@prisma/client';
import {
  APPROVAL_HOURS,
  HOLD_MINUTES,
  PAYMENT_HOLD_MINUTES,
  SELF_CANCELLABLE_STATUSES,
  type CreateServiceHoldInput,
  type Quote,
  type ReservationStatus,
} from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AppError, Errors } from '../common/errors';
import { AllocationService } from '../core/allocation.service';
import { AuditService, GUEST_ACTOR, type Actor } from '../core/audit.service';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { PaymentsService } from '../payments/payments.service';
import { bookingReference, depositFor, labelLocal, manageUrl, selfService, toPublicBooking } from '../public/mappers';
import { buildIcs, icsUidFor } from '../public/ics';
import { ServiceAvailabilityCache, serviceRef, withExclusionRetry } from './booking.util';
import { checkCustomFields, upsertGuest } from './guests';
import { InventoryService, type Placement, type ServiceRequest } from './inventory.service';
import { type LoadedService } from './universal-context.service';
import { bookingSummary } from './wording';

export interface AdminServiceBookingInput {
  serviceId: string;
  quantity: number;
  start?: string;
  durationMinutes?: number;
  resourceId?: string;
  sessionId?: string;
  checkIn?: string;
  checkOut?: string;
  source: BookingSource;
  guest: { name: string; email?: string; phone?: string };
  note?: string;
  customFields?: Record<string, string | number | boolean>;
}

export interface ServiceMoveInput {
  start?: string;
  durationMinutes?: number;
  resourceId?: string;
  sessionId?: string;
  checkIn?: string;
  checkOut?: string;
  quantity?: number;
  note?: string;
}

type BookingRow = Reservation & { guest: Guest | null; payments: Payment[] };
const MOVABLE: ReservationStatus[] = ['CONFIRMED', 'PENDING_APPROVAL'];
const STAFF_MOVABLE: ReservationStatus[] = ['CONFIRMED', 'PENDING_APPROVAL', 'PENDING_PAYMENT', 'CHECKED_IN'];

const paidMinor = (payments: Payment[]) => payments.filter((p) => p.status === 'SUCCEEDED').reduce((s, p) => s + p.amountMinor, 0);

/**
 * Universal (service) bookings for every non-table model: holds, confirmation, self-service
 * manage (reschedule / cancel / .ics) and staff-entered bookings and moves.
 */
@Injectable()
export class ServiceBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly allocations: AllocationService,
    private readonly state: ReservationStateService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly payments: PaymentsService,
    private readonly cache: ServiceAvailabilityCache,
  ) {}

  /** Drop cached service availability for a tenant (any booking change). */
  invalidate(restaurantId: string) {
    this.cache.invalidate(restaurantId);
  }

  /* ---------------- holds ---------------- */

  static requestOf(i: CreateServiceHoldInput): ServiceRequest {
    return {
      quantity: i.quantity,
      start: i.start,
      durationMinutes: i.duration_minutes,
      resourceId: i.resource_id,
      sessionId: i.session_id,
      checkIn: i.check_in,
      checkOut: i.check_out,
    };
  }

  async createHold(r: Restaurant, input: CreateServiceHoldInput, source: BookingSource) {
    const req = ServiceBookingService.requestOf(input);
    const place = (tx: Tx) => this.inventory.bookableService(tx, input.service_id).then((s) => this.inventory.place(tx, r, s, req).then((p) => ({ s, p })));
    const { reservation, service } = await withExclusionRetry(
      () =>
        this.prisma.tenantTx(r.id, async (tx) => {
          const { s, p } = await place(tx);
          const reservation = await this.inventory.hold(tx, r, s, p, { source, holdMinutes: HOLD_MINUTES, actor: GUEST_ACTOR });
          return { reservation, service: s };
        }),
      async () => {
        // Every retry lost the race: answer with fresh reasons and alternatives.
        await this.prisma.tenantTx(r.id, place);
        throw Errors.slotUnavailable({ reason: null, alternatives: [] });
      },
    );
    this.cache.invalidate(r.id);
    return this.holdView(reservation, service);
  }

  holdView(res: Reservation, service: Pick<LoadedService, 'id' | 'name' | 'model'>) {
    const quote = res.quote as unknown as Quote | null;
    const due = quote?.due_now_minor ?? 0;
    return {
      hold_id: bookingReference(res.id),
      hold_token: res.holdToken!,
      expires_at: res.holdExpiresAt?.toISOString() ?? null,
      start: res.startAt.toISOString(),
      end: res.endAt.toISOString(),
      party_size: res.partySize,
      quantity: res.partySize,
      service: serviceRef(service),
      session_id: res.sessionId,
      duration_minutes: res.durationMinutes,
      check_in: res.checkIn,
      check_out: res.checkOut,
      quote,
      deposit_required: due > 0,
      deposit: due > 0 ? { amount_minor: due, currency: quote!.currency } : null,
    };
  }

  /** GET /v1/public/booking-holds/{token}: summary of a live hold (restaurant or service), e.g. for the waitlist claim page. */
  async holdSummary(r: Restaurant, token: string) {
    return this.prisma.tenantTx(r.id, async (tx) => {
      const res = await tx.reservation.findUnique({ where: { holdToken: token } });
      if (!res) throw Errors.notFound('Hold');
      if (res.status === 'EXPIRED' || (res.status === 'HELD' && res.holdExpiresAt && res.holdExpiresAt <= new Date())) throw Errors.holdExpired();
      const offer = await tx.waitlistEntry.findFirst({ where: { offerReservationId: res.id }, select: { status: true } });
      const common = {
        status: res.status,
        label_local: labelLocal(res.startAt, r.timeZone),
        time_zone: r.timeZone,
        waitlist_offer: offer !== null,
        restaurant: { slug: r.slug, name: r.name, time_zone: r.timeZone },
      };
      if (res.serviceId) {
        const service = await tx.service.findUniqueOrThrow({ where: { id: res.serviceId } });
        return { ...this.holdView(res, service), ...common, hold_token: token };
      }
      const rules = await tx.bookingRules.findUnique({ where: { restaurantId: r.id } });
      const deposit = rules ? depositFor(rules, res.partySize) : null;
      return {
        hold_id: bookingReference(res.id),
        hold_token: token,
        expires_at: res.holdExpiresAt?.toISOString() ?? null,
        start: res.startAt.toISOString(),
        end: res.endAt.toISOString(),
        party_size: res.partySize,
        quantity: res.partySize,
        service: null,
        quote: null,
        deposit_required: deposit !== null,
        deposit,
        ...common,
      };
    });
  }

  /**
   * Second half of POST /v1/public/bookings for a service hold (inside the caller's tx, guest
   * already upserted): intake answers, then PENDING_PAYMENT (amount due now) or
   * PENDING_APPROVAL (needs staff approval) or CONFIRMED.
   */
  async confirmHeld(
    tx: Tx,
    held: Reservation,
    extra: Prisma.ReservationUncheckedUpdateManyInput,
    customFields: Record<string, unknown> | undefined,
    now: Date,
  ): Promise<{ reservation: Reservation; payment: Payment | null; serviceName: string }> {
    const service = await tx.service.findUnique({ where: { id: held.serviceId! } });
    if (!service) throw Errors.notFound('Service');
    const fields = { ...extra, customFields: checkCustomFields(service.intakeFields, customFields) };
    const quote = held.quote as unknown as Quote | null;
    const due = quote?.due_now_minor ?? 0;
    let reservation: Reservation;
    let payment: Payment | null = null;
    if (due > 0) {
      reservation = await this.state.transition(tx, held, 'PENDING_PAYMENT', GUEST_ACTOR, {
        now,
        extra: { ...fields, holdExpiresAt: new Date(now.getTime() + PAYMENT_HOLD_MINUTES * 60_000) },
      });
      payment = await this.payments.createPendingPayment(tx, reservation, due, quote!.currency);
    } else if (service.requiresApproval) {
      reservation = await this.state.transition(tx, held, 'PENDING_APPROVAL', GUEST_ACTOR, {
        now,
        extra: { ...fields, holdExpiresAt: null, approvalExpiresAt: new Date(now.getTime() + APPROVAL_HOURS * 3_600_000) },
      });
    } else {
      reservation = await this.state.transition(tx, held, 'CONFIRMED', GUEST_ACTOR, { now, extra: { ...fields, holdExpiresAt: null } });
    }
    return { reservation, payment, serviceName: service.name };
  }

  /* ---------------- views ---------------- */

  /** Resource names shown for a booking: its own allocations (current set), or the session's instructor. */
  async resourcesFor(tx: Tx, res: Pick<Reservation, 'id' | 'sessionId'>): Promise<{ name: string; type: string }[]> {
    const allocs = await tx.resourceAllocation.findMany({
      where: { reservationId: res.id },
      include: { resource: { select: { name: true, type: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const active = allocs.filter((a) => a.active);
    const latest = allocs[0]?.createdAt.getTime();
    const shown = active.length ? active : allocs.filter((a) => a.createdAt.getTime() === latest);
    const out = shown.map((a) => ({ name: a.resource.name, type: a.resource.type }));
    if (res.sessionId) {
      const session = await tx.session.findUnique({ where: { id: res.sessionId }, select: { resourceId: true } });
      if (session?.resourceId) {
        const ins = await tx.resource.findUnique({ where: { id: session.resourceId }, select: { name: true, type: true } });
        if (ins) out.push({ name: ins.name, type: ins.type });
      }
    }
    return out.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  }

  private async findByManageToken(tx: Tx, manageToken: string): Promise<BookingRow> {
    const res = await tx.reservation.findUnique({ where: { manageToken }, include: { guest: true, payments: true } });
    if (!res || !res.serviceId) throw Errors.notFound('Booking');
    return res;
  }

  async publicView(tx: Tx, r: Restaurant, res: BookingRow) {
    const service = await tx.service.findUnique({ where: { id: res.serviceId! } });
    return toPublicBooking(res, r, null, new Date(), { service, resources: await this.resourcesFor(tx, res) });
  }

  loadBooking(r: Restaurant, manageToken: string) {
    return this.prisma.tenantTx(r.id, async (tx) => this.publicView(tx, r, await this.findByManageToken(tx, manageToken)));
  }

  /* ---------------- manage by token ---------------- */

  async reschedule(r: Restaurant, manageToken: string, input: ServiceMoveInput) {
    await withExclusionRetry(
      () =>
        this.prisma.tenantTx(r.id, async (tx) => {
          const res = await this.findByManageToken(tx, manageToken);
          const service = await this.inventory.bookableService(tx, res.serviceId!);
          if (!MOVABLE.includes(res.status)) throw Errors.invalidTransition(res.status, res.status);
          if (!selfService(res, service.cancelCutoffMinutes).beforeCutoff)
            throw Errors.policy('Too close to the booking time to change it online, please contact the business', { phone: r.phone });
          await this.moveTo(tx, r, res, service, { ...input, quantity: undefined, resourceId: undefined }, GUEST_ACTOR, false);
        }),
      async () => {
        throw Errors.slotUnavailable({ reason: null, alternatives: [] });
      },
    );
    this.cache.invalidate(r.id);
    return this.loadBooking(r, manageToken);
  }

  async cancel(r: Restaurant, manageToken: string, reason?: string) {
    await this.prisma.tenantTx(r.id, async (tx) => {
      const res = await this.findByManageToken(tx, manageToken);
      if (res.status === 'CANCELLED') return; // idempotent
      if (!SELF_CANCELLABLE_STATUSES.includes(res.status)) throw Errors.invalidTransition(res.status, 'CANCELLED');
      const service = await tx.service.findUniqueOrThrow({ where: { id: res.serviceId! } });
      if (!selfService(res, service.cancelCutoffMinutes).beforeCutoff)
        throw Errors.policy('Too close to the booking time to cancel online, please contact the business', { phone: r.phone });
      await this.state.transition(tx, res, 'CANCELLED', GUEST_ACTOR, { reason: reason ?? 'cancelled by customer' });
      await this.payments.refundIfPaid(tx, res.id, 'cancelled by customer');
    });
    this.cache.invalidate(r.id);
    return this.loadBooking(r, manageToken);
  }

  async ics(r: Restaurant, manageToken: string) {
    return this.prisma.tenantTx(r.id, async (tx) => {
      const res = await this.findByManageToken(tx, manageToken);
      const service = await tx.service.findUnique({ where: { id: res.serviceId! } });
      const resources = await this.resourcesFor(tx, res);
      const staffName = resources.find((x) => x.type === 'STAFF')?.name ?? null;
      const ref = bookingReference(res.id);
      const url = manageUrl(res.manageToken);
      const summary = bookingSummary({ model: res.model, serviceName: service?.name, staffName, partySize: res.partySize, restaurantName: r.name });
      const status = res.status === 'CANCELLED' || res.status === 'REJECTED' || res.status === 'EXPIRED' ? 'CANCELLED' : ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'].includes(res.status) ? 'CONFIRMED' : 'TENTATIVE';
      return {
        filename: `${ref}.ics`,
        body: buildIcs({
          uid: icsUidFor(res.id),
          start: res.startAt,
          end: res.endAt,
          sequence: res.version,
          status,
          summary,
          location: r.address,
          description: `Booking ${ref}: ${summary}.\nManage or cancel: ${url}`,
          url,
        }),
      };
    });
  }

  /* ---------------- moves (customer and staff) ---------------- */

  /**
   * Move a booking to a new place in ONE transaction: the new inventory is verified with the
   * booking's own allocations / seats excluded, then old allocations are released and the new
   * ones inserted. Any conflict (engine or exclusion constraint) rolls the whole tx back, so the
   * original booking stays exactly as it was.
   */
  async moveTo(tx: Tx, r: Restaurant, res: BookingRow, service: LoadedService, input: ServiceMoveInput, actor: Actor, staff: boolean) {
    const quantity = input.quantity ?? res.partySize;
    const req: ServiceRequest = {
      quantity,
      start: input.start ?? (service.model === 'TIME_SLOT' || service.model === 'RESOURCE_WINDOW' ? res.startAt.toISOString() : undefined),
      durationMinutes: input.durationMinutes ?? res.durationMinutes ?? undefined,
      resourceId: input.resourceId,
      sessionId: input.sessionId ?? res.sessionId ?? undefined,
      checkIn: input.checkIn ?? res.checkIn ?? undefined,
      checkOut: input.checkOut ?? res.checkOut ?? undefined,
    };
    if (service.model === 'RESOURCE_WINDOW' && input.durationMinutes === undefined) req.durationMinutes = res.durationMinutes ?? undefined;
    const p = await this.placeKeepingStaff(tx, r, res, service, req, staff);

    // Same length and quantity keeps the frozen price; anything else is re-quoted.
    const keepQuote = service.model !== 'NIGHTLY_STAY' && quantity === res.partySize && p.durationMinutes === res.durationMinutes && res.quote !== null;
    if (keepQuote) p.quote = res.quote as unknown as Quote;
    if (!staff && p.quote.due_now_minor > paidMinor(res.payments))
      throw Errors.policy('This change needs an additional payment, please contact the business to change it', { phone: r.phone });

    await this.allocations.release(tx, res.id);
    await this.inventory.occupy(tx, r.id, res.id, p);
    const ok = await tx.reservation.updateMany({
      where: { id: res.id, version: res.version, status: res.status },
      data: { ...this.inventory.placementColumns(p), ...(input.note !== undefined ? { note: input.note } : {}), version: { increment: 1 } },
    });
    if (ok.count !== 1) throw new AppError('SLOT_UNAVAILABLE', 409, 'This booking was just changed by someone else. Reload and try again.', { reason: 'CHANGED_CONCURRENTLY' });
    const after = await tx.reservation.findUniqueOrThrow({ where: { id: res.id } });
    const before = { start: res.startAt, end: res.endAt, quantity: res.partySize, sessionId: res.sessionId, checkIn: res.checkIn, checkOut: res.checkOut };
    const now = { start: after.startAt, end: after.endAt, quantity: after.partySize, sessionId: after.sessionId, checkIn: after.checkIn, checkOut: after.checkOut };
    await this.audit.record(tx, r.id, actor, 'reservation.rescheduled', 'Reservation', res.id, before, { ...now, resourceIds: p.allocation?.resourceIds ?? [] });
    await this.outbox.emit(tx, r.id, 'reservation.rescheduled.v1', { reservationId: res.id, version: after.version, from: before, to: now });
    return after;
  }

  /** Prefer the booking's current staff member when moving an appointment; fall back to anyone free. */
  private async placeKeepingStaff(tx: Tx, r: Restaurant, res: Reservation, service: LoadedService, req: ServiceRequest, staff: boolean): Promise<Placement> {
    const opts = { staff, excludeReservationId: res.id };
    if (req.resourceId || service.model !== 'TIME_SLOT') return this.inventory.place(tx, r, service, req, opts);
    const current = await this.allocations.resourcesOf(tx, res.id);
    const staffIds = new Set(service.links.filter((l) => l.resource.type === 'STAFF').map((l) => l.resourceId));
    const keep = current.find((a) => a.active && staffIds.has(a.resourceId))?.resourceId;
    if (!keep) return this.inventory.place(tx, r, service, req, opts);
    try {
      return await this.inventory.place(tx, r, service, { ...req, resourceId: keep }, opts);
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== 'SLOT_UNAVAILABLE') throw e;
      return this.inventory.place(tx, r, service, req, opts);
    }
  }

  /* ---------------- staff ---------------- */

  /** Staff-entered booking (phone, walk-in): skips notice, booking window and hours, never conflicts. Returns the id. */
  async adminCreate(r: Restaurant, input: AdminServiceBookingInput, actor: Actor): Promise<string> {
    const id = await withExclusionRetry(
      () =>
        this.prisma.tenantTx(r.id, async (tx) => {
          const service = await this.inventory.bookableService(tx, input.serviceId, true);
          const p = await this.inventory.place(tx, r, service, {
            quantity: input.quantity,
            start: input.start,
            durationMinutes: input.durationMinutes,
            resourceId: input.resourceId,
            sessionId: input.sessionId,
            checkIn: input.checkIn,
            checkOut: input.checkOut,
          }, { staff: true });
          const customFields = checkCustomFields(service.intakeFields, input.customFields, true);
          const guest = await upsertGuest(tx, r.id, input.guest);
          const held = await this.inventory.hold(tx, r, service, p, { source: input.source, holdMinutes: null, actor, guestId: guest.id, note: input.note });
          await this.state.transition(tx, held, 'CONFIRMED', actor, { extra: { customFields, holdExpiresAt: null } });
          return held.id;
        }),
      async () => {
        throw Errors.slotUnavailable();
      },
    );
    this.cache.invalidate(r.id);
    return id;
  }

  /** Staff move / edit of a service booking (staff rules: no notice, window or hours, conflicts still enforced). */
  async adminMove(r: Restaurant, id: string, input: ServiceMoveInput, actor: Actor) {
    await withExclusionRetry(
      () =>
        this.prisma.tenantTx(r.id, async (tx) => {
          const res = await tx.reservation.findUnique({ where: { id }, include: { guest: true, payments: true } });
          if (!res || !res.serviceId) throw Errors.notFound('Booking');
          const moving = Object.entries(input).some(([k, v]) => k !== 'note' && v !== undefined);
          if (!moving) {
            if (input.note === undefined) return;
            const ok = await tx.reservation.updateMany({ where: { id, version: res.version }, data: { note: input.note, version: { increment: 1 } } });
            if (ok.count !== 1) throw Errors.slotUnavailable({ reason: 'CHANGED_CONCURRENTLY' });
            await this.audit.record(tx, r.id, actor, 'reservation.note_updated', 'Reservation', id, { note: res.note }, { note: input.note });
            return;
          }
          if (!STAFF_MOVABLE.includes(res.status)) throw Errors.policy(`A ${res.status.toLowerCase()} booking cannot be moved`);
          const service = await this.inventory.bookableService(tx, res.serviceId, true);
          await this.moveTo(tx, r, res, service, input, actor, true);
        }),
      async () => {
        throw Errors.slotUnavailable();
      },
    );
    this.cache.invalidate(r.id);
  }
}
