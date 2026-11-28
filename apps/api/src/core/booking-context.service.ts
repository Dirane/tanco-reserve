import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import type { AvailabilityInput, EngineRules } from '@tanco/shared';
import type { Tx } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { AllocationService } from './allocation.service';

/** Loads everything the pure availability engine needs, in one tenant-scoped transaction. */
@Injectable()
export class BookingContextService {
  constructor(private readonly allocations: AllocationService) {}

  async rules(tx: Tx, restaurantId: string) {
    const r = await tx.bookingRules.findUnique({ where: { restaurantId } });
    if (!r) throw Errors.policy('This restaurant has not finished setting up booking rules');
    return r;
  }

  async engineInput(
    tx: Tx,
    restaurant: { id: string; timeZone: string },
    date: string,
    partySize: number,
    opts: { areaId?: string; staff?: boolean; now?: Date; excludeReservationId?: string } = {},
  ): Promise<AvailabilityInput> {
    const rules = await this.rules(tx, restaurant.id);
    const [periods, closures, tables, areas] = await Promise.all([
      tx.servicePeriod.findMany({ where: { restaurantId: restaurant.id } }),
      tx.closure.findMany({ where: { restaurantId: restaurant.id, date } }),
      tx.diningTable.findMany({ where: { restaurantId: restaurant.id, active: true } }),
      tx.area.findMany({ where: { restaurantId: restaurant.id } }),
    ]);
    // Busy window: the whole local day plus the longest turn either side.
    const day = DateTime.fromISO(date, { zone: restaurant.timeZone });
    const from = day.startOf('day').minus({ hours: 12 }).toJSDate();
    const to = day.endOf('day').plus({ hours: 12 }).toJSDate();
    const busy = await this.allocations.busy(tx, from, to, opts.excludeReservationId);

    return {
      date,
      zone: restaurant.timeZone,
      now: opts.now ?? new Date(),
      partySize,
      areaId: opts.areaId,
      staff: opts.staff,
      rules: {
        slotMinutes: rules.slotMinutes,
        maxDaysAhead: rules.maxDaysAhead,
        minNoticeMinutes: rules.minNoticeMinutes,
        minParty: rules.minParty,
        maxParty: rules.maxParty,
        turnTimes: rules.turnTimes as EngineRules['turnTimes'],
      },
      periods: periods.map((p) => ({ name: p.name, weekday: p.weekday, startTime: p.startTime, endTime: p.endTime })),
      closures: closures.map((c) => c.date),
      tables: tables.map((t) => ({
        id: t.id,
        name: t.name,
        areaId: t.areaId,
        minSeats: t.minSeats,
        maxSeats: t.maxSeats,
        onlineBookable: t.onlineBookable,
      })),
      bookableAreaIds: areas.filter((a) => a.onlineBookable).map((a) => a.id),
      busy: busy.map((b) => ({ tableId: b.tableId, start: b.start, end: b.end })),
    };
  }
}
