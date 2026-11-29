import { Injectable } from '@nestjs/common';
import type { Restaurant } from '@prisma/client';
import { DateTime } from 'luxon';
import {
  computeSlots,
  resolveDuration,
  sessionAvailability,
  stayCalendar,
  stayCheck,
  type ServiceAvailabilityQuery,
} from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { ServiceAvailabilityCache } from './booking.util';
import { InventoryService, publicSlot } from './inventory.service';
import { engineRules, UniversalContextService, type LoadedService } from './universal-context.service';

type Model = LoadedService['model'];

/** Read-only public availability for services: slots, sessions, stays and the stay calendar. Cached 30 s. */
@Injectable()
export class ServiceAvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: UniversalContextService,
    private readonly inventory: InventoryService,
    private readonly cache: ServiceAvailabilityCache,
  ) {}

  private async service(tx: Tx, id: string, models: Model[]) {
    const s = await this.inventory.bookableService(tx, id);
    if (!models.includes(s.model)) throw Errors.policy(`This endpoint is not used for ${s.model} services`, { model: s.model });
    return s;
  }

  private cached<T>(r: Restaurant, key: string, date: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.cache.get<T>(r.id, date, 0, key);
    if (hit) return Promise.resolve(hit);
    return fn().then((v) => {
      this.cache.set(r.id, date, 0, key, v);
      return v;
    });
  }

  availability(r: Restaurant, serviceId: string, q: ServiceAvailabilityQuery) {
    const key = `slots|${serviceId}|${q.quantity}|${q.resource_id ?? ''}|${q.duration_minutes ?? ''}`;
    return this.cached(r, key, q.date, () =>
      this.prisma.tenantTx(r.id, async (tx) => {
        const s = await this.service(tx, serviceId, ['TIME_SLOT', 'RESOURCE_WINDOW']);
        const input = await this.ctx.slotInput(tx, r, s, q.date, { quantity: q.quantity, durationMinutes: q.duration_minutes, preferredResourceId: q.resource_id });
        if (q.resource_id && !input.roles.some((role) => role.resourceIds.includes(q.resource_id!))) throw Errors.notFound('Resource');
        const result = computeSlots(input);
        const duration = resolveDuration(engineRules(s), q.duration_minutes) ?? s.durationMinutes;
        const quote = this.inventory.quote(s, { quantity: q.quantity, durationMinutes: duration });
        return {
          service_id: s.id,
          date: result.date,
          time_zone: result.timeZone,
          duration_minutes: result.durationMinutes,
          reason: result.reason ?? null,
          slots: result.slots.map((slot) => publicSlot(r.id, slot, q.quantity, quote)),
        };
      }),
    );
  }

  sessions(r: Restaurant, serviceId: string, q: { from: string; to: string; quantity: number }) {
    return this.cached(r, `sessions|${serviceId}|${q.to}|${q.quantity}`, q.from, () =>
      this.prisma.tenantTx(r.id, async (tx) => {
        const s = await this.service(tx, serviceId, ['CAPACITY_SESSION']);
        const zone = r.timeZone;
        const from = DateTime.fromISO(q.from, { zone }).startOf('day').toJSDate();
        const to = DateTime.fromISO(q.to, { zone }).plus({ days: 1 }).startOf('day').toJSDate();
        const sessions = await tx.session.findMany({ where: { serviceId: s.id, startAt: { gte: from, lt: to } }, orderBy: { startAt: 'asc' } });
        const booked = await this.ctx.bookedSeats(tx, sessions.map((x) => x.id));
        const instructorIds = [...new Set(sessions.map((x) => x.resourceId).filter((x): x is string => !!x))];
        const instructors = instructorIds.length ? await tx.resource.findMany({ where: { id: { in: instructorIds } }, select: { id: true, name: true } }) : [];
        const byId = new Map(instructors.map((i) => [i.id, i.name]));
        const now = new Date();
        const quote = this.inventory.quote(s, { quantity: q.quantity });
        return {
          service_id: s.id,
          time_zone: zone,
          quote,
          sessions: sessions.map((x) => {
            const a = sessionAvailability({ ...x, booked: booked.get(x.id) ?? 0 }, engineRules(s), now, zone, q.quantity);
            return {
              id: x.id,
              start: x.startAt.toISOString(),
              end: x.endAt.toISOString(),
              label_local: a.label_local,
              capacity: x.capacity,
              remaining: a.remaining,
              status: x.status,
              bookable: a.bookable,
              reason: a.reason ?? null,
              instructor: x.resourceId ? (byId.get(x.resourceId) ?? null) : null,
            };
          }),
        };
      }),
    );
  }

  stay(r: Restaurant, serviceId: string, q: { check_in: string; check_out: string; quantity: number }) {
    return this.cached(r, `stay|${serviceId}|${q.check_out}|${q.quantity}`, q.check_in, () =>
      this.prisma.tenantTx(r.id, async (tx) => {
        const s = await this.service(tx, serviceId, ['NIGHTLY_STAY']);
        const input = await this.ctx.stayInput(tx, r, s, { checkIn: q.check_in, checkOut: q.check_out }, { quantity: q.quantity });
        const res = stayCheck(input);
        return {
          service_id: s.id,
          check_in: q.check_in,
          check_out: q.check_out,
          available: res.available,
          rooms_left: res.roomsLeft,
          nights: res.nights,
          nightly: res.nightly.map((n) => ({ date: n.date, price_minor: n.priceMinor })),
          quote: res.nightly.length ? this.inventory.quote(s, { quantity: q.quantity, nightly: res.nightly }) : null,
          reason: res.reason ?? null,
        };
      }),
    );
  }

  stayCalendar(r: Restaurant, serviceId: string, q: { from: string; days: number }) {
    return this.cached(r, `stay-calendar|${serviceId}|${q.days}`, q.from, () =>
      this.prisma.tenantTx(r.id, async (tx) => {
        const s = await this.service(tx, serviceId, ['NIGHTLY_STAY']);
        const last = DateTime.fromISO(q.from, { zone: 'UTC' }).plus({ days: q.days }).toISODate()!;
        const base = await this.ctx.stayBase(tx, r, s, q.from, last);
        return { service_id: s.id, currency: s.currency, days: stayCalendar({ ...base, from: q.from, days: q.days }) };
      }),
    );
  }
}
