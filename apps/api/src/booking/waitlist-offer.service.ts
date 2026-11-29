import { Injectable, Logger } from '@nestjs/common';
import type { Reservation, Restaurant, WaitlistEntry } from '@prisma/client';
import { DateTime } from 'luxon';
import { computeAvailability, computeSlots, pickTable, WAITLIST_OFFER_MINUTES } from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AppError } from '../common/errors';
import { randomToken } from '../common/crypto';
import { AllocationService } from '../core/allocation.service';
import { AuditService, SYSTEM_ACTOR, type Actor } from '../core/audit.service';
import { BookingContextService } from '../core/booking-context.service';
import { OutboxService } from '../core/outbox.service';
import { withExclusionRetry } from './booking.util';
import { InventoryService, localDateOf, type Placement } from './inventory.service';
import { UniversalContextService, type LoadedService } from './universal-context.service';

/** Is local HH:mm inside the entry's preferred window (inclusive start, inclusive end)? */
const inWindow = (e: Pick<WaitlistEntry, 'preferredFrom' | 'preferredTo'>, hhmm: string) =>
  (!e.preferredFrom || hhmm >= e.preferredFrom) && (!e.preferredTo || hhmm <= e.preferredTo);

const CANDIDATES_PER_TRIGGER = 20;

/**
 * Turns freed inventory into a waitlist offer: a HELD reservation (WAITLIST_OFFER_MINUTES) for the
 * first matching WAITING entry that fits, entry -> OFFERED, and a `waitlist.offered.v1` event that
 * the worker turns into the email/SMS with the claim link. Used by the worker (automatic) and by
 * staff (manual offer). Offers per tenant are serialised with an advisory lock, and each trigger
 * event is processed at most once (audit row keyed by the event id).
 */
