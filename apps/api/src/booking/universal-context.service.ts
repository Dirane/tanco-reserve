import { Injectable } from '@nestjs/common';
import type { Resource, ResourceHours, Restaurant, Service, ServiceResource } from '@prisma/client';
import { DateTime } from 'luxon';
import {
  ACTIVE_STATUSES,
  type PricingRules,
  type SlotSearchInput,
  type StayInput,
  type UHours,
  type UInterval,
  type UResource,
  type URole,
  type UServiceRules,
} from '@tanco/shared';
import type { Tx } from '../db/prisma.service';
import { AllocationService } from '../core/allocation.service';

export type LinkedResource = Resource & { hours: ResourceHours[] };
export type LoadedService = Service & { links: (ServiceResource & { resource: LinkedResource })[] };
export type TenantRef = Pick<Restaurant, 'id' | 'timeZone'>;

export interface SlotContextOptions {
  quantity: number;
  durationMinutes?: number;
  preferredResourceId?: string;
  staff?: boolean;
  now?: Date;
  excludeReservationId?: string;
}

const serviceInclude = { links: { include: { resource: { include: { hours: true } } } } } as const;

/** Role order: "primary" first, then alphabetical (stable, so the engine output is deterministic). */
const roleOrder = (a: string, b: string) => (a === 'primary' ? -1 : b === 'primary' ? 1 : a.localeCompare(b));

export const engineRules = (s: Service): UServiceRules => ({
  model: s.model,
  durationMinutes: s.durationMinutes,
  maxDurationMinutes: s.maxDurationMinutes,
  bufferBeforeMinutes: s.bufferBeforeMinutes,
  bufferAfterMinutes: s.bufferAfterMinutes,
  slotIntervalMinutes: s.slotIntervalMinutes,
  minNoticeMinutes: s.minNoticeMinutes,
  maxDaysAhead: s.maxDaysAhead,
  maxQuantity: s.maxQuantity,
  minNights: s.minNights,
  maxNights: s.maxNights,
  checkInTime: s.checkInTime,
  checkOutTime: s.checkOutTime,
});

export const pricingRules = (s: Service): PricingRules => ({
  priceMinor: s.priceMinor,
  currency: s.currency,
  priceUnit: s.priceUnit,
  taxRateBps: s.taxRateBps,
  paymentMode: s.paymentMode,
  depositMinor: s.depositMinor,
  depositPercent: s.depositPercent,
  durationMinutes: s.durationMinutes,
  revision: s.revision,
});

/** Active linked resources grouped by role (engine URole[]), plus the engine resource list. */
export function rolesOf(service: LoadedService): { roles: URole[]; resources: UResource[] } {
  const byRole = new Map<string, string[]>();
  const resources = new Map<string, UResource>();
  for (const link of service.links) {
    if (!link.resource.active) continue;
    byRole.set(link.role, [...(byRole.get(link.role) ?? []), link.resourceId]);
    resources.set(link.resourceId, {
      id: link.resource.id,
      name: link.resource.name,
      type: link.resource.type,
      sortOrder: link.resource.sortOrder,
      hours: link.resource.hours.map((h) => ({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime })),
    });
  }
  const roles = [...byRole.keys()].sort(roleOrder).map((role) => ({ role, resourceIds: byRole.get(role)! }));
  return { roles, resources: [...resources.values()] };
}

const localDay = (date: string, zone: string) => DateTime.fromISO(date, { zone }).startOf('day');
const plusDays = (date: string, n: number) => DateTime.fromISO(date, { zone: 'UTC' }).plus({ days: n }).toISODate()!;

/**
 * Loads everything the pure universal engine needs (service, links, resources + hours, business
 * hours, closures, blackouts, busy resource allocations) inside the caller's tenant transaction.
 * RLS scopes every query to the tenant; ids from other tenants simply are not found.
 */
@Injectable()
export class UniversalContextService {
  constructor(private readonly allocations: AllocationService) {}

  loadService(tx: Tx, serviceId: string): Promise<LoadedService | null> {
    return tx.service.findUnique({ where: { id: serviceId }, include: serviceInclude });
  }

