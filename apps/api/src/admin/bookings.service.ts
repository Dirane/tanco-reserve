import { Injectable } from '@nestjs/common';
import type { Guest, Payment, Prisma, Reservation, ReservationStatus, Restaurant } from '@prisma/client';
import { DateTime } from 'luxon';
import {
  adminBookingSchema,
  adminPatchBookingSchema,
  eligibleTables,
  findFreeTableAt,
  NO_SHOW_GRACE_MINUTES,
  statusChangeSchema,
  turnMinutesFor,
} from '@tanco/shared';
import type { z } from 'zod';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AllocationService } from '../core/allocation.service';
import { AuditService, type Actor } from '../core/audit.service';
import { BookingContextService } from '../core/booking-context.service';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { AppError, Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { PaymentsService } from '../payments/payments.service';
import { ServiceAvailabilityCache } from '../booking/booking.util';
import { dayBounds, reference, todayIn, withAllocationRetry } from './admin.util';

type Row = Reservation & { guest: Guest | null; payments: Payment[] };
const include = { guest: true, payments: { orderBy: { createdAt: 'desc' as const } } };
const HIDDEN_BY_DEFAULT: ReservationStatus[] = ['HELD', 'EXPIRED'];
/** Staff may back-fill a booking that started up to this long ago. */
const changedConcurrently = () =>
  new AppError('SLOT_UNAVAILABLE', 409, 'This booking was just changed by someone else. Reload and try again.', { reason: 'CHANGED_CONCURRENTLY' });
const MAX_PAST_MS = 24 * 60 * 60 * 1000;

/** Staff-side bookings: phone, walk-in, moves, status changes, the floor timeline. */
@Injectable()
export class AdminBookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: BookingContextService,
    private readonly allocations: AllocationService,
    private readonly state: ReservationStateService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly payments: PaymentsService,
    private readonly serviceCache: ServiceAvailabilityCache,
  ) {}

  /* ---------- Views ---------- */

  async serialize(tx: Tx, rows: Row[], zone: string) {
    const tableIds = [...new Set(rows.map((r) => r.tableId).filter((x): x is string => !!x))];
    const tables = tableIds.length
      ? await tx.diningTable.findMany({ where: { id: { in: tableIds } }, include: { area: { select: { name: true } } } })
      : [];
    const byId = new Map(tables.map((t) => [t.id, t]));
    const universal = await this.universalFields(tx, rows);
    return rows.map((r) => {
      const table = r.tableId ? byId.get(r.tableId) : undefined;
      const pay = r.payments[0];
      return {
        id: r.id,
        reference: reference(r.id),
        status: r.status,
        source: r.source,
        start: r.startAt.toISOString(),
        end: r.endAt.toISOString(),
        localTime: DateTime.fromJSDate(r.startAt).setZone(zone).toFormat('HH:mm'),
        partySize: r.partySize,
        tableId: r.tableId,
        tableName: table?.name ?? null,
        areaName: table?.area.name ?? null,
        note: r.note,
        guest: r.guest
          ? { id: r.guest.id, name: r.guest.name, email: r.guest.email, phone: r.guest.phone, visitCount: r.guest.visitCount, tags: r.guest.tags }
          : null,
        deposit: pay ? { amountMinor: pay.amountMinor, currency: pay.currency, status: pay.status, refundedMinor: pay.refundedMinor } : null,
        version: r.version,
        createdAt: r.createdAt.toISOString(),
        ...universal(r),
      };
    });
  }

  /** Universal booking fields for a page of rows, loaded in three batched queries (no N+1). */
  private async universalFields(tx: Tx, rows: Row[]) {
    const serviceIds = [...new Set(rows.map((r) => r.serviceId).filter((x): x is string => !!x))];
    const ids = rows.filter((r) => r.model !== 'TABLE_PARTY').map((r) => r.id);
    const sessionIds = [...new Set(rows.map((r) => r.sessionId).filter((x): x is string => !!x))];
    const [services, allocs, sessions] = await Promise.all([
      serviceIds.length ? tx.service.findMany({ where: { id: { in: serviceIds } }, select: { id: true, name: true } }) : [],
      ids.length
        ? tx.resourceAllocation.findMany({
            where: { reservationId: { in: ids } },
            include: { resource: { select: { id: true, name: true, type: true } } },
            orderBy: { createdAt: 'desc' },
          })
        : [],
      sessionIds.length ? tx.session.findMany({ where: { id: { in: sessionIds } }, select: { id: true, resourceId: true } }) : [],
    ]);
    const instructorIds = [...new Set(sessions.map((s) => s.resourceId).filter((x): x is string => !!x))];
    const instructors = instructorIds.length ? await tx.resource.findMany({ where: { id: { in: instructorIds } }, select: { id: true, name: true, type: true } }) : [];
    const serviceName = new Map(services.map((s) => [s.id, s.name]));
    const sessionInstructor = new Map(sessions.map((s) => [s.id, instructors.find((i) => i.id === s.resourceId) ?? null]));
    const byReservation = new Map<string, typeof allocs>();
    for (const a of allocs) byReservation.set(a.reservationId!, [...(byReservation.get(a.reservationId!) ?? []), a]);
    return (r: Row) => {
      const own = byReservation.get(r.id) ?? [];
      const active = own.filter((a) => a.active);
      const latest = own[0]?.createdAt.getTime();
      const shown = (active.length ? active : own.filter((a) => a.createdAt.getTime() === latest)).map((a) => a.resource);
      const instructor = r.sessionId ? sessionInstructor.get(r.sessionId) : null;
      return {
        model: r.model,
        serviceId: r.serviceId,
        serviceName: r.serviceId ? (serviceName.get(r.serviceId) ?? null) : null,
        sessionId: r.sessionId,
        quantity: r.partySize,
        durationMinutes: r.durationMinutes,
        checkIn: r.checkIn,
        checkOut: r.checkOut,
        resources: [...shown, ...(instructor ? [instructor] : [])].map((x) => ({ id: x.id, name: x.name, type: x.type })),
        quote: r.quote ?? null,
        priceMinor: r.priceMinor,
        currency: r.currency,
        customFields: r.customFields ?? null,
        approvalExpiresAt: r.approvalExpiresAt?.toISOString() ?? null,
        approvedAt: r.approvedAt?.toISOString() ?? null,
        rejectReason: r.rejectReason,
        checkedInAt: r.checkedInAt?.toISOString() ?? null,
      };
    };
  }

  /** Booking model by id (dispatch between table and service flows); 404 when unknown. */
  async modelOf(restaurant: Restaurant, id: string) {
    const row = await this.prisma.tenantTx(restaurant.id, (tx) => tx.reservation.findUnique({ where: { id }, select: { model: true } }));
    if (!row) throw Errors.notFound('Booking');
    return row.model;
  }

  /** One booking (admin detail view); 404 when unknown or another tenant's. */
  async detail(restaurant: Restaurant, id: string) {
    return this.prisma.tenantTx(restaurant.id, async (tx) => {
      const row = await tx.reservation.findUnique({ where: { id }, include });
      if (!row) throw Errors.notFound('Booking');
      return (await this.serialize(tx, [row], restaurant.timeZone))[0]!;
    });
  }

  /** Requests waiting for staff approval, oldest deadline first. */
  async approvals(restaurant: Restaurant) {
    return this.prisma.tenantTx(restaurant.id, async (tx) => {
      const rows = await tx.reservation.findMany({
        where: { restaurantId: restaurant.id, status: 'PENDING_APPROVAL' },
        include,
        orderBy: [{ approvalExpiresAt: 'asc' }, { startAt: 'asc' }],
        take: 500,
      });
      return { items: await this.serialize(tx, rows, restaurant.timeZone) };
    });
  }

  private async one(tx: Tx, id: string, zone: string) {
    const row = await tx.reservation.findUniqueOrThrow({ where: { id }, include });
    return (await this.serialize(tx, [row], zone))[0]!;
  }

  async list(restaurant: Restaurant, q: { date?: string; status?: ReservationStatus; source?: Reservation['source']; serviceId?: string }) {
    const zone = restaurant.timeZone;
    const date = q.date ?? todayIn(zone);
    const { from, to } = dayBounds(date, zone);
    return this.prisma.tenantTx(restaurant.id, async (tx) => {
      const rows = await tx.reservation.findMany({
        where: {
          restaurantId: restaurant.id,
          startAt: { gte: from, lt: to },
          ...(q.status ? { status: q.status } : { status: { notIn: HIDDEN_BY_DEFAULT } }),
          ...(q.source ? { source: q.source } : {}),
          ...(q.serviceId ? { serviceId: q.serviceId } : {}),
        },
        include,
        orderBy: { startAt: 'asc' },
      });
      const items = await this.serialize(tx, rows, zone);
      const counted = rows.filter((r) => r.status !== 'CANCELLED' && !HIDDEN_BY_DEFAULT.includes(r.status));
      const byStatus: Record<string, number> = {};
      for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      return {
        date,
        timeZone: zone,
        items,
        summary: { bookings: counted.length, covers: counted.reduce((s, r) => s + r.partySize, 0), byStatus },
      };
    });
  }

  /**
   * Search across dates with keyset (cursor) pagination, ordered by start time then id. The cursor is opaque
   * (base64url of the last row's start + id), so new bookings never shift a page the way offsets do.
   * `q` matches the guest's name, email or phone (case-insensitive) or a booking reference (TR-XXXXXX).
   */
  async search(
    restaurant: Restaurant,
    q: { from?: string; to?: string; q?: string; cursor?: string; limit?: number; status?: ReservationStatus; source?: Reservation['source']; serviceId?: string },
  ) {
    const zone = restaurant.timeZone;
    const limit = q.limit ?? 50;
    const from = q.from ? dayBounds(q.from, zone).from : undefined;
    const to = q.to ? dayBounds(q.to, zone).to : undefined;
    if (from && to && to <= from) throw Errors.validation([{ path: 'to', message: 'to must be on or after from' }]);
    let after: { s: Date; i: string } | undefined;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')) as { s?: unknown; i?: unknown };
        const s = new Date(String(c.s));
        if (typeof c.i !== 'string' || Number.isNaN(s.getTime())) throw new Error('shape');
        after = { s, i: c.i };
      } catch {
        throw Errors.validation([{ path: 'cursor', message: 'Invalid cursor' }]);
      }
    }
    const term = q.q?.trim();
    const ref = term && /^(TR-)?[A-Z0-9]{6}$/i.test(term) ? term.replace(/^TR-/i, '').toLowerCase() : null;
    const where: Prisma.ReservationWhereInput = {
      restaurantId: restaurant.id,
      ...(from || to ? { startAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
      ...(q.status ? { status: q.status } : { status: { notIn: HIDDEN_BY_DEFAULT } }),
      ...(q.source ? { source: q.source } : {}),
      ...(q.serviceId ? { serviceId: q.serviceId } : {}),
      ...(term
        ? {
            OR: [
              { guest: { is: { name: { contains: term, mode: 'insensitive' } } } },
              { guest: { is: { email: { contains: term, mode: 'insensitive' } } } },
              { guest: { is: { phone: { contains: term } } } },
              ...(ref ? [{ id: { endsWith: ref } }] : []),
            ],
          }
        : {}),
      ...(after ? { AND: [{ OR: [{ startAt: { gt: after.s } }, { startAt: after.s, id: { gt: after.i } }] }] } : {}),
    };
    return this.prisma.tenantTx(restaurant.id, async (tx) => {
      const rows = await tx.reservation.findMany({ where, include, orderBy: [{ startAt: 'asc' }, { id: 'asc' }], take: limit + 1 });
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nextCursor = rows.length > limit && last ? Buffer.from(JSON.stringify({ s: last.startAt.toISOString(), i: last.id })).toString('base64url') : null;
      return { timeZone: zone, items: await this.serialize(tx, page, zone), nextCursor, limit };
    });
  }

  async timeline(restaurant: Restaurant, date?: string) {
    const zone = restaurant.timeZone;
    const day = date ?? todayIn(zone);
    const { from, to } = dayBounds(day, zone);
    return this.prisma.tenantTx(restaurant.id, async (tx) => {
      const [areas, rows] = await Promise.all([
        tx.area.findMany({
          where: { restaurantId: restaurant.id },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: { tables: { where: { active: true } } },
        }),
        tx.reservation.findMany({
          where: { restaurantId: restaurant.id, startAt: { lt: to }, endAt: { gt: from }, status: { notIn: ['CANCELLED', 'EXPIRED'] }, tableId: { not: null } },
          include: { guest: { select: { name: true } } },
          orderBy: { startAt: 'asc' },
        }),
      ]);
      const byTable = new Map<string, typeof rows>();
      for (const r of rows) byTable.set(r.tableId!, [...(byTable.get(r.tableId!) ?? []), r]);
      return {
        date: day,
        timeZone: zone,
        areas: areas.map((a) => ({
          id: a.id,
          name: a.name,
          tables: a.tables
            .sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }))
            .map((t) => ({
              id: t.id,
              name: t.name,
              minSeats: t.minSeats,
              maxSeats: t.maxSeats,
              bookings: (byTable.get(t.id) ?? []).map((r) => ({
                id: r.id,
                start: r.startAt.toISOString(),
                end: (r.status === 'COMPLETED' && r.completedAt && r.completedAt < r.endAt ? r.completedAt : r.endAt).toISOString(),
                status: r.status,
                guestName: r.guest?.name ?? null,
                partySize: r.partySize,
              })),
            })),
        })),
      };
    });
  }

  /* ---------- Create (phone / walk-in / staff) ---------- */

  async create(restaurant: Restaurant, input: z.infer<typeof adminBookingSchema>, actor: Actor) {
    const zone = restaurant.timeZone;
    const now = new Date();
    const walkIn = input.source === 'WALK_IN';
    if (!input.start && !walkIn) throw Errors.validation([{ path: 'start', message: 'Start time is required (except for walk-ins)' }]);
    const start = input.start ? new Date(input.start) : now;
    if (start.getTime() < now.getTime() - MAX_PAST_MS) throw Errors.policy('That time is too far in the past');
    // A walk-in seated within a few minutes of now goes straight to SEATED.
    const seatNow = walkIn && Math.abs(start.getTime() - now.getTime()) <= 5 * 60_000;
    const date = DateTime.fromJSDate(start).setZone(zone).toISODate()!;

    return withAllocationRetry(() =>
      this.prisma.tenantTx(restaurant.id, async (tx) => {
        const engine = await this.ctx.engineInput(tx, restaurant, date, input.partySize, { staff: true, now });
        const turn = turnMinutesFor(input.partySize, engine.rules.turnTimes);
        if (input.tableId) {
          if (!engine.tables.some((t) => t.id === input.tableId)) throw Errors.notFound('Table');
        } else if (eligibleTables({ tables: engine.tables, partySize: input.partySize, staff: true }).length === 0) {
          throw Errors.policy(`No table seats a party of ${input.partySize}`);
        }
        const table = findFreeTableAt({ start, partySize: input.partySize, turnMinutes: turn, tables: engine.tables, busy: engine.busy, tableId: input.tableId });
        if (!table) throw Errors.slotUnavailable();
        const end = new Date(start.getTime() + turn * 60_000);

        const guest = await this.upsertGuest(tx, restaurant.id, input.guest);
        const held = await tx.reservation.create({
          data: {
            restaurantId: restaurant.id,
            guestId: guest.id,
            tableId: table.id,
            areaId: table.areaId,
            partySize: input.partySize,
            startAt: start,
            endAt: end,
            status: 'HELD',
            source: input.source,
            note: input.note ?? null,
            manageToken: randomToken(),
          },
        });
        await this.allocations.allocate(tx, restaurant.id, held.id, table.id, start, end);
        await this.audit.record(tx, restaurant.id, actor, 'reservation.created', 'Reservation', held.id, undefined, {
          source: input.source,
          partySize: input.partySize,
          start: start.toISOString(),
          tableId: table.id,
        });
        // Status only via the state machine (audit + outbox). Walk-ins get no confirmation message.
        const confirmed = await this.state.transition(tx, held, 'CONFIRMED', actor, { now, event: walkIn ? null : undefined });
        if (seatNow) await this.state.transition(tx, confirmed, 'SEATED', actor, { now });
        return this.one(tx, held.id, zone);
      }),
    );
  }

  private async upsertGuest(tx: Tx, restaurantId: string, g: { name: string; email?: string; phone?: string }) {
    if (g.email) {
      return tx.guest.upsert({
        where: { restaurantId_email: { restaurantId, email: g.email } },
        create: { restaurantId, name: g.name, email: g.email, phone: g.phone ?? null },
        update: { name: g.name, ...(g.phone ? { phone: g.phone } : {}) },
      });
    }
    if (g.phone) {
      const existing = await tx.guest.findFirst({ where: { restaurantId, phone: g.phone }, orderBy: { createdAt: 'asc' } });
      if (existing) return existing;
    }
    return tx.guest.create({ data: { restaurantId, name: g.name, phone: g.phone ?? null } });
  }

  /* ---------- Move / edit ---------- */

  async patch(restaurant: Restaurant, id: string, input: z.infer<typeof adminPatchBookingSchema>, actor: Actor) {
    const zone = restaurant.timeZone;
    return withAllocationRetry(() =>
      this.prisma.tenantTx(restaurant.id, async (tx) => {
        const r = await tx.reservation.findFirst({ where: { id, restaurantId: restaurant.id } });
        if (!r) throw Errors.notFound('Booking');
        const moving =
          (input.start !== undefined && new Date(input.start).getTime() !== r.startAt.getTime()) ||
          (input.tableId !== undefined && input.tableId !== r.tableId) ||
          (input.partySize !== undefined && input.partySize !== r.partySize);

        if (!moving) {
          if (input.note === undefined) return this.one(tx, id, zone);
          const ok = await tx.reservation.updateMany({ where: { id, version: r.version }, data: { note: input.note, version: { increment: 1 } } });
          if (ok.count !== 1) throw changedConcurrently();
          await this.audit.record(tx, restaurant.id, actor, 'reservation.note_updated', 'Reservation', id, { note: r.note }, { note: input.note });
          return this.one(tx, id, zone);
        }

        if (r.status !== 'CONFIRMED' && r.status !== 'SEATED' && r.status !== 'PENDING_PAYMENT')
          throw Errors.policy(`A ${r.status.toLowerCase()} booking cannot be moved`);
        if (r.status === 'SEATED' && input.start !== undefined && new Date(input.start).getTime() !== r.startAt.getTime())
          throw Errors.policy('A seated party can change table but not time');

        const start = input.start ? new Date(input.start) : r.startAt;
        const partySize = input.partySize ?? r.partySize;
        const date = DateTime.fromJSDate(start).setZone(zone).toISODate()!;
        const engine = await this.ctx.engineInput(tx, restaurant, date, partySize, { staff: true, excludeReservationId: r.id });
        const turn =
          input.partySize !== undefined && input.partySize !== r.partySize
            ? turnMinutesFor(partySize, engine.rules.turnTimes)
            : Math.round((r.endAt.getTime() - r.startAt.getTime()) / 60_000);
        if (input.tableId && !engine.tables.some((t) => t.id === input.tableId)) throw Errors.notFound('Table');

        const args = { start, partySize, turnMinutes: turn, tables: engine.tables, busy: engine.busy };
        let table = input.tableId ? findFreeTableAt({ ...args, tableId: input.tableId }) : null;
        if (!input.tableId) {
          // Keep the current table when it still fits and is free; otherwise best fit.
          const current = engine.tables.find((t) => t.id === r.tableId);
          if (current && current.minSeats <= partySize && partySize <= current.maxSeats) table = findFreeTableAt({ ...args, tableId: current.id });
          table ??= findFreeTableAt(args);
        }
        if (!table) throw Errors.slotUnavailable();
        const end = new Date(start.getTime() + turn * 60_000);

        // New table secured in the same transaction as the old one is released: all or nothing.
        await this.allocations.release(tx, r.id);
        await this.allocations.allocate(tx, restaurant.id, r.id, table.id, start, end);
        const ok = await tx.reservation.updateMany({
          where: { id, version: r.version, status: r.status },
          data: {
            startAt: start,
            endAt: end,
            partySize,
            tableId: table.id,
            areaId: table.areaId,
            ...(input.note !== undefined ? { note: input.note } : {}),
            version: { increment: 1 },
          },
        });
        if (ok.count !== 1) throw changedConcurrently();
        const after = await tx.reservation.findUniqueOrThrow({ where: { id } });
        const before = { start: r.startAt.toISOString(), end: r.endAt.toISOString(), tableId: r.tableId, partySize: r.partySize };
        const now = { start: start.toISOString(), end: end.toISOString(), tableId: table.id, partySize };
        await this.audit.record(tx, restaurant.id, actor, 'reservation.moved', 'Reservation', id, before, now);
        await this.outbox.emit(tx, restaurant.id, 'reservation.rescheduled.v1', {
          reservationId: id,
          version: after.version,
          previous: before,
          ...now,
        });
        return this.one(tx, id, zone);
      }),
    );
  }

  /* ---------- Status ---------- */

  async changeStatus(restaurant: Restaurant, id: string, input: z.infer<typeof statusChangeSchema>, actor: Actor) {
    return this.prisma.tenantTx(restaurant.id, async (tx) => {
      const r = await tx.reservation.findFirst({ where: { id, restaurantId: restaurant.id } });
      if (!r) throw Errors.notFound('Booking');
      const now = new Date();
      if (input.status === 'NO_SHOW' && now.getTime() < r.startAt.getTime() + NO_SHOW_GRACE_MINUTES * 60_000)
        throw Errors.policy(`A booking can be marked no-show ${NO_SHOW_GRACE_MINUTES} minutes after its start time`);
      const isTable = r.model === 'TABLE_PARTY';
      if (input.status === 'SEATED' && !isTable) throw Errors.policy('Use CHECKED_IN for this booking');
      if (input.status === 'CHECKED_IN' && isTable) throw Errors.policy('Use SEATED for a table booking');
      if (input.status === 'REJECTED' && !input.reason?.trim()) throw Errors.validation([{ path: 'reason', message: 'A reason is required to reject a request' }]);
      await this.state.transition(tx, r, input.status, actor, { reason: input.reason, now });
      // Rejected requests and business-cancelled service bookings get their money back.
      if (input.status === 'REJECTED' || (input.status === 'CANCELLED' && !isTable))
        await this.payments.refundIfPaid(tx, r.id, input.status === 'REJECTED' ? 'request rejected' : 'cancelled by the business');
      return this.one(tx, id, restaurant.timeZone);
    }).finally(() => this.serviceCache.invalidate(restaurant.id));
  }
}
