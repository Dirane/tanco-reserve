import { Body, Controller, Get, HttpCode, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type { Tenant } from '@prisma/client';
import {
  ACTIVE_STATUSES,
  autoPopulateSchema,
  generateTables,
  restaurantTemplateV1,
  turnTimesFor,
  updateTenantSchema,
  widgetSettingsSchema,
} from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { env } from '../config/env';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, CurrentTenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { escapeHtml } from '../auth/auth.service';
import { assertZone } from './admin.util';
import { invalidateEmbedOrigins } from '../platform/origin-cache';

/** Restaurants keep the table checklist; service businesses need services and resources. */
export type SetupStatus = (
  | { hasTables: boolean; hasPeriods: boolean; hasRules: boolean }
  | { hasServices: boolean; hasResources: boolean; hasBookableService: boolean }
) & { hasPlan: boolean };

/** A paid (or still-running) plan: going live needs one. */
async function hasPlan(tx: Tx, tenantId: string) {
  const sub = await tx.subscription.findUnique({ where: { tenantId }, select: { status: true, currentPeriodEnd: true } });
  return !!sub && sub.status !== 'CANCELED' && sub.currentPeriodEnd > new Date();
}

/**
 * Go-live checklist by industry.
 *  - tenant: active tables, service periods and booking rules (Phase 1 rules, unchanged).
 *  - everything else: >= 1 active resource, >= 1 active online-bookable service, and at least one such service
 *    that can actually be booked: CAPACITY_SESSION with a future scheduled session, any other model with a
 *    link to an active resource.
 *  - every business: a paid plan (Plan & payment step).
 */
async function setupStatus(tx: Tx, tenantId: string, industry: string): Promise<SetupStatus> {
  if (industry === 'restaurant') {
    const [tables, periods, rules] = await Promise.all([
      tx.diningTable.count({ where: { tenantId, active: true } }),
      tx.servicePeriod.count({ where: { tenantId } }),
      tx.bookingRules.count({ where: { tenantId } }),
    ]);
    return { hasTables: tables > 0, hasPeriods: periods > 0, hasRules: rules > 0, hasPlan: await hasPlan(tx, tenantId) };
  }
  const now = new Date();
  const [resources, services] = await Promise.all([
    tx.resource.count({ where: { tenantId, active: true } }),
    tx.service.findMany({
      where: { tenantId, active: true, onlineBookable: true },
      select: {
        model: true,
        links: { where: { resource: { active: true } }, select: { id: true }, take: 1 },
        _count: { select: { sessions: { where: { status: 'SCHEDULED', startAt: { gt: now } } } } },
      },
    }),
  ]);
  const bookable = services.some((s) => (s.model === 'CAPACITY_SESSION' ? s._count.sessions > 0 : s.links.length > 0));
  return { hasServices: services.length > 0, hasResources: resources > 0, hasBookableService: bookable, hasPlan: await hasPlan(tx, tenantId) };
}

function view(r: Tenant, setup: SetupStatus) {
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
    /** Why Tanco suspended the business (shown to its staff); null unless SUSPENDED. */
    suspendedReason: r.status === 'SUSPENDED' ? r.suspendedReason : null,
    industry: r.industry,
    templateVersion: r.templateVersion,
    publicKey: r.publicKey,
    allowedOrigins: r.allowedOrigins,
    accentColor: r.accentColor,
    logoUrl: r.logoUrl,
    menuUrl: r.menuUrl,
    websiteUrl: r.websiteUrl,
    instagram: r.instagram,
    setup,
  };
}

