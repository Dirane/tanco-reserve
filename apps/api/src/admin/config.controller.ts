import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { BookingRules, DiningTable } from '@prisma/client';
import { areaSchema, bookingRulesSchema, closureSchema, servicePeriodSchema, tableSchema, toMin } from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { rethrowUnique } from './admin.util';
import { areaPatchSchema, tablePatchSchema } from './schemas';

const tableView = (t: DiningTable & { area?: { name: string } | null }) => ({
  id: t.id,
  areaId: t.areaId,
  areaName: t.area?.name ?? null,
  name: t.name,
  minSeats: t.minSeats,
  maxSeats: t.maxSeats,
  onlineBookable: t.onlineBookable,
  active: t.active,
});

const rulesView = (r: BookingRules) => ({
  slotMinutes: r.slotMinutes,
  maxDaysAhead: r.maxDaysAhead,
  minNoticeMinutes: r.minNoticeMinutes,
  minParty: r.minParty,
  maxParty: r.maxParty,
  cancelCutoffMinutes: r.cancelCutoffMinutes,
  depositFromPartySize: r.depositFromPartySize,
  depositPerGuestMinor: r.depositPerGuestMinor,
  currency: r.currency,
  turnTimes: r.turnTimes as Record<string, number>,
  revision: r.revision,
  updatedAt: r.updatedAt,
});

function checkPeriod(p: { startTime: string; endTime: string }) {
  if (toMin(p.startTime) > toMin(p.endTime))
    throw Errors.validation([{ path: 'endTime', message: 'Last seating must not be before first seating' }]);
}

