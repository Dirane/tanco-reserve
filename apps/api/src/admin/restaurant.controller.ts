import { Body, Controller, Get, HttpCode, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type { Restaurant } from '@prisma/client';
import {
  ACTIVE_STATUSES,
  autoPopulateSchema,
  generateTables,
  restaurantTemplateV1,
  turnTimesFor,
  updateRestaurantSchema,
  widgetSettingsSchema,
} from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { env } from '../config/env';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { escapeHtml } from '../auth/auth.service';
import { assertZone } from './admin.util';

async function setupStatus(tx: Tx, restaurantId: string) {
  const [tables, periods, rules] = await Promise.all([
    tx.diningTable.count({ where: { restaurantId, active: true } }),
    tx.servicePeriod.count({ where: { restaurantId } }),
    tx.bookingRules.count({ where: { restaurantId } }),
  ]);
  return { hasTables: tables > 0, hasPeriods: periods > 0, hasRules: rules > 0 };
}

function view(r: Restaurant, setup: { hasTables: boolean; hasPeriods: boolean; hasRules: boolean }) {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    address: r.address,
    phone: r.phone,
    email: r.email,
    timeZone: r.timeZone,
    status: r.status,
    templateVersion: r.templateVersion,
    publicKey: r.publicKey,
    allowedOrigins: r.allowedOrigins,
    accentColor: r.accentColor,
    logoUrl: r.logoUrl,
    setup,
  };
}

function widgetView(r: Restaurant) {
  const src = `${env().PUBLIC_BOOKING_URL.replace(/\/+$/, '')}/widget/v1.js`;
  return {
    publicKey: r.publicKey,
    allowedOrigins: r.allowedOrigins,
    accentColor: r.accentColor,
    logoUrl: r.logoUrl,
    snippet: `<div id="tanco-reserve"></div>\n<script src="${src}" data-tenant="${escapeHtml(r.slug)}" data-public-key="${escapeHtml(r.publicKey)}" async></script>`,
  };
}

/** Normalise widget origins to scheme://host[:port]; reject paths, queries and non-http schemes. */
function normaliseOrigins(origins: string[]) {
  const issues: { path: string; message: string }[] = [];
  const out = origins.map((o, i) => {
    let u: URL;
    try {
      u = new URL(o);
    } catch {
      issues.push({ path: `allowedOrigins.${i}`, message: 'Invalid URL' });
      return o;
    }
    if (!['http:', 'https:'].includes(u.protocol) || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username)
      issues.push({ path: `allowedOrigins.${i}`, message: 'Must be an origin like https://example.com (no path)' });
    return u.origin;
  });
  if (issues.length) throw Errors.validation(issues);
  return [...new Set(out)];
}

