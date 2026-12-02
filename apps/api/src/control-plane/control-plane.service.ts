import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BUSINESS_PLAN_FILTERS, INDUSTRIES, normalizePlatformPermissions, type PlatformPermission } from '@tanco/shared';
import type { Prisma, TenantStatus } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { invalidateEmbedOrigins } from '../platform/origin-cache';
import { nextBill } from '../billing/billing.service';
import type { AuthedRequest } from '../auth/types';

/**
 * Platform control plane (spec: "Platform control plane — Tanco operators: tenant onboarding, abuse management,
 * support and compliance"; RBAC "Platform Admin"; "MFA required for tenant owners and platform admins").
 *
 * This is the ONE place that reads across tenants on behalf of a person. It uses prisma.system (BYPASSRLS) on
 * purpose, is limited to platform admins with MFA, never exposes customer PII (counts only), and records every
 * write in the affected business's own audit log (actorType PLATFORM), so the owner can see what Tanco did.
 */

export const PLATFORM_PERMISSION_KEY = 'platform:permission';
/** Route needs this platform privilege (checked by PlatformAdminGuard on top of staff + MFA). */
export const RequirePlatform = (permission: PlatformPermission) => SetMetadata(PLATFORM_PERMISSION_KEY, permission);

/**
 * After AuthGuard: the caller must be Tanco staff with MFA enrolled (so their session passed a code) and, when the
 * route names one, hold that privilege. Privileges are read from the database on every request, so a change by
 * another admin applies at once.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest & { platformPermissions?: PlatformPermission[] }>();
    if (!req.user) throw Errors.unauthenticated();
    const u = await this.prisma.system.user.findUnique({ where: { id: req.user.id }, select: { isPlatformAdmin: true, mfaEnabled: true, platformPermissions: true } });
    if (!u?.isPlatformAdmin) throw Errors.forbidden('Platform access only');
    if (!u.mfaEnabled) throw Errors.forbidden('Platform access requires two-step verification on your account');
    const perms = normalizePlatformPermissions(u.platformPermissions);
    req.platformPermissions = perms;
    const needed = this.reflector.getAllAndOverride<PlatformPermission | undefined>(PLATFORM_PERMISSION_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (needed && !perms.includes(needed)) throw Errors.forbidden('Your platform access does not include this');
    return true;
  }
}

export const tenantsQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  status: z.enum(['DRAFT', 'LIVE', 'SUSPENDED']).optional(),
  industry: z.enum(INDUSTRIES).optional(),
  /** Plan state: none (never paid), active, trialing, ending (cancelled, still running), expiring (renews within 14 days), ended. */
  plan: z.enum(BUSINESS_PLAN_FILTERS).optional(),
  /** Page-based alternative to the cursor (1-based; returns the total). */
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const suspendSchema = z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500) });

const DAY = 86_400_000;