/** Floor plan (areas, tables), opening hours (periods, closures) and booking rules. */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class ConfigController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private tx<T>(t: TenantContext, fn: (tx: Tx) => Promise<T>) {
    return this.prisma.tenantTx(t.restaurantId, fn);
  }

  /* ---------- Areas ---------- */

  @Get('areas')
  areas(@Tenant() t: TenantContext) {
    return this.tx(t, async (tx) => ({
      items: await tx.area.findMany({ where: { restaurantId: t.restaurantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    }));
  }

  @Post('areas')
  @Roles('OWNER', 'MANAGER')
  createArea(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(areaSchema, body);
    return this.tx(t, async (tx) => {
      const area = await tx.area.create({ data: { restaurantId: t.restaurantId, ...input } }).catch((e) => rethrowUnique(e, 'An area with this name already exists'));
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'area.created', 'Area', area.id, undefined, area);
      return area;
    });
  }

  @Patch('areas/:id')
  @Roles('OWNER', 'MANAGER')
  updateArea(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(areaPatchSchema, body);
    return this.tx(t, async (tx) => {
      const before = await tx.area.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!before) throw Errors.notFound('Area');
      const after = await tx.area.update({ where: { id }, data: input }).catch((e) => rethrowUnique(e, 'An area with this name already exists'));
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'area.updated', 'Area', id, before, after);
      return after;
    });
  }

  @Delete('areas/:id')
  @HttpCode(204)
  @Roles('OWNER', 'MANAGER')
  deleteArea(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.tx(t, async (tx) => {
      const area = await tx.area.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!area) throw Errors.notFound('Area');
      const activeTables = await tx.diningTable.count({ where: { areaId: id, active: true } });
      if (activeTables > 0) throw Errors.policy('Move or remove the tables in this area first', { activeTables });
      await tx.area.delete({ where: { id } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'area.deleted', 'Area', id, area, undefined);
    });
  }

  /* ---------- Tables ---------- */

  @Get('tables')
  tables(@Tenant() t: TenantContext) {
    return this.tx(t, async (tx) => {
      const rows = await tx.diningTable.findMany({
        where: { restaurantId: t.restaurantId },
        include: { area: { select: { name: true, sortOrder: true } } },
      });
      rows.sort((a, b) => a.area.sortOrder - b.area.sortOrder || a.name.localeCompare(b.name, undefined, { numeric: true }));
      return { items: rows.map(tableView) };
    });
  }

  @Post('tables')
  @Roles('OWNER', 'MANAGER')
  createTable(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(tableSchema, body);
    return this.tx(t, async (tx) => {
      const area = await tx.area.findFirst({ where: { id: input.areaId, restaurantId: t.restaurantId } });
      if (!area) throw Errors.notFound('Area');
      const table = await tx.diningTable
        .create({ data: { restaurantId: t.restaurantId, ...input }, include: { area: { select: { name: true } } } })
        .catch((e) => rethrowUnique(e, 'A table with this name already exists'));
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'table.created', 'DiningTable', table.id, undefined, tableView(table));
      return tableView(table);
    });
  }

  @Patch('tables/:id')
  @Roles('OWNER', 'MANAGER')
  updateTable(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(tablePatchSchema, body);
    return this.tx(t, async (tx) => {
      const before = await tx.diningTable.findFirst({ where: { id, restaurantId: t.restaurantId }, include: { area: { select: { name: true } } } });
      if (!before) throw Errors.notFound('Table');
      if (input.areaId && !(await tx.area.findFirst({ where: { id: input.areaId, restaurantId: t.restaurantId } }))) throw Errors.notFound('Area');
      if ((input.minSeats ?? before.minSeats) > (input.maxSeats ?? before.maxSeats))
        throw Errors.validation([{ path: 'minSeats', message: 'minSeats must be <= maxSeats' }]);
      const after = await tx.diningTable
        .update({ where: { id }, data: input, include: { area: { select: { name: true } } } })
        .catch((e) => rethrowUnique(e, 'A table with this name already exists'));
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'table.updated', 'DiningTable', id, tableView(before), tableView(after));
      return tableView(after);
    });
  }

  /** Soft delete: the table stops being offered; history keeps its id. */
  @Delete('tables/:id')
  @Roles('OWNER', 'MANAGER')
  deleteTable(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.tx(t, async (tx) => {
      const before = await tx.diningTable.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!before) throw Errors.notFound('Table');
      const after = await tx.diningTable.update({ where: { id }, data: { active: false }, include: { area: { select: { name: true } } } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'table.deactivated', 'DiningTable', id, { active: before.active }, { active: false });
      return tableView(after);
    });
  }

  /* ---------- Availability rules ---------- */

  @Get('availability-rules')
  availability(@Tenant() t: TenantContext) {
    return this.tx(t, async (tx) => ({
      servicePeriods: await tx.servicePeriod.findMany({
        where: { restaurantId: t.restaurantId },
        orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
        select: { id: true, name: true, weekday: true, startTime: true, endTime: true },
      }),
      closures: await tx.closure.findMany({
        where: { restaurantId: t.restaurantId },
        orderBy: { date: 'asc' },
        select: { id: true, date: true, reason: true },
      }),
    }));
  }

  @Post('availability-rules/periods')
  @Roles('OWNER', 'MANAGER')
  createPeriod(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(servicePeriodSchema, body);
    checkPeriod(input);
    return this.tx(t, async (tx) => {
      const p = await tx.servicePeriod.create({ data: { restaurantId: t.restaurantId, ...input } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'service_period.created', 'ServicePeriod', p.id, undefined, input);
      return { id: p.id, ...input };
    });
  }

  @Put('availability-rules/periods/:id')
  @Roles('OWNER', 'MANAGER')
  updatePeriod(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(servicePeriodSchema, body);
    checkPeriod(input);
    return this.tx(t, async (tx) => {
      const before = await tx.servicePeriod.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!before) throw Errors.notFound('Service period');
      await tx.servicePeriod.update({ where: { id }, data: input });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'service_period.updated', 'ServicePeriod', id, before, input);
      return { id, ...input };
    });
  }

  @Delete('availability-rules/periods/:id')
  @HttpCode(204)
  @Roles('OWNER', 'MANAGER')
  deletePeriod(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.tx(t, async (tx) => {
      const before = await tx.servicePeriod.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!before) throw Errors.notFound('Service period');
      await tx.servicePeriod.delete({ where: { id } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'service_period.deleted', 'ServicePeriod', id, before, undefined);
    });
  }

  @Post('availability-rules/closures')
  @Roles('OWNER', 'MANAGER')
  createClosure(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(closureSchema, body);
    return this.tx(t, async (tx) => {
      const c = await tx.closure
        .create({ data: { restaurantId: t.restaurantId, date: input.date, reason: input.reason ?? null } })
        .catch((e) => rethrowUnique(e, 'That date is already marked closed'));
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'closure.created', 'Closure', c.id, undefined, input);
      return { id: c.id, date: c.date, reason: c.reason };
    });
  }

  @Delete('availability-rules/closures/:id')
  @HttpCode(204)
  @Roles('OWNER', 'MANAGER')
  deleteClosure(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.tx(t, async (tx) => {
      const before = await tx.closure.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!before) throw Errors.notFound('Closure');
      await tx.closure.delete({ where: { id } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'closure.deleted', 'Closure', id, before, undefined);
    });
  }

  /* ---------- Booking rules ---------- */

  @Get('booking-rules')
  rules(@Tenant() t: TenantContext) {
    return this.tx(t, async (tx) => {
      const r = await tx.bookingRules.findUnique({ where: { restaurantId: t.restaurantId } });
      if (!r) throw Errors.notFound('Booking rules');
      return rulesView(r);
    });
  }

  @Put('booking-rules')
  @Roles('OWNER', 'MANAGER')
  putRules(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(bookingRulesSchema, body);
    if (input.minParty > input.maxParty) throw Errors.validation([{ path: 'minParty', message: 'minParty must be <= maxParty' }]);
    const currency = input.currency.toUpperCase();
    return this.tx(t, async (tx) => {
      const before = await tx.bookingRules.findUnique({ where: { restaurantId: t.restaurantId } });
      const data = { ...input, currency };
      const after = await tx.bookingRules.upsert({
        where: { restaurantId: t.restaurantId },
        create: { restaurantId: t.restaurantId, ...data },
        update: { ...data, revision: { increment: 1 } },
      });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'booking_rules.updated', 'BookingRules', after.id, before ? rulesView(before) : undefined, rulesView(after));
      return rulesView(after);
    });
  }
}
