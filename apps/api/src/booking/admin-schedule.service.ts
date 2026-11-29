import { Injectable } from '@nestjs/common';
import type { Session } from '@prisma/client';
import { DateTime } from 'luxon';
import type { z } from 'zod';
import { ACTIVE_STATUSES, occupancy, type blackoutSchema, type bulkSessionsSchema, type createSessionSchema, type patchSessionSchema, type ratesSchema } from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AppError, Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { isExclusionViolation } from '../db/pg-errors';
import { AllocationService } from '../core/allocation.service';
import { AuditService, type Actor } from '../core/audit.service';
import { OutboxService } from '../core/outbox.service';
import { ReservationStateService } from '../core/reservation-state.service';
import { PaymentsService } from '../payments/payments.service';
import { bookingReference } from '../public/mappers';
import { ServiceAvailabilityCache } from './booking.util';
import { UniversalContextService } from './universal-context.service';

type SessionIn = z.infer<typeof createSessionSchema>;
type BulkIn = z.infer<typeof bulkSessionsSchema>;

const instructorBusy = () =>
  new AppError('SLOT_UNAVAILABLE', 409, 'The instructor or room is already booked at that time', { reason: 'RESOURCE_BUSY' });

/** Local-date range [from, to] as instants (to inclusive). */
function rangeBounds(from: string, to: string, zone: string) {
  const a = DateTime.fromISO(from, { zone });
  const b = DateTime.fromISO(to, { zone });
  if (!a.isValid || !b.isValid || b < a) throw Errors.validation([{ path: 'from', message: '`from` must be on or before `to`' }]);
  if (b.diff(a, 'days').days > 366) throw Errors.validation([{ path: 'to', message: 'Range is limited to 366 days' }]);
  return { start: a.startOf('day').toJSDate(), end: b.plus({ days: 1 }).startOf('day').toJSDate() };
}