@Injectable()
export class ControlPlaneService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(now = new Date()) {
    const db = this.prisma.system;
    const since = new Date(now.getTime() - 7 * DAY);
    const since30 = new Date(now.getTime() - 30 * DAY);
    const yearStart = monthStart(now, -11);
    const [byStatus, byIndustry, bookings7d, bookings30d, users, subs, signups30d, revenue30d, signupSeries, revenueSeries, recent, drafts] = await Promise.all([
      db.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
      db.tenant.groupBy({ by: ['industry'], _count: { _all: true } }),
      db.reservation.count({ where: { createdAt: { gte: since }, status: { notIn: ['HELD', 'EXPIRED'] } } }),
      db.reservation.count({ where: { createdAt: { gte: since30 }, status: { notIn: ['HELD', 'EXPIRED'] } } }),
      db.user.count(),
      db.subscription.findMany({ include: { plan: true, promotion: true, tenant: { select: { id: true, name: true } } } }),
      db.tenant.count({ where: { createdAt: { gte: since30 } } }),
      db.subscriptionInvoice.aggregate({ where: { status: 'PAID', paidAt: { gte: since30 } }, _sum: { totalMinor: true } }),
      db.$queryRaw<{ m: string; n: number }[]>`SELECT to_char(date_trunc('month', "createdAt" AT TIME ZONE 'UTC'), 'YYYY-MM') AS m, count(*)::int AS n
        FROM "Tenant" WHERE "createdAt" >= ${yearStart} GROUP BY 1`,
      db.$queryRaw<{ m: string; total: number }[]>`SELECT to_char(date_trunc('month', "paidAt" AT TIME ZONE 'UTC'), 'YYYY-MM') AS m, coalesce(sum("totalMinor"), 0)::int AS total
        FROM "SubscriptionInvoice" WHERE status = 'PAID' AND "paidAt" >= ${yearStart} GROUP BY 1`,
      db.tenant.findMany({ orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, name: true, industry: true, status: true, createdAt: true, subscription: { select: { status: true } } } }),
      db.tenant.findMany({ where: { status: 'DRAFT', subscription: { is: null } }, orderBy: { createdAt: 'asc' }, take: 5, select: { id: true, name: true, createdAt: true } }),
    ]);
    const running = subs.filter((x) => x.status !== 'CANCELED');
    const soon = now.getTime() + 14 * DAY;
    const expiring = running.filter((x) => !x.cancelAtPeriodEnd && x.currentPeriodEnd.getTime() <= soon).sort((a, b) => a.currentPeriodEnd.getTime() - b.currentPeriodEnd.getTime());
    const ending = running.filter((x) => x.cancelAtPeriodEnd);
    const tenantsTotal = byStatus.reduce((n, r) => n + r._count._all, 0);
    const months = lastMonths(now, 12);
    return {
      tenants: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
      industries: Object.fromEntries(byIndustry.map((r) => [r.industry ?? 'restaurant', r._count._all])),
      bookingsLast7Days: bookings7d,
      bookingsLast30Days: bookings30d,
      users,
      businesses: { total: tenantsTotal, newLast30Days: signups30d },
      subscriptions: {
        currency: 'USD',
        active: running.filter((x) => x.status === 'ACTIVE').length,
        trialing: running.filter((x) => x.status === 'TRIALING').length,
        ending: ending.length,
        expiringSoon: expiring.length,
        ended: subs.length - running.length,
        withoutPlan: Math.max(0, tenantsTotal - running.length),
        /** Paying plans that will renew, per month after discounts. */
        monthlyRevenueMinor: running.filter((x) => x.status === 'ACTIVE' && !x.cancelAtPeriodEnd).reduce((n, x) => n + nextBill(x).perMonthMinor, 0),
        collectedLast30DaysMinor: revenue30d._sum.totalMinor ?? 0,
      },
      series: months.map((m) => ({
        month: m,
        signups: signupSeries.find((r) => r.m === m)?.n ?? 0,
        revenueMinor: revenueSeries.find((r) => r.m === m)?.total ?? 0,
      })),
      attention: {
        expiring: expiring.slice(0, 5).map((x) => ({ id: x.tenant.id, name: x.tenant.name, plan: x.plan.name, periodEnd: x.currentPeriodEnd.toISOString() })),
        ending: ending.slice(0, 5).map((x) => ({ id: x.tenant.id, name: x.tenant.name, plan: x.plan.name, periodEnd: x.currentPeriodEnd.toISOString() })),
        unpaidDrafts: drafts.map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt.toISOString() })),
      },
      recentSignups: recent.map((r) => ({ id: r.id, name: r.name, industry: r.industry, status: r.status, createdAt: r.createdAt.toISOString(), plan: r.subscription?.status ?? null })),
    };
  }

  async list(q: z.infer<typeof tenantsQuerySchema>) {
    const db = this.prisma.system;
    let after: { c: Date; i: string } | undefined;
    if (q.cursor) {
      try {
        const c = JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')) as { c: string; i: string };
        after = { c: new Date(c.c), i: String(c.i) };
        if (Number.isNaN(after.c.getTime())) throw new Error('bad');
      } catch {
        throw Errors.validation([{ path: 'cursor', message: 'Invalid cursor' }]);
      }
    }
    const now = new Date();
    const running = { in: ['ACTIVE', 'TRIALING'] as ('ACTIVE' | 'TRIALING')[] };
    const planWhere: Record<string, Prisma.TenantWhereInput> = {
      none: { subscription: { is: null } },
      active: { subscription: { is: { status: 'ACTIVE', cancelAtPeriodEnd: false } } },
      trialing: { subscription: { is: { status: 'TRIALING' } } },
      ending: { subscription: { is: { status: running, cancelAtPeriodEnd: true } } },
      expiring: { subscription: { is: { status: running, cancelAtPeriodEnd: false, currentPeriodEnd: { lte: new Date(now.getTime() + 14 * DAY) } } } },
      ended: { subscription: { is: { status: 'CANCELED' } } },
    };
    const where: Prisma.TenantWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.industry ? { industry: q.industry } : {}),
      ...(q.plan ? planWhere[q.plan] : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q.toLowerCase() } }, { email: { contains: q.q, mode: 'insensitive' } }] } : {}),
      // Newest first: createdAt desc, id desc.
      ...(after && !q.page ? { AND: [{ OR: [{ createdAt: { lt: after.c } }, { createdAt: after.c, id: { lt: after.i } }] }] } : {}),
    };
    const [rows, total] = await Promise.all([db.tenant.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.page ? { skip: (q.page - 1) * q.limit, take: q.limit } : { take: q.limit + 1 }),
      include: { _count: { select: { memberships: true, services: true } }, subscription: { include: { plan: { select: { name: true } } } } },
    }), q.page ? db.tenant.count({ where }) : Promise.resolve(null)]);
    const page = rows.slice(0, q.limit);
    const since = new Date(Date.now() - 30 * DAY);
    const counts = page.length
      ? await db.reservation.groupBy({ by: ['tenantId'], where: { tenantId: { in: page.map((r) => r.id) }, createdAt: { gte: since }, status: { notIn: ['HELD', 'EXPIRED'] } }, _count: { _all: true } })
      : [];
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        industry: r.industry ?? 'restaurant',
        status: r.status,
        email: r.email,
        createdAt: r.createdAt.toISOString(),
        suspendedAt: r.suspendedAt?.toISOString() ?? null,
        suspendedReason: r.suspendedReason,
        members: r._count.memberships,
        services: r._count.services,
        bookingsLast30Days: counts.find((c) => c.tenantId === r.id)?._count._all ?? 0,
        subscription: r.subscription
          ? { plan: r.subscription.plan.name, status: r.subscription.status, cancelAtPeriodEnd: r.subscription.cancelAtPeriodEnd, periodEnd: r.subscription.currentPeriodEnd.toISOString(), termMonths: r.subscription.termMonths }
          : null,
      })),
      nextCursor: !q.page && rows.length > q.limit && last ? Buffer.from(JSON.stringify({ c: last.createdAt.toISOString(), i: last.id })).toString('base64url') : null,
      ...(q.page ? { page: q.page, pageSize: q.limit, total: total! } : {}),
    };
  }

  async detail(id: string) {
    const db = this.prisma.system;
    const r = await db.tenant.findUnique({
      where: { id },
      include: {
        memberships: { include: { user: { select: { id: true, name: true, email: true, mfaEnabled: true, mustChangePassword: true, lastLoginAt: true, lockedUntil: true, isPlatformAdmin: true } } }, orderBy: { createdAt: 'asc' } },
        subscription: { include: { plan: true, promotion: true } },
        _count: { select: { services: true, resources: true } },
      },
    });
    if (!r) throw Errors.notFound('Business');
    const since30 = new Date(Date.now() - 30 * DAY);
    const [audit, invoices, notes, reminders, bookings30d] = await Promise.all([
      db.auditLog.findMany({ where: { tenantId: id, actorType: 'PLATFORM' }, orderBy: { at: 'desc' }, take: 20 }),
      db.subscriptionInvoice.findMany({ where: { tenantId: id }, orderBy: { periodStart: 'desc' }, take: 12 }),
      db.platformNote.findMany({ where: { businessId: id }, orderBy: { at: 'desc' }, take: 50 }),
      db.billingReminder.findMany({ where: { businessId: id }, orderBy: { at: 'desc' }, take: 10 }),
      db.reservation.count({ where: { tenantId: id, createdAt: { gte: since30 }, status: { notIn: ['HELD', 'EXPIRED'] } } }),
    ]);
    const people = await db.user.findMany({
      where: { id: { in: [...new Set([...audit.map((a) => a.actorId), ...notes.map((n) => n.authorId), ...reminders.map((x) => x.actorId)].filter((x): x is string => !!x))] } },
      select: { id: true, name: true },
    });
    const who = (uid: string | null) => (uid ? (people.find((p) => p.id === uid)?.name ?? null) : null);
    const s = r.subscription;
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      industry: r.industry ?? 'restaurant',
      status: r.status,
      email: r.email,
      phone: r.phone,
      address: r.address,
      timeZone: r.timeZone,
      createdAt: r.createdAt.toISOString(),
      suspendedAt: r.suspendedAt?.toISOString() ?? null,
      suspendedReason: r.suspendedReason,
      counts: { members: r.memberships.length, services: r._count.services, resources: r._count.resources, bookingsLast30Days: bookings30d },
      team: r.memberships.map((m) => ({
        userId: m.user.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        mfaEnabled: m.user.mfaEnabled,
        pendingPasswordChange: m.user.mustChangePassword,
        lastLoginAt: m.user.lastLoginAt?.toISOString() ?? null,
        locked: !!m.user.lockedUntil && m.user.lockedUntil > new Date(),
        /** Business admins (owners, managers) can have their password reset here; Tanco staff accounts cannot. */
        canResetPassword: (m.role === 'OWNER' || m.role === 'MANAGER') && !m.user.isPlatformAdmin,
      })),
      subscription: s
        ? {
            plan: { id: s.plan.id, name: s.plan.name },
            status: s.status,
            priceMinor: s.priceMinor,
            currency: s.currency,
            termMonths: s.termMonths,
            termDiscountPercent: s.termDiscountPercent,
            nextBillMinor: nextBill(s).totalMinor,
            promotion: s.promotion ? { code: s.promotion.code } : null,
            currentPeriodStart: s.currentPeriodStart.toISOString(),
            currentPeriodEnd: s.currentPeriodEnd.toISOString(),
            cancelAtPeriodEnd: s.cancelAtPeriodEnd,
            canceledAt: s.canceledAt?.toISOString() ?? null,
          }
        : null,
      invoices: invoices.map((i) => ({ id: i.id, planName: i.planName, periodStart: i.periodStart.toISOString(), periodEnd: i.periodEnd.toISOString(), amountMinor: i.amountMinor, discountMinor: i.discountMinor, totalMinor: i.totalMinor, currency: i.currency, promotionCode: i.promotionCode, status: i.status, paidAt: i.paidAt?.toISOString() ?? null })),
      notes: notes.map((n) => ({ id: n.id, body: n.body, at: n.at.toISOString(), author: who(n.authorId) })),
      reminders: reminders.map((x) => ({ id: x.id, kind: x.kind, at: x.at.toISOString(), recipients: x.recipients, by: who(x.actorId), automatic: !x.actorId })),
      platformActions: audit.map((a) => ({ action: a.action, at: a.at.toISOString(), actorId: a.actorId, actor: who(a.actorId), after: a.after })),
    };
  }

  async suspend(id: string, actorId: string, reason: string) {
    const db = this.prisma.system;
    const out = await db.$transaction(async (tx) => {
      const r = await tx.tenant.findUnique({ where: { id } });
      if (!r) throw Errors.notFound('Business');
      if (r.status === 'SUSPENDED') throw Errors.invalidTransition('SUSPENDED', 'SUSPENDED');
      const updated = await tx.tenant.update({ where: { id }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspendedReason: reason, suspendedFrom: r.status } });
      await tx.auditLog.create({
        data: { tenantId: id, actorId, actorType: 'PLATFORM', action: 'platform.suspend', entity: 'Tenant', entityId: id, before: { status: r.status }, after: { status: 'SUSPENDED', reason } },
      });
      await tx.platformAuditLog.create({ data: { actorId, action: 'tenant.suspended', entity: 'Tenant', entityId: id, before: { status: r.status, name: r.name }, after: { status: 'SUSPENDED', reason, name: r.name } } });
      return updated;
    });
    invalidateEmbedOrigins();
    return { id: out.id, status: out.status, suspendedAt: out.suspendedAt?.toISOString() ?? null, suspendedReason: out.suspendedReason };
  }

  async reactivate(id: string, actorId: string) {
    const db = this.prisma.system;
    const out = await db.$transaction(async (tx) => {
      const r = await tx.tenant.findUnique({ where: { id } });
      if (!r) throw Errors.notFound('Business');
      if (r.status !== 'SUSPENDED') throw Errors.invalidTransition(r.status, 'ACTIVE');
      const to: TenantStatus = r.suspendedFrom && r.suspendedFrom !== 'SUSPENDED' ? r.suspendedFrom : 'DRAFT';
      const updated = await tx.tenant.update({ where: { id }, data: { status: to, suspendedAt: null, suspendedReason: null, suspendedFrom: null } });
      await tx.auditLog.create({
        data: { tenantId: id, actorId, actorType: 'PLATFORM', action: 'platform.reactivate', entity: 'Tenant', entityId: id, before: { status: 'SUSPENDED', reason: r.suspendedReason }, after: { status: to } },
      });
      await tx.platformAuditLog.create({ data: { actorId, action: 'tenant.reactivated', entity: 'Tenant', entityId: id, before: { status: 'SUSPENDED', name: r.name }, after: { status: to, name: r.name } } });
      return updated;
    });
    invalidateEmbedOrigins();
    return { id: out.id, status: out.status };
  }
}

/** First instant (UTC) of the month `offset` months from `d`'s month. */
export function monthStart(d: Date, offset = 0): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
}

/** The last `n` months as YYYY-MM, oldest first. */
export function lastMonths(d: Date, n: number): string[] {
  return Array.from({ length: n }, (_, i) => monthStart(d, i - n + 1).toISOString().slice(0, 7));
}
