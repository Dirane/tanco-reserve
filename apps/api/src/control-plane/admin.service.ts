import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { randomToken } from '../common/crypto';
import { env } from '../config/env';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { BCRYPT_ROUNDS, escapeHtml } from '../auth/auth.service';
import { nextBill } from '../billing/billing.service';
import { monthStart } from './control-plane.service';

type Db = Prisma.TransactionClient;
const DAY = 86_400_000;

/** One CSV cell: quoted when needed, and never read as a formula by spreadsheet apps. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const money = (minor: number) => (minor / 100).toFixed(2);

export interface ReportFilters {
  from?: string;
  to?: string;
  industry?: string;
  planId?: string;
  status?: 'DRAFT' | 'LIVE' | 'SUSPENDED';
}

/** SQL conditions on the business (alias t) for the report filters. */
function businessCond(q: ReportFilters) {
  const parts: Prisma.Sql[] = [];
  if (q.industry) parts.push(Prisma.sql`AND t.industry = ${q.industry}`);
  if (q.status) parts.push(Prisma.sql`AND t.status = ${q.status}::"TenantStatus"`);
  return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
}

/** A date range (UTC days, inclusive) with sensible defaults: the last 12 months. */
export function range(q: { from?: string; to?: string }, now = new Date()) {
  const from = q.from ? new Date(`${q.from}T00:00:00.000Z`) : monthStart(now, -11);
  const to = q.to ? new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + DAY) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY);
  if (to.getTime() - from.getTime() > 3 * 366 * DAY) throw Errors.validation([{ path: 'from', message: 'Choose a range of at most 3 years' }]);
  return { from, to };
}

/**
 * Tanco staff administration of businesses: help their admins (password reset), internal notes, plan changes made by
 * Tanco (free days, cancel, resume), reports and CSV exports. Every change is written to the business's own audit log
 * (actorType PLATFORM, so the owner sees what Tanco did) and to the platform activity log.
 */
