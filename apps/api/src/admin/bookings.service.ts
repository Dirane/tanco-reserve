import { Injectable } from '@nestjs/common';
import type { Guest, Payment, Reservation, ReservationStatus, Restaurant } from '@prisma/client';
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
  ) {}

  /* ---------- Views ---------- */

  async serialize(tx: Tx, rows: Row[], zone: string) {
    const tableIds = [...new Set(rows.map((r) => r.tableId).filter((x): x is string => !!x))];
    const tables = tableIds.length
      ? await tx.diningTable.findMany({ where: { id: { in: tableIds } }, include: { area: { select: { name: true } } } })
      : [];
    const byId = new Map(tables.map((t) => [t.id, t]));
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
      };
    });
  }

  private async one(tx: Tx, id: string, zone: string) {
    const row = await tx.reservation.findUniqueOrThrow({ where: { id }, include });
    return (await this.serialize(tx, [row], zone))[0]!;
  }

  async list(restaurant: Restaurant, q: { date?: string; status?: ReservationStatus; source?: Reservation['source'] }) {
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
      await this.state.transition(tx, r, input.status, actor, { reason: input.reason, now });
      return this.one(tx, id, restaurant.timeZone);
    });
  }
}