function widgetView(r: Tenant) {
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
export class TenantController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('tenant')
  get(@CurrentTenant() t: TenantContext) {
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const r = await tx.tenant.findUniqueOrThrow({ where: { id: t.tenantId } });
      return view(r, await setupStatus(tx, r.id, r.industry));
    });
  }

  @Patch('tenant')
  @Roles('OWNER', 'MANAGER')
  update(@CurrentTenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parse(updateTenantSchema, body);
    if (input.timeZone) assertZone(input.timeZone);
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const before = await tx.tenant.findUniqueOrThrow({ where: { id: t.tenantId } });
      const after = await tx.tenant.update({ where: { id: t.tenantId }, data: input });
      await this.audit.record(tx, t.tenantId, actorOf(user), 'tenant.updated', 'Tenant', t.tenantId, pick(before, input), pick(after, input));
      return view(after, await setupStatus(tx, after.id, after.industry));
    });
  }

  @Post('tenant/go-live')
  @HttpCode(200)
  @Roles('OWNER')
  goLive(@CurrentTenant() t: TenantContext, @CurrentUser() user: AuthUser) {
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const before = await tx.tenant.findUniqueOrThrow({ where: { id: t.tenantId } });
      // Only the platform can lift a suspension (control plane → reactivate).
      if (before.status === 'SUSPENDED') throw Errors.tenantDisabled();
      const setup = await setupStatus(tx, t.tenantId, before.industry);
      const missing = Object.entries(setup).filter(([, v]) => !v).map(([k]) => k);
      if (missing.length === 1 && missing[0] === 'hasPlan')
        throw Errors.policy('Choose a plan and complete the payment before going live', { missing, next: 'POST /v1/admin/billing/checkout' });
      if (missing.length)
        throw Errors.policy(
          before.industry === 'restaurant'
            ? 'Finish setting up tables, service periods and booking rules before going live'
            : 'Add at least one active, online-bookable service with resources (or upcoming sessions) before going live',
          { missing },
        );
      const after = await tx.tenant.update({ where: { id: t.tenantId }, data: { status: 'LIVE' } });
      await this.audit.record(tx, t.tenantId, actorOf(user), 'tenant.go_live', 'Tenant', t.tenantId, { status: before.status }, { status: 'LIVE' });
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
  autoPopulate(@CurrentTenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { tableCount, style } = parse(autoPopulateSchema, body);
    const rid = t.tenantId;
    const tpl = restaurantTemplateV1;
    return this.prisma.tenantTx(
      rid,
      async (tx) => {
        const future = await tx.reservation.count({
          where: { tenantId: rid, status: { in: [...ACTIVE_STATUSES] }, endAt: { gt: new Date() } },
        });
        if (future > 0)
          throw Errors.policy('Auto-populate would replace tables that have upcoming bookings. Cancel or move them first.', { futureBookings: future });

        const before = await tx.diningTable.count({ where: { tenantId: rid } });
        await tx.servicePeriod.deleteMany({ where: { tenantId: rid } });
        await tx.diningTable.deleteMany({ where: { tenantId: rid } });
        await tx.area.deleteMany({ where: { tenantId: rid } });

        const areas = await tx.area.createManyAndReturn({
          data: tpl.areas.map((name, i) => ({ tenantId: rid, name, sortOrder: i })),
        });
        const areaId = Object.fromEntries(areas.map((a) => [a.name, a.id]));
        const tables = await tx.diningTable.createManyAndReturn({
          data: generateTables(tableCount).map((g) => ({
            tenantId: rid,
            areaId: areaId[g.area]!,
            name: g.name,
            minSeats: g.minSeats,
            maxSeats: g.maxSeats,
          })),
        });
        const servicePeriods = await tx.servicePeriod.createManyAndReturn({
          data: tpl.servicePeriods.flatMap((p) =>
            p.weekdays.map((weekday) => ({ tenantId: rid, name: p.name, weekday, startTime: p.start, endTime: p.end })),
          ),
        });
        const r = tpl.rules;
        // Keep the currency chosen at signup (BookingRules is created then); the template default is USD.
        const current = await tx.bookingRules.findUnique({ where: { tenantId: rid }, select: { currency: true } });
        const ruleData = {
          slotMinutes: r.slotMinutes,
          maxDaysAhead: r.maxDaysAhead,
          minNoticeMinutes: r.minNoticeMinutes,
          minParty: r.minParty,
          maxParty: r.maxParty,
          cancelCutoffMinutes: r.cancelCutoffMinutes,
          depositFromPartySize: r.depositFromPartySize,
          depositPerGuestMinor: r.depositPerGuestMinor,
          currency: current?.currency ?? r.currency,
          turnTimes: turnTimesFor(style),
        };
        const rules = await tx.bookingRules.upsert({
          where: { tenantId: rid },
          create: { tenantId: rid, ...ruleData },
          update: { ...ruleData, revision: { increment: 1 } },
        });
        await tx.tenant.update({ where: { id: rid }, data: { templateVersion: tpl.version } });
        await this.audit.record(tx, rid, actorOf(user), 'setup.auto_populate', 'Tenant', rid, { tables: before }, {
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
  widget(@CurrentTenant() t: TenantContext) {
    return this.prisma.tenantTx(t.tenantId, async (tx) => widgetView(await tx.tenant.findUniqueOrThrow({ where: { id: t.tenantId } })));
  }

  @Put('widget')
  @Roles('OWNER')
  updateWidget(@CurrentTenant() t: TenantContext, @CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parse(widgetSettingsSchema, body);
    const allowedOrigins = normaliseOrigins(input.allowedOrigins);
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const before = await tx.tenant.findUniqueOrThrow({ where: { id: t.tenantId } });
      const after = await tx.tenant.update({
        where: { id: t.tenantId },
        data: { allowedOrigins, accentColor: input.accentColor, ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}) },
      });
      await this.audit.record(tx, t.tenantId, actorOf(user), 'widget.updated', 'Tenant', t.tenantId,
        { allowedOrigins: before.allowedOrigins, accentColor: before.accentColor, logoUrl: before.logoUrl },
        { allowedOrigins: after.allowedOrigins, accentColor: after.accentColor, logoUrl: after.logoUrl });
      invalidateEmbedOrigins();
      return widgetView(after);
    });
  }

  @Get('integrations')
  @Roles('OWNER')
  integrations(@CurrentTenant() t: TenantContext) {
    const e = env();
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const cal = await tx.calendarConnection.findUnique({ where: { tenantId: t.tenantId } });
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