  async businessHours(tx: Tx, restaurantId: string): Promise<UHours[]> {
    const rows = await tx.servicePeriod.findMany({ where: { restaurantId }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] });
    return rows.map((p) => ({ weekday: p.weekday, startTime: p.startTime, endTime: p.endTime }));
  }

  private async closures(tx: Tx, restaurantId: string, from: string, to: string) {
    const rows = await tx.closure.findMany({ where: { restaurantId, date: { gte: from, lte: to } }, select: { date: true } });
    return rows.map((c) => c.date);
  }

  /** Busy allocations and blackouts overlapping [from, to) for the given resources. */
  async occupied(tx: Tx, restaurantId: string, resourceIds: string[], from: Date, to: Date, excludeReservationId?: string) {
    const [busy, blackouts] = await Promise.all([
      resourceIds.length ? this.allocations.resourceBusy(tx, from, to, { excludeReservationId, resourceIds }) : Promise.resolve([]),
      tx.blackout.findMany({
        where: {
          restaurantId,
          startAt: { lt: to },
          endAt: { gt: from },
          OR: [{ resourceId: null }, ...(resourceIds.length ? [{ resourceId: { in: resourceIds } }] : [])],
        },
      }),
    ]);
    return {
      busy: busy.map<UInterval>((b) => ({ resourceId: b.resourceId, start: b.start, end: b.end })),
      blackouts: blackouts.map<UInterval>((b) => ({ resourceId: b.resourceId, start: b.startAt, end: b.endAt })),
    };
  }

  /** TIME_SLOT / RESOURCE_WINDOW engine input for one local date. */
  async slotInput(tx: Tx, restaurant: TenantRef, service: LoadedService, date: string, o: SlotContextOptions): Promise<SlotSearchInput> {
    const zone = restaurant.timeZone;
    const { roles, resources } = rolesOf(service);
    const longest = Math.max(service.maxDurationMinutes ?? 0, service.durationMinutes) + service.bufferAfterMinutes;
    const day = localDay(date, zone);
    const from = day.minus({ days: 1 }).toJSDate();
    const to = day.plus({ days: 2 }).plus({ minutes: longest }).toJSDate();
    const [businessHours, closures, occ] = await Promise.all([
      this.businessHours(tx, restaurant.id),
      this.closures(tx, restaurant.id, date, date),
      this.occupied(tx, restaurant.id, resources.map((r) => r.id), from, to, o.excludeReservationId),
    ]);
    return {
      date,
      zone,
      now: o.now ?? new Date(),
      service: engineRules(service),
      businessHours,
      closures,
      resources,
      roles,
      busy: occ.busy,
      blackouts: occ.blackouts,
      quantity: o.quantity,
      durationMinutes: o.durationMinutes,
      preferredResourceId: o.preferredResourceId,
      staff: o.staff,
    };
  }

  /** NIGHTLY_STAY engine input (rooms = the first role, normally "primary"). */
  async stayInput(
    tx: Tx,
    restaurant: TenantRef,
    service: LoadedService,
    range: { checkIn: string; checkOut: string },
    o: { quantity: number; staff?: boolean; now?: Date; excludeReservationId?: string },
  ): Promise<StayInput> {
    const base = await this.stayBase(tx, restaurant, service, range.checkIn, range.checkOut, o);
    return { ...base, checkIn: range.checkIn, checkOut: range.checkOut, quantity: o.quantity, staff: o.staff };
  }

  /** Shared by stay checks and the stay calendar: rooms, busy, blackouts, rates, closures over [first, last]. */
  async stayBase(
    tx: Tx,
    restaurant: TenantRef,
    service: LoadedService,
    first: string,
    last: string,
    o: { now?: Date; excludeReservationId?: string } = {},
  ): Promise<Omit<StayInput, 'checkIn' | 'checkOut' | 'quantity'>> {
    const zone = restaurant.timeZone;
    const { roles, resources } = rolesOf(service);
    const roomIds = new Set(roles[0]?.resourceIds ?? []);
    const rooms = resources.filter((r) => roomIds.has(r.id));
    const from = localDay(first, zone).minus({ days: 1 }).toJSDate();
    const to = localDay(last, zone).plus({ days: 2 }).toJSDate();
    const [closures, occ, rates] = await Promise.all([
      this.closures(tx, restaurant.id, first, last),
      this.occupied(tx, restaurant.id, rooms.map((r) => r.id), from, to, o.excludeReservationId),
      tx.rateOverride.findMany({ where: { serviceId: service.id, date: { gte: first, lt: plusDays(last, 1) } } }),
    ]);
    return {
      zone,
      now: o.now ?? new Date(),
      service: engineRules(service),
      closures,
      rooms,
      busy: occ.busy,
      blackouts: occ.blackouts,
      basePriceMinor: service.priceMinor,
      rates: Object.fromEntries(rates.map((r) => [r.date, r.priceMinor])),
    };
  }

  /** Seats held by active reservations per session (one grouped query). */
  async bookedSeats(tx: Tx, sessionIds: string[], excludeReservationId?: string): Promise<Map<string, number>> {
    if (sessionIds.length === 0) return new Map();
    const rows = await tx.reservation.groupBy({
      by: ['sessionId'],
      where: {
        sessionId: { in: sessionIds },
        status: { in: [...ACTIVE_STATUSES] },
        ...(excludeReservationId ? { id: { not: excludeReservationId } } : {}),
      },
      _sum: { partySize: true },
    });
    return new Map(rows.map((r) => [r.sessionId!, r._sum.partySize ?? 0]));
  }
}