@Injectable()
export class PlatformAdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
  ) {}

  private async business(tx: Db, id: string) {
    const b = await tx.tenant.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!b) throw Errors.notFound('Business');
    return b;
  }

  private async log(tx: Db, businessId: string, actorId: string, action: string, platformAction: string, entity: string, entityId: string, before: object | undefined, after: object, name: string) {
    await tx.auditLog.create({ data: { tenantId: businessId, actorId, actorType: 'PLATFORM', action, entity, entityId, before: before ?? undefined, after } });
    await tx.platformAuditLog.create({ data: { actorId, action: platformAction, entity, entityId, before: before ? { ...before, name } : undefined, after: { ...after, name, businessId } } });
  }

  /**
   * Reset a business admin's password (owner or manager of this business). A new temporary password is emailed to
   * them only (Tanco staff never see it); every session they have is signed out; they choose a new password at their
   * next sign-in, and two-step sign-in stays as it was. Tanco staff accounts are managed under Staff instead.
   */
  async resetMemberPassword(actor: { id: string; name: string }, businessId: string, userId: string) {
    const temp = randomToken(12);
    const hash = await bcrypt.hash(temp, BCRYPT_ROUNDS);
    const { user, business } = await this.prisma.system.$transaction(async (tx) => {
      const business = await this.business(tx, businessId);
      const m = await tx.membership.findFirst({ where: { tenantId: businessId, userId }, include: { user: true } });
      if (!m) throw Errors.notFound('Team member');
      if (m.role !== 'OWNER' && m.role !== 'MANAGER') throw Errors.policy('Only owners and managers can have their password reset here. Hosts can ask their owner.');
      if (m.user.isPlatformAdmin) throw Errors.policy('This is a Tanco staff account: manage it under Staff.');
      await tx.user.update({ where: { id: userId }, data: { passwordHash: hash, mustChangePassword: true, tokensValidAfter: new Date(), failedLogins: 0, lockedUntil: null } });
      await this.log(tx, businessId, actor.id, 'platform.password_reset', 'member.password_reset', 'User', userId, undefined, { email: m.user.email, role: m.role }, business.name);
      return { user: m.user, business };
    });
    const url = `${env().WEB_ORIGIN.replace(/\/+$/, '')}/login`;
    await this.email.send({
      tenantId: businessId,
      to: user.email,
      subject: 'Your Tanco Reserve password was reset',
      text:
        `Hi ${user.name},\n\nTanco support reset your password for ${business.name} at your request.\n` +
        `Sign in: ${url}\nEmail: ${user.email}\nTemporary password: ${temp}\n\nYou'll choose a new password when you sign in. You were signed out everywhere.\n` +
        `If you didn't ask for this, reply to this email or contact Tanco support right away.`,
      html:
        `<p>Hi ${escapeHtml(user.name)},</p><p>Tanco support reset your password for <strong>${escapeHtml(business.name)}</strong> at your request.</p>` +
        `<p><a href="${url}">Sign in</a> with <strong>${escapeHtml(user.email)}</strong> and this temporary password: <code>${temp}</code></p>` +
        `<p>You'll choose a new password when you sign in. You were signed out everywhere.</p><p>If you didn't ask for this, reply to this email or contact Tanco support right away.</p>`,
      tags: { type: 'platform.member_password_reset' },
    });
    return { ok: true as const, email: user.email };
  }

  async addNote(actorId: string, businessId: string, body: string) {
    return this.prisma.system.$transaction(async (tx) => {
      const b = await this.business(tx, businessId);
      const n = await tx.platformNote.create({ data: { businessId, authorId: actorId, body } });
      await tx.platformAuditLog.create({ data: { actorId, action: 'note.added', entity: 'Tenant', entityId: businessId, after: { name: b.name } } });
      const author = await tx.user.findUnique({ where: { id: actorId }, select: { name: true } });
      return { id: n.id, body: n.body, at: n.at.toISOString(), author: author?.name ?? null };
    });
  }

  /** Free days added to the running plan (no charge), e.g. after an outage or as a goodwill gesture. */
  async extend(actorId: string, businessId: string, days: number, reason: string) {
    return this.prisma.system.$transaction(async (tx) => {
      const b = await this.business(tx, businessId);
      const s = await tx.subscription.findUnique({ where: { tenantId: businessId } });
      if (!s || s.status === 'CANCELED') throw Errors.policy('This business has no running plan to extend');
      const end = new Date(s.currentPeriodEnd.getTime() + days * DAY);
      await tx.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: end } });
      await this.log(tx, businessId, actorId, 'platform.plan_extended', 'subscription.extended', 'Subscription', s.id, { periodEnd: s.currentPeriodEnd.toISOString() }, { periodEnd: end.toISOString(), days, reason }, b.name);
      return { periodEnd: end.toISOString() };
    });
  }

  /** Cancel at the end of the paid period (nothing more is charged), or undo that. */
  async setCancel(actorId: string, businessId: string, cancel: boolean, reason: string) {
    return this.prisma.system.$transaction(async (tx) => {
      const b = await this.business(tx, businessId);
      const s = await tx.subscription.findUnique({ where: { tenantId: businessId } });
      if (!s || s.status === 'CANCELED') throw Errors.policy('This business has no running plan');
      if (s.cancelAtPeriodEnd === cancel) throw Errors.policy(cancel ? 'The plan is already set to end' : 'The plan is not set to end');
      await tx.subscription.update({ where: { id: s.id }, data: { cancelAtPeriodEnd: cancel } });
      await this.log(tx, businessId, actorId, cancel ? 'platform.plan_cancel' : 'platform.plan_resume', cancel ? 'subscription.cancel_scheduled' : 'subscription.resumed', 'Subscription', s.id, { cancelAtPeriodEnd: !cancel }, { cancelAtPeriodEnd: cancel, reason, periodEnd: s.currentPeriodEnd.toISOString() }, b.name);
      return { cancelAtPeriodEnd: cancel, periodEnd: s.currentPeriodEnd.toISOString() };
    });
  }

  /* ---------- Reports ---------- */

  async reports(q: ReportFilters, now = new Date()) {
    const { from, to } = range(q, now);
    const db = this.prisma.system;
    // The same filters on every figure: business type and status on the business, plan on its subscription.
    const t = businessCond(q);
    const plan = (col: Prisma.Sql) => (q.planId ? Prisma.sql`AND ${col} = ${q.planId}` : Prisma.empty);
    const hasPlan = q.planId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "Subscription" s WHERE s."tenantId" = t.id AND s."planId" = ${q.planId})` : Prisma.empty;
    const bills = Prisma.sql`FROM "SubscriptionInvoice" i JOIN "Tenant" t ON t.id = i."tenantId" JOIN "Subscription" s ON s.id = i."subscriptionId"
      WHERE i.status = 'PAID' AND i."paidAt" >= ${from} AND i."paidAt" < ${to} ${t} ${plan(Prisma.sql`s."planId"`)}`;
    const [signups, revenue, byPlan, byIndustry, bookings, subs, totals, plans] = await Promise.all([
      db.$queryRaw<{ m: string; n: number }[]>`SELECT to_char(date_trunc('month', t."createdAt" AT TIME ZONE 'UTC'), 'YYYY-MM') AS m, count(*)::int AS n
        FROM "Tenant" t WHERE t."createdAt" >= ${from} AND t."createdAt" < ${to} ${t} ${hasPlan} GROUP BY 1 ORDER BY 1`,
      db.$queryRaw<{ m: string; total: number; n: number }[]>`SELECT to_char(date_trunc('month', i."paidAt" AT TIME ZONE 'UTC'), 'YYYY-MM') AS m, coalesce(sum(i."totalMinor"), 0)::int AS total, count(*)::int AS n
        ${bills} GROUP BY 1 ORDER BY 1`,
      db.$queryRaw<{ plan: string; total: number; n: number }[]>`SELECT i."planName" AS plan, coalesce(sum(i."totalMinor"), 0)::int AS total, count(*)::int AS n ${bills} GROUP BY 1 ORDER BY 2 DESC`,
      db.$queryRaw<{ industry: string; total: number; businesses: number }[]>`SELECT t.industry, coalesce(sum(i."totalMinor"), 0)::int AS total, count(DISTINCT i."tenantId")::int AS businesses
        ${bills} GROUP BY 1 ORDER BY 2 DESC`,
      db.$queryRaw<{ industry: string; n: number }[]>`SELECT t.industry, count(*)::int AS n FROM "Reservation" r JOIN "Tenant" t ON t.id = r."tenantId"
        WHERE r."createdAt" >= ${from} AND r."createdAt" < ${to} AND r.status NOT IN ('HELD', 'EXPIRED') ${t} ${hasPlan} GROUP BY 1 ORDER BY 2 DESC`,
      db.subscription.groupBy({
        by: ['status'],
        where: { ...(q.planId ? { planId: q.planId } : {}), tenant: { ...(q.industry ? { industry: q.industry } : {}), ...(q.status ? { status: q.status } : {}) } },
        _count: { _all: true },
      }),
      db.$queryRaw<{ total: number; discount: number; n: number }[]>`SELECT coalesce(sum(i."totalMinor"), 0)::int AS total, coalesce(sum(i."discountMinor"), 0)::int AS discount, count(*)::int AS n ${bills}`,
      db.subscriptionPlan.findMany({ orderBy: [{ industry: { sort: 'asc', nulls: 'first' } }, { sortOrder: 'asc' }], select: { id: true, name: true, industry: true } }),
    ]);
    const months: string[] = [];
    for (let m = monthStart(from); m < to; m = monthStart(m, 1)) months.push(m.toISOString().slice(0, 7));
    return {
      from: from.toISOString().slice(0, 10),
      to: new Date(to.getTime() - DAY).toISOString().slice(0, 10),
      filters: { industry: q.industry ?? null, planId: q.planId ?? null, status: q.status ?? null },
      /** Plans to filter by. */
      plans,
      currency: 'USD',
      totals: {
        revenueMinor: totals[0]?.total ?? 0,
        discountsMinor: totals[0]?.discount ?? 0,
        bills: totals[0]?.n ?? 0,
        newBusinesses: signups.reduce((n, r) => n + r.n, 0),
        bookings: bookings.reduce((n, r) => n + r.n, 0),
      },
      months: months.map((m) => ({ month: m, signups: signups.find((r) => r.m === m)?.n ?? 0, revenueMinor: revenue.find((r) => r.m === m)?.total ?? 0, bills: revenue.find((r) => r.m === m)?.n ?? 0 })),
      revenueByPlan: byPlan.map((r) => ({ plan: r.plan, revenueMinor: r.total, bills: r.n })),
      revenueByIndustry: byIndustry.map((r) => ({ industry: r.industry, revenueMinor: r.total, businesses: r.businesses })),
      bookingsByIndustry: bookings.map((r) => ({ industry: r.industry, bookings: r.n })),
      subscriptionsByStatus: Object.fromEntries(subs.map((r) => [r.status, r._count._all])),
    };
  }

  /* ---------- CSV exports (counts and business data only; never customer details) ---------- */

  async exportBusinesses(q: ReportFilters = {}) {
    const rows = await this.prisma.system.tenant.findMany({
      where: { ...(q.industry ? { industry: q.industry } : {}), ...(q.status ? { status: q.status } : {}), ...(q.planId ? { subscription: { is: { planId: q.planId } } } : {}) },
      orderBy: { createdAt: 'asc' },
      include: { subscription: { include: { plan: true, promotion: true } }, memberships: { where: { role: 'OWNER' }, include: { user: { select: { email: true } } } }, _count: { select: { memberships: true, services: true } } },
    });
    const since = new Date(Date.now() - 30 * DAY);
    const counts = await this.prisma.system.reservation.groupBy({ by: ['tenantId'], where: { createdAt: { gte: since }, status: { notIn: ['HELD', 'EXPIRED'] } }, _count: { _all: true } });
    return toCsv(
      ['business_id', 'name', 'slug', 'industry', 'status', 'created', 'contact_email', 'owner_emails', 'team_members', 'services', 'bookings_30d', 'plan', 'plan_status', 'ends_at_period_end', 'period_end', 'billing_months', 'next_bill', 'currency'],
      rows.map((r) => [
        r.id,
        r.name,
        r.slug,
        r.industry,
        r.status,
        r.createdAt,
        r.email,
        r.memberships.map((m) => m.user.email).join(' '),
        r._count.memberships,
        r._count.services,
        counts.find((c) => c.tenantId === r.id)?._count._all ?? 0,
        r.subscription?.plan.name ?? '',
        r.subscription?.status ?? 'NONE',
        r.subscription ? (r.subscription.cancelAtPeriodEnd ? 'yes' : 'no') : '',
        r.subscription?.currentPeriodEnd ?? '',
        r.subscription?.termMonths ?? '',
        r.subscription && r.subscription.status !== 'CANCELED' ? money(nextBill(r.subscription).totalMinor) : '',
        r.subscription?.currency ?? '',
      ]),
    );
  }

  async exportInvoices(q: ReportFilters) {
    const { from, to } = range(q);
    const rows = await this.prisma.system.subscriptionInvoice.findMany({
      where: {
        paidAt: { gte: from, lt: to },
        subscription: { ...(q.planId ? { planId: q.planId } : {}), tenant: { ...(q.industry ? { industry: q.industry } : {}), ...(q.status ? { status: q.status } : {}) } },
      },
      orderBy: { paidAt: 'asc' },
      include: { subscription: { include: { tenant: { select: { name: true, industry: true } } } } },
    });
    return toCsv(
      ['bill_id', 'paid_at', 'business_id', 'business', 'industry', 'plan', 'period_start', 'period_end', 'amount', 'discount', 'total', 'currency', 'promotion_code', 'status'],
      rows.map((i) => [i.id, i.paidAt, i.tenantId, i.subscription.tenant.name, i.subscription.tenant.industry, i.planName, i.periodStart, i.periodEnd, money(i.amountMinor), money(i.discountMinor), money(i.totalMinor), i.currency, i.promotionCode, i.status]),
    );
  }

  async exportActivity(q: { from?: string; to?: string }) {
    const { from, to } = range(q);
    const rows = await this.prisma.system.platformAuditLog.findMany({ where: { at: { gte: from, lt: to } }, orderBy: { at: 'asc' }, take: 50_000 });
    const people = await this.prisma.system.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId))] } }, select: { id: true, name: true, email: true } });
    const who = (id: string) => people.find((p) => p.id === id);
    return toCsv(
      ['at', 'actor', 'actor_email', 'action', 'entity', 'entity_id', 'details'],
      rows.map((r) => [r.at, who(r.actorId)?.name ?? '', who(r.actorId)?.email ?? '', r.action, r.entity, r.entityId, JSON.stringify(r.after ?? {})]),
    );
  }
}