@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class RestaurantController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('restaurant')
  get(@Tenant() t: TenantContext) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const r = await tx.restaurant.findUniqueOrThrow({ where: { id: t.restaurantId } });
      return view(r, await setupStatus(tx, r.id));
    });
  }

  @Patch('restaurant')
  @Roles('OWNER', 'MANAGER')
  update(@Tenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parse(updateRestaurantSchema, body);
    if (input.timeZone) assertZone(input.timeZone);
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const before = await tx.restaurant.findUniqueOrThrow({ where: { id: t.restaurantId } });
      const after = await tx.restaurant.update({ where: { id: t.restaurantId }, data: input });
      await this.audit.record(tx, t.restaurantId, actorOf(user), 'restaurant.updated', 'Restaurant', t.restaurantId, pick(before, input), pick(after, input));
      return view(after, await setupStatus(tx, after.id));
    });
  }

  @Post('restaurant/go-live')
  @HttpCode(200)
  @Roles('OWNER')
  goLive(@Tenant() t: TenantContext, @CurrentUser() user: AuthUser) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const setup = await setupStatus(tx, t.restaurantId);
      const missing = Object.entries(setup).filter(([, v]) => !v).map(([k]) => k);
      if (missing.length) throw Errors.policy('Finish setting up tables, service periods and booking rules before going live', { missing });
      const before = await tx.restaurant.findUniqueOrThrow({ where: { id: t.restaurantId } });
      const after = await tx.restaurant.update({ where: { id: t.restaurantId }, data: { status: 'LIVE' } });
      await this.audit.record(tx, t.restaurantId, actorOf(user), 'restaurant.go_live', 'Restaurant', t.restaurantId, { status: before.status }, { status: 'LIVE' });
      return view(after, setup);
    });
  }

  /**
   * Apply template v1: areas, T1..Tn tables, lunch + dinner every day, booking rules with
   * style-specific turn times. One transaction; refused if future active bookings exist.
   */
  @Post('setup/auto-populate')
  @HttpCode(200)
  @Roles('OWNER')
  autoPopulate(@Tenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { tableCount, style } = parse(autoPopulateSchema, body);
    const rid = t.restaurantId;
    const tpl = restaurantTemplateV1;
    return this.prisma.tenantTx(
      rid,
      async (tx) => {
        const future = await tx.reservation.count({
          where: { restaurantId: rid, status: { in: [...ACTIVE_STATUSES] }, endAt: { gt: new Date() } },
        });
        if (future > 0)
          throw Errors.policy('Auto-populate would replace tables that have upcoming bookings. Cancel or move them first.', { futureBookings: future });

        const before = await tx.diningTable.count({ where: { restaurantId: rid } });
        await tx.servicePeriod.deleteMany({ where: { restaurantId: rid } });
        await tx.diningTable.deleteMany({ where: { restaurantId: rid } });
        await tx.area.deleteMany({ where: { restaurantId: rid } });

        const areas = await tx.area.createManyAndReturn({
          data: tpl.areas.map((name, i) => ({ restaurantId: rid, name, sortOrder: i })),
        });
        const areaId = Object.fromEntries(areas.map((a) => [a.name, a.id]));
        const tables = await tx.diningTable.createManyAndReturn({
          data: generateTables(tableCount).map((g) => ({
            restaurantId: rid,
            areaId: areaId[g.area]!,
            name: g.name,
            minSeats: g.minSeats,
            maxSeats: g.maxSeats,
          })),
        });
        const servicePeriods = await tx.servicePeriod.createManyAndReturn({
          data: tpl.servicePeriods.flatMap((p) =>
            p.weekdays.map((weekday) => ({ restaurantId: rid, name: p.name, weekday, startTime: p.start, endTime: p.end })),
          ),
        });
        const r = tpl.rules;
        const ruleData = {
          slotMinutes: r.slotMinutes,
          maxDaysAhead: r.maxDaysAhead,
          minNoticeMinutes: r.minNoticeMinutes,
          minParty: r.minParty,
          maxParty: r.maxParty,
          cancelCutoffMinutes: r.cancelCutoffMinutes,
          depositFromPartySize: r.depositFromPartySize,
          depositPerGuestMinor: r.depositPerGuestMinor,
          currency: r.currency,
          turnTimes: turnTimesFor(style),
        };
        const rules = await tx.bookingRules.upsert({
          where: { restaurantId: rid },
          create: { restaurantId: rid, ...ruleData },
          update: { ...ruleData, revision: { increment: 1 } },
        });
        await tx.restaurant.update({ where: { id: rid }, data: { templateVersion: tpl.version } });
        await this.audit.record(tx, rid, actorOf(user), 'setup.auto_populate', 'Restaurant', rid, { tables: before }, {
          templateVersion: tpl.version,
          style,
          tables: tables.length,
          areas: areas.length,
          servicePeriods: servicePeriods.length,
        });
        const areaName = Object.fromEntries(areas.map((a) => [a.id, a.name]));
        return {
          areas: areas.map((a) => ({ id: a.id, name: a.name, onlineBookable: a.onlineBookable, sortOrder: a.sortOrder })),
          tables: tables.map((tb) => ({
            id: tb.id,
            areaId: tb.areaId,
            areaName: areaName[tb.areaId] ?? null,
            name: tb.name,
            minSeats: tb.minSeats,
            maxSeats: tb.maxSeats,
            onlineBookable: tb.onlineBookable,
            active: tb.active,
          })),
          servicePeriods: servicePeriods.map((p) => ({ id: p.id, name: p.name, weekday: p.weekday, startTime: p.startTime, endTime: p.endTime })),
          rules: { ...ruleData, revision: rules.revision },
          templateVersion: tpl.version,
        };
      },
      { timeout: 30_000 },
    );
  }

  @Get('widget')
  @Roles('OWNER')
  widget(@Tenant() t: TenantContext) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => widgetView(await tx.restaurant.findUniqueOrThrow({ where: { id: t.restaurantId } })));
  }

  @Put('widget')
  @Roles('OWNER')
  updateWidget(@Tenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parse(widgetSettingsSchema, body);
    const allowedOrigins = normaliseOrigins(input.allowedOrigins);
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const before = await tx.restaurant.findUniqueOrThrow({ where: { id: t.restaurantId } });
      const after = await tx.restaurant.update({
        where: { id: t.restaurantId },
        data: { allowedOrigins, accentColor: input.accentColor, ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}) },
      });
      await this.audit.record(tx, t.restaurantId, actorOf(user), 'widget.updated', 'Restaurant', t.restaurantId,
        { allowedOrigins: before.allowedOrigins, accentColor: before.accentColor, logoUrl: before.logoUrl },
        { allowedOrigins: after.allowedOrigins, accentColor: after.accentColor, logoUrl: after.logoUrl });
      return widgetView(after);
    });
  }

  @Get('integrations')
  @Roles('OWNER')
  integrations(@Tenant() t: TenantContext) {
    const e = env();
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const cal = await tx.calendarConnection.findUnique({ where: { restaurantId: t.restaurantId } });
      const ics = e.CALENDAR_MODE === 'ics';
      return {
        payment: { mode: e.PAYMENT_MODE, simulated: e.PAYMENT_MODE === 'simulated' },
        email: { mode: e.EMAIL_MODE, simulated: e.EMAIL_MODE === 'simulated' },
        sms: { mode: e.SMS_MODE, simulated: e.SMS_MODE === 'simulated' },
        calendar: {
          mode: e.CALENDAR_MODE,
          connected: ics ? true : !!cal && cal.status === 'CONNECTED',
          status: ics ? 'ICS_ONLY' : (cal?.status ?? 'NOT_CONNECTED'),
          lastSyncAt: cal?.lastSyncAt ?? null,
        },
      };
    });
  }

  /**
   * Google Calendar OAuth start. Stub owned here only for ics mode; the integrations work
   * stream implements the real consent flow (CALENDAR_MODE=google).
   */
  @Post('integrations/google/connect')
  @HttpCode(200)
  @Roles('OWNER')
  googleConnect() {
    if (env().CALENDAR_MODE === 'ics') return { simulated: true };
    throw Errors.policy('Google Calendar connection is not configured on this server');
  }
}

/** OAuth redirect target (no bearer token: the browser lands here from Google). Stub, see above. */
@Controller('v1/admin/integrations/google')
export class GoogleCallbackController {
  @Get('callback')
  callback(@Query() _q: unknown) {
    if (env().CALENDAR_MODE === 'ics') return { simulated: true };
    throw Errors.policy('Google Calendar connection is not configured on this server');
  }
}

function pick<T extends object>(obj: T, keysFrom: object) {
  return Object.fromEntries(Object.keys(keysFrom).map((k) => [k, (obj as Record<string, unknown>)[k]]));
}