@Injectable()
export class WaitlistOfferService {
  private readonly log = new Logger('Waitlist');

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly ctx: UniversalContextService,
    private readonly tables: BookingContextService,
    private readonly allocations: AllocationService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private lock(tx: Tx, restaurantId: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`waitlist:${restaurantId}`}))`;
  }

  /**
   * Inventory freed by `reservationId` (cancelled / rejected / expired). Offers it to the first
   * matching entry. Safe under duplicate delivery of the same event. Returns the offered entry.
   */
  async onInventoryFreed(event: { id: string; restaurantId: string }, reservationId: string): Promise<WaitlistEntry | null> {
    const restaurant = await this.prisma.system.restaurant.findUnique({ where: { id: event.restaurantId } });
    if (!restaurant) return null;
    return withExclusionRetry(
      () =>
        this.prisma.tenantTx(restaurant.id, async (tx) => {
          await this.lock(tx, restaurant.id);
          const done = await tx.auditLog.findFirst({ where: { action: 'waitlist.trigger', entityId: event.id }, select: { id: true } });
          if (done) return null;
          await this.audit.record(tx, restaurant.id, SYSTEM_ACTOR, 'waitlist.trigger', 'OutboxEvent', event.id, undefined, { reservationId });

          const freed = await tx.reservation.findUnique({ where: { id: reservationId } });
          if (!freed) return null;
          // A lapsed or cancelled offer closes its own entry before the next one is tried.
          await tx.waitlistEntry.updateMany({
            where: { offerReservationId: freed.id, status: 'OFFERED' },
            data: { status: freed.status === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED' },
          });
          const date = freed.checkIn ?? localDateOf(freed.startAt, restaurant.timeZone);
          const candidates = await tx.waitlistEntry.findMany({
            where: {
              status: 'WAITING',
              date,
              serviceId: freed.serviceId,
              ...(freed.sessionId ? { OR: [{ sessionId: freed.sessionId }, { sessionId: null }] } : {}),
            },
            orderBy: { createdAt: 'asc' },
            take: CANDIDATES_PER_TRIGGER,
          });
          for (const entry of candidates) {
            const offered = await this.offerEntry(tx, restaurant, entry, SYSTEM_ACTOR, event.id);
            if (offered) return offered;
          }
          return null;
        }),
      async () => null, // lost every race: inventory went to someone else, nothing to offer
    );
  }

  /** Staff "offer now" for one entry. Null when nothing fits right now. */
  async offerManually(restaurant: Restaurant, entryId: string, actor: Actor): Promise<WaitlistEntry | null> {
    return withExclusionRetry(
      () =>
        this.prisma.tenantTx(restaurant.id, async (tx) => {
          await this.lock(tx, restaurant.id);
          const entry = await tx.waitlistEntry.findUnique({ where: { id: entryId } });
          if (!entry || entry.status !== 'WAITING') return null;
          return this.offerEntry(tx, restaurant, entry, actor, null);
        }),
      async () => null,
    );
  }

  /** Try to reserve inventory for the entry; on success the entry is OFFERED and the event emitted. */
  async offerEntry(tx: Tx, restaurant: Restaurant, entry: WaitlistEntry, actor: Actor, triggerEventId: string | null): Promise<WaitlistEntry | null> {
    const now = new Date();
    const held = entry.serviceId ? await this.holdService(tx, restaurant, entry, now) : await this.holdTable(tx, restaurant, entry, now);
    if (!held) return null;
    const offerExpiresAt = held.holdExpiresAt!;
    const updated = await tx.waitlistEntry.update({
      where: { id: entry.id },
      data: { status: 'OFFERED', offerReservationId: held.id, offerExpiresAt },
    });
    await this.audit.record(tx, restaurant.id, actor, 'waitlist.offered', 'WaitlistEntry', entry.id, { status: 'WAITING' }, {
      status: 'OFFERED',
      reservationId: held.id,
      offerExpiresAt,
      triggerEventId,
    });
    await this.outbox.emit(tx, restaurant.id, 'waitlist.offered.v1', {
      reservationId: held.id,
      waitlistEntryId: entry.id,
      version: held.version,
      offerExpiresAt: offerExpiresAt.toISOString(),
    });
    this.log.log(`offered ${held.id} to waitlist entry ${entry.id}`);
    return updated;
  }

  /** Inventory errors (409/422/404) mean "does not fit"; anything else is a real failure. */
  private async tryPlace(fn: () => Promise<Placement>): Promise<Placement | null> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AppError) return null;
      throw e;
    }
  }

  private async holdService(tx: Tx, r: Restaurant, entry: WaitlistEntry, now: Date): Promise<Reservation | null> {
    const service = await this.ctx.loadService(tx, entry.serviceId!);
    if (!service || !service.active) return null;
    const p = await this.placementFor(tx, r, service, entry, now);
    if (!p) return null;
    return this.inventory.hold(tx, r, service, p, { source: 'HOSTED', holdMinutes: WAITLIST_OFFER_MINUTES, actor: SYSTEM_ACTOR, now, note: entry.note });
  }

  private async placementFor(tx: Tx, r: Restaurant, service: LoadedService, entry: WaitlistEntry, now: Date): Promise<Placement | null> {
    const quantity = entry.partySize;
    switch (service.model) {
      case 'TIME_SLOT':
      case 'RESOURCE_WINDOW': {
        const input = await this.ctx.slotInput(tx, r, service, entry.date, { quantity, now });
        const slot = computeSlots(input).slots.find((s) => inWindow(entry, s.local_time));
        return slot ? this.tryPlace(() => this.inventory.place(tx, r, service, { quantity, start: slot.start }, { now })) : null;
      }
      case 'CAPACITY_SESSION': {
        const zone = r.timeZone;
        const day = DateTime.fromISO(entry.date, { zone });
        const sessions = entry.sessionId
          ? await tx.session.findMany({ where: { id: entry.sessionId, status: 'SCHEDULED' } })
          : await tx.session.findMany({
              where: { serviceId: service.id, status: 'SCHEDULED', startAt: { gte: day.startOf('day').toJSDate(), lt: day.plus({ days: 1 }).startOf('day').toJSDate() } },
              orderBy: { startAt: 'asc' },
            });
        for (const s of sessions) {
          if (!entry.sessionId && !inWindow(entry, DateTime.fromJSDate(s.startAt).setZone(zone).toFormat('HH:mm'))) continue;
          const p = await this.tryPlace(() => this.inventory.place(tx, r, service, { quantity, sessionId: s.id }, { now }));
          if (p) return p;
        }
        return null;
      }
      case 'NIGHTLY_STAY': {
        const checkOut = DateTime.fromISO(entry.date, { zone: 'UTC' }).plus({ days: Math.max(1, service.minNights) }).toISODate()!;
        return this.tryPlace(() => this.inventory.place(tx, r, service, { quantity, checkIn: entry.date, checkOut }, { now }));
      }
      default:
        return null;
    }
  }

  /** Restaurant entry (no service): first free table slot inside the preferred window. */
  private async holdTable(tx: Tx, r: Restaurant, entry: WaitlistEntry, now: Date): Promise<Reservation | null> {
    const rules = await tx.bookingRules.findUnique({ where: { restaurantId: r.id } });
    if (!rules) return null;
    const engine = await this.tables.engineInput(tx, r, entry.date, entry.partySize, { now });
    const slot = computeAvailability(engine).slots.find((s) => inWindow(entry, s.local_time));
    if (!slot) return null;
    const picked = pickTable({ ...engine, start: slot.start });
    if (!picked) return null;
    const reservation = await tx.reservation.create({
      data: {
        restaurantId: r.id,
        tableId: picked.table.id,
        areaId: picked.table.areaId,
        partySize: entry.partySize,
        startAt: picked.start,
        endAt: picked.end,
        status: 'HELD',
        source: 'HOSTED',
        note: entry.note,
        holdToken: randomToken(),
        manageToken: randomToken(),
        holdExpiresAt: new Date(now.getTime() + WAITLIST_OFFER_MINUTES * 60_000),
      },
    });
    await this.allocations.allocate(tx, r.id, reservation.id, picked.table.id, picked.start, picked.end);
    await this.audit.record(tx, r.id, SYSTEM_ACTOR, 'reservation.held', 'Reservation', reservation.id, undefined, {
      status: 'HELD',
      start: picked.start,
      partySize: entry.partySize,
      waitlistEntryId: entry.id,
    });
    return reservation;
  }
}