/** Staff schedule: blackouts (time off, maintenance, closures), class sessions, nightly rates. */
@Injectable()
export class AdminScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: UniversalContextService,
    private readonly allocations: AllocationService,
    private readonly state: ReservationStateService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly payments: PaymentsService,
    private readonly cache: ServiceAvailabilityCache,
  ) {}

  private tx<T>(rid: string, fn: (tx: Tx) => Promise<T>) {
    return this.prisma.tenantTx(rid, fn);
  }

  /* ---------- blackouts ---------- */

  listBlackouts(rid: string, zone: string, q: { from?: string; to?: string }) {
    const today = DateTime.now().setZone(zone).toISODate()!;
    const { start, end } = rangeBounds(q.from ?? today, q.to ?? DateTime.fromISO(q.from ?? today).plus({ days: 90 }).toISODate()!, zone);
    return this.tx(rid, async (tx) => {
      const rows = await tx.blackout.findMany({ where: { restaurantId: rid, startAt: { lt: end }, endAt: { gt: start } }, orderBy: { startAt: 'asc' } });
      const names = await this.resourceNames(tx, rows.map((b) => b.resourceId));
      return { items: rows.map((b) => this.blackoutView(b, names)) };
    });
  }

  private async resourceNames(tx: Tx, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = list.length ? await tx.resource.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private blackoutView(b: { id: string; resourceId: string | null; startAt: Date; endAt: Date; reason: string | null; createdAt: Date }, names: Map<string, string>) {
    return {
      id: b.id,
      resourceId: b.resourceId,
      resourceName: b.resourceId ? (names.get(b.resourceId) ?? null) : null,
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      reason: b.reason,
      createdAt: b.createdAt.toISOString(),
    };
  }

  /** Active bookings overlapping the blackout (on that resource, or any booking when business-wide). */
  private async affected(tx: Tx, resourceId: string | null, start: Date, end: Date) {
    let ids: string[];
    if (resourceId) {
      const viaAlloc = await this.allocations.resourceBusy(tx, start, end, { resourceIds: [resourceId] });
      const sessions = await tx.session.findMany({ where: { resourceId, startAt: { lt: end }, endAt: { gt: start } }, select: { id: true } });
      const viaSession = sessions.length
        ? await tx.reservation.findMany({ where: { sessionId: { in: sessions.map((s) => s.id) }, status: { in: [...ACTIVE_STATUSES] } }, select: { id: true } })
        : [];
      ids = [...new Set([...viaAlloc.map((a) => a.reservationId).filter((x): x is string => !!x), ...viaSession.map((r) => r.id)])];
    } else {
      const rows = await tx.reservation.findMany({ where: { startAt: { lt: end }, endAt: { gt: start }, status: { in: [...ACTIVE_STATUSES] } }, select: { id: true } });
      ids = rows.map((r) => r.id);
    }
    if (!ids.length) return [];
    const rows = await tx.reservation.findMany({
      where: { id: { in: ids }, status: { in: [...ACTIVE_STATUSES] } },
      include: { guest: { select: { name: true, email: true, phone: true } }, service: { select: { name: true } } },
      orderBy: { startAt: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      reference: bookingReference(r.id),
      status: r.status,
      model: r.model,
      start: r.startAt.toISOString(),
      end: r.endAt.toISOString(),
      serviceName: r.service?.name ?? null,
      quantity: r.partySize,
      guest: r.guest,
    }));
  }

  createBlackout(rid: string, input: z.infer<typeof blackoutSchema>, actor: Actor & { id?: string | null }) {
    return this.tx(rid, async (tx) => {
      const resourceId = input.resourceId ?? null;
      if (resourceId && !(await tx.resource.findUnique({ where: { id: resourceId }, select: { id: true } }))) throw Errors.notFound('Resource');
      const b = await tx.blackout.create({
        data: { restaurantId: rid, resourceId, startAt: new Date(input.startAt), endAt: new Date(input.endAt), reason: input.reason ?? null, createdById: actor.id ?? null },
      });
      await this.audit.record(tx, rid, actor, 'blackout.created', 'Blackout', b.id, undefined, b);
      this.cache.invalidate(rid);
      const names = await this.resourceNames(tx, [resourceId]);
      return { ...this.blackoutView(b, names), affectedBookings: await this.affected(tx, resourceId, b.startAt, b.endAt) };
    });
  }

  deleteBlackout(rid: string, id: string, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const b = await tx.blackout.findUnique({ where: { id } });
      if (!b) throw Errors.notFound('Blackout');
      await tx.blackout.delete({ where: { id } });
      await this.audit.record(tx, rid, actor, 'blackout.deleted', 'Blackout', id, b, undefined);
      this.cache.invalidate(rid);
      return { deleted: true };
    });
  }

  /* ---------- sessions ---------- */

  private async sessionViews(tx: Tx, sessions: Session[]) {
    const booked = await this.ctx.bookedSeats(tx, sessions.map((s) => s.id));
    const names = await this.resourceNames(tx, sessions.map((s) => s.resourceId));
    const sids = [...new Set(sessions.map((s) => s.serviceId))];
    const services = sids.length ? await tx.service.findMany({ where: { id: { in: sids } }, select: { id: true, name: true } }) : [];
    const sname = new Map(services.map((s) => [s.id, s.name]));
    return sessions.map((s) => {
      const b = booked.get(s.id) ?? 0;
      return {
        id: s.id,
        serviceId: s.serviceId,
        serviceName: sname.get(s.serviceId) ?? null,
        resourceId: s.resourceId,
        resourceName: s.resourceId ? (names.get(s.resourceId) ?? null) : null,
        startAt: s.startAt.toISOString(),
        endAt: s.endAt.toISOString(),
        capacity: s.capacity,
        booked: b,
        remaining: Math.max(0, s.capacity - b),
        status: s.status,
        note: s.note,
        seriesId: s.seriesId,
      };
    });
  }

  listSessions(rid: string, zone: string, q: { from?: string; to?: string; serviceId?: string }) {
    const today = DateTime.now().setZone(zone).toISODate()!;
    const from = q.from ?? today;
    const { start, end } = rangeBounds(from, q.to ?? DateTime.fromISO(from).plus({ days: 30 }).toISODate()!, zone);
    return this.tx(rid, async (tx) => {
      const rows = await tx.session.findMany({
        where: { restaurantId: rid, startAt: { gte: start, lt: end }, ...(q.serviceId ? { serviceId: q.serviceId } : {}) },
        orderBy: { startAt: 'asc' },
        take: 2000,
      });
      return { items: await this.sessionViews(tx, rows) };
    });
  }

  private async sessionService(tx: Tx, serviceId: string) {
    const s = await tx.service.findUnique({ where: { id: serviceId } });
    if (!s) throw Errors.notFound('Service');
    if (s.model !== 'CAPACITY_SESSION') throw Errors.policy('Sessions can only be scheduled for CAPACITY_SESSION services', { model: s.model });
    return s;
  }

  private async instructor(tx: Tx, resourceId: string | null | undefined) {
    if (!resourceId) return null;
    const r = await tx.resource.findUnique({ where: { id: resourceId } });
    if (!r || !r.active) throw Errors.notFound('Resource');
    return r;
  }

  private capacityFor(input: { capacity?: number }, resource: { capacity: number } | null) {
    const c = input.capacity ?? (resource && resource.capacity > 1 ? resource.capacity : undefined);
    if (!c) throw Errors.validation([{ path: 'capacity', message: 'capacity is required (or link a room with a capacity)' }]);
    return Math.min(c, 500);
  }

  private async occupyInstructor(tx: Tx, rid: string, session: Session, service: { bufferBeforeMinutes: number; bufferAfterMinutes: number }) {
    if (!session.resourceId) return;
    const occ = occupancy(service, session.startAt, session.endAt);
    await this.allocations.allocateResources(tx, rid, { sessionId: session.id }, [session.resourceId], occ.start, occ.end);
  }

  async createSession(rid: string, input: SessionIn, actor: Actor) {
    try {
      return await this.tx(rid, async (tx) => {
        const service = await this.sessionService(tx, input.serviceId);
        const resource = await this.instructor(tx, input.resourceId);
        const startAt = new Date(input.startAt);
        const s = await tx.session.create({
          data: {
            restaurantId: rid,
            serviceId: service.id,
            resourceId: resource?.id ?? null,
            startAt,
            endAt: new Date(startAt.getTime() + service.durationMinutes * 60_000),
            capacity: this.capacityFor(input, resource),
            note: input.note ?? null,
          },
        });
        await this.occupyInstructor(tx, rid, s, service);
        await this.audit.record(tx, rid, actor, 'session.created', 'Session', s.id, undefined, s);
        this.cache.invalidate(rid);
        return (await this.sessionViews(tx, [s]))[0]!;
      });
    } catch (e) {
      if (isExclusionViolation(e)) throw instructorBusy();
      throw e;
    }
  }

  /**
   * Weekly rule -> independent Session rows. Wall-clock times that do not exist on a DST
   * change day are skipped (reported), closure dates too. With an instructor/room, every
   * occurrence must be free: otherwise 409 listing the conflicting dates and nothing is created.
   */
  async bulkSessions(rid: string, zone: string, input: BulkIn, actor: Actor) {
    try {
      return await this.tx(rid, async (tx) => {
        const service = await this.sessionService(tx, input.serviceId);
        const resource = await this.instructor(tx, input.resourceId);
        const capacity = this.capacityFor(input, resource);
        const closures = new Set(
          (await tx.closure.findMany({ where: { restaurantId: rid, date: { gte: input.from, lte: input.to } }, select: { date: true } })).map((c) => c.date),
        );
        const skipped: { date: string; reason: 'DST_GAP' | 'CLOSED' }[] = [];
        const planned: { date: string; startAt: Date; endAt: Date }[] = [];
        for (let d = DateTime.fromISO(input.from, { zone: 'UTC' }); d.toISODate()! <= input.to; d = d.plus({ days: 1 })) {
          const date = d.toISODate()!;
          if (!input.weekdays.includes(d.weekday)) continue;
          const local = DateTime.fromISO(`${date}T${input.startTime}`, { zone });
          if (!local.isValid || local.toFormat('HH:mm') !== input.startTime) {
            skipped.push({ date, reason: 'DST_GAP' });
            continue;
          }
          if (closures.has(date)) {
            skipped.push({ date, reason: 'CLOSED' });
            continue;
          }
          const startAt = local.toUTC().toJSDate();
          planned.push({ date, startAt, endAt: new Date(startAt.getTime() + service.durationMinutes * 60_000) });
        }
        if (!planned.length) throw Errors.policy('The rule produces no sessions in that range', { skipped });

        if (resource) {
          const first = occupancy(service, planned[0]!.startAt, planned[0]!.endAt).start;
          const last = occupancy(service, planned.at(-1)!.startAt, planned.at(-1)!.endAt).end;
          const occ = await this.ctx.occupied(tx, rid, [resource.id], first, last);
          const clash = [...occ.busy, ...occ.blackouts];
          const conflicts = planned
            .filter((p) => {
              const o = occupancy(service, p.startAt, p.endAt);
              return clash.some((c) => c.start < o.end && o.start < c.end);
            })
            .map((p) => p.date);
          if (conflicts.length)
            throw new AppError('SLOT_UNAVAILABLE', 409, 'The instructor or room is busy on some of these dates', { reason: 'RESOURCE_BUSY', conflicts });
        }

        const seriesId = `ser_${randomToken(9)}`;
        const created: Session[] = [];
        for (const p of planned) {
          const s = await tx.session.create({
            data: { restaurantId: rid, serviceId: service.id, resourceId: resource?.id ?? null, startAt: p.startAt, endAt: p.endAt, capacity, note: input.note ?? null, seriesId },
          });
          await this.occupyInstructor(tx, rid, s, service);
          created.push(s);
        }
        await this.audit.record(tx, rid, actor, 'session.bulk_created', 'Session', seriesId, undefined, { ...input, created: created.length, skipped });
        this.cache.invalidate(rid);
        return { seriesId, created: created.length, skipped, items: await this.sessionViews(tx, created) };
      });
    } catch (e) {
      if (isExclusionViolation(e)) throw instructorBusy();
      throw e;
    }
  }

  private async lockedSession(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${id} FOR UPDATE`;
    const s = await tx.session.findUnique({ where: { id } });
    if (!s) throw Errors.notFound('Session');
    return s;
  }

  patchSession(rid: string, id: string, input: z.infer<typeof patchSessionSchema>, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const s = await this.lockedSession(tx, id);
      if (input.capacity !== undefined) {
        const booked = (await this.ctx.bookedSeats(tx, [id])).get(id) ?? 0;
        if (input.capacity < booked) throw Errors.policy(`${booked} seats are already booked; capacity cannot be lower`, { booked });
      }
      const after = await tx.session.update({ where: { id }, data: { ...(input.capacity !== undefined ? { capacity: input.capacity } : {}), ...(input.note !== undefined ? { note: input.note } : {}) } });
      await this.audit.record(tx, rid, actor, 'session.updated', 'Session', id, s, after);
      this.cache.invalidate(rid);
      return (await this.sessionViews(tx, [after]))[0]!;
    });
  }

  /**
   * Cancel a session: every active booking is cancelled through the state machine and refunded,
   * the instructor allocation is released, waitlist entries for it are closed, and
   * `session.cancelled.v1` is emitted. Each booking's cancellation event carries
   * `sessionCancelled: true` so the worker sends the session-cancelled message and does not
   * offer the freed seats to the waitlist.
   */
  cancelSession(rid: string, id: string, reason: string, actor: Actor) {
    return this.tx(rid, async (tx) => {
      const s = await this.lockedSession(tx, id);
      if (s.status === 'CANCELLED') return { ...(await this.sessionViews(tx, [s]))[0]!, cancelledBookings: 0 };
      const bookings = await tx.reservation.findMany({ where: { sessionId: id, status: { in: [...ACTIVE_STATUSES] } } });
      for (const b of bookings) {
        const after = await this.state.transition(tx, b, 'CANCELLED', actor, { reason, event: null });
        await this.outbox.emit(tx, rid, 'reservation.cancelled.v1', {
          reservationId: b.id,
          from: b.status,
          to: 'CANCELLED',
          version: after.version,
          reason,
          sessionCancelled: true,
          sessionId: id,
        });
        await this.payments.refundIfPaid(tx, b.id, `session cancelled: ${reason}`);
      }
      const after = await tx.session.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.allocations.releaseSession(tx, id);
      await tx.waitlistEntry.updateMany({ where: { sessionId: id, status: { in: ['WAITING', 'OFFERED'] } }, data: { status: 'CANCELLED' } });
      await this.audit.record(tx, rid, actor, 'session.cancelled', 'Session', id, { status: s.status }, { status: 'CANCELLED', reason, cancelledBookings: bookings.length });
      await this.outbox.emit(tx, rid, 'session.cancelled.v1', { sessionId: id, serviceId: s.serviceId, reason, reservationIds: bookings.map((b) => b.id) });
      this.cache.invalidate(rid);
      return { ...(await this.sessionViews(tx, [after]))[0]!, cancelledBookings: bookings.length };
    });
  }

  /* ---------- rates (NIGHTLY_STAY) ---------- */

  async getRates(rid: string, serviceId: string, q: { from?: string; to?: string }) {
    return this.tx(rid, async (tx) => {
      const s = await tx.service.findUnique({ where: { id: serviceId } });
      if (!s) throw Errors.notFound('Service');
      const rates = await tx.rateOverride.findMany({
        where: { serviceId, ...(q.from || q.to ? { date: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}) },
        orderBy: { date: 'asc' },
      });
      return { serviceId, basePriceMinor: s.priceMinor, currency: s.currency, rates: rates.map((r) => ({ date: r.date, priceMinor: r.priceMinor })) };
    });
  }

  async putRates(rid: string, serviceId: string, input: z.infer<typeof ratesSchema>, actor: Actor) {
    await this.tx(rid, async (tx) => {
      const s = await tx.service.findUnique({ where: { id: serviceId } });
      if (!s) throw Errors.notFound('Service');
      for (const r of input.rates) {
        if (r.priceMinor === null) await tx.rateOverride.deleteMany({ where: { serviceId, date: r.date } });
        else
          await tx.rateOverride.upsert({
            where: { serviceId_date: { serviceId, date: r.date } },
            create: { restaurantId: rid, serviceId, date: r.date, priceMinor: r.priceMinor },
            update: { priceMinor: r.priceMinor },
          });
      }
      await this.audit.record(tx, rid, actor, 'service.rates_set', 'Service', serviceId, undefined, input.rates);
    });
    this.cache.invalidate(rid);
    const dates = input.rates.map((r) => r.date).sort();
    return this.getRates(rid, serviceId, dates.length ? { from: dates[0], to: dates.at(-1) } : {});
  }
}
