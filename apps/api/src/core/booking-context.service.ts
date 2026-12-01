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

  async rules(tx: Tx, tenantId: string) {
    const r = await tx.bookingRules.findUnique({ where: { tenantId } });
    if (!r) throw Errors.policy('This business has not finished setting up booking rules');
    return r;
  }

  async engineInput(
    tx: Tx,
    tenant: { id: string; timeZone: string },
    date: string,
    partySize: number,
    opts: { areaId?: string; staff?: boolean; now?: Date; excludeReservationId?: string } = {},
  ): Promise<AvailabilityInput> {
    const rules = await this.rules(tx, tenant.id);
    const [periods, closures, tables, areas] = await Promise.all([
      tx.servicePeriod.findMany({ where: { tenantId: tenant.id } }),
      tx.closure.findMany({ where: { tenantId: tenant.id, date } }),
      tx.diningTable.findMany({ where: { tenantId: tenant.id, active: true } }),
      tx.area.findMany({ where: { tenantId: tenant.id } }),
    ]);
    // Busy window: the whole local day plus the longest turn either side.
    const day = DateTime.fromISO(date, { zone: tenant.timeZone });
    const from = day.startOf('day').minus({ hours: 12 }).toJSDate();
    const to = day.endOf('day').plus({ hours: 12 }).toJSDate();
    const busy = await this.allocations.busy(tx, from, to, opts.excludeReservationId);

    return {
      date,
      zone: tenant.timeZone,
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
