import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { DateTime } from 'luxon';
import { assignableRoles, guestPatchSchema, inviteMemberSchema, memberRoleSchema } from '@tanco/shared';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { randomToken } from '../common/crypto';
import { env } from '../config/env';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, CurrentTenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { escapeHtml } from '../auth/auth.service';
import { assertDateRange, reference, todayIn } from './admin.util';
import { auditQuerySchema, guestsQuerySchema, rangeQuerySchema } from './schemas';

const COUNTED = ['CONFIRMED', 'SEATED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
const HONOURED = ['CONFIRMED', 'SEATED', 'CHECKED_IN', 'COMPLETED'];

interface ServiceRow {
  serviceId: string | null;
  name: string | null;
  bookings: bigint;
  quantity: bigint;
  revenue: bigint;
}

interface DayRow {
  day: string;
  bookings: bigint;
  covers: bigint;
  cancellations: bigint;
  noShows: bigint;
  online: bigint;
}

/** Guests, reports, members, audit trail, payments. */
@Controller('v1/admin')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class StaffController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
  ) {}

  /* ---------- Guests ---------- */

  @Get('guests')
  guests(@CurrentTenant() t: TenantContext, @Query() query: unknown) {
    const { search } = parse(guestsQuerySchema, query);
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const rows = await tx.guest.findMany({
        where: {
          tenantId: t.tenantId,
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { email: { contains: search, mode: 'insensitive' } },
                  { phone: { contains: search } },
                ],
              }
            : {}),
        },
        orderBy: { updatedAt: 'desc' },
        take: 100,
      });
      const last = rows.length
        ? await tx.reservation.groupBy({
            by: ['guestId'],
            where: { guestId: { in: rows.map((g) => g.id) }, status: { in: ['COMPLETED', 'SEATED'] } },
            _max: { startAt: true },
          })
        : [];
      const lastBy = new Map(last.map((l) => [l.guestId, l._max.startAt]));
      return {
        items: rows.map((g) => ({
          id: g.id,
          name: g.name,
          email: g.email,
          phone: g.phone,
          notes: g.notes,
          tags: g.tags,
          visitCount: g.visitCount,
          noShowCount: g.noShowCount,
          lastVisitAt: lastBy.get(g.id)?.toISOString() ?? null,
        })),
      };
    });
  }

  @Patch('guests/:id')
  patchGuest(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(guestPatchSchema, body);
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const before = await tx.guest.findFirst({ where: { id, tenantId: t.tenantId } });
      if (!before) throw Errors.notFound('Guest');
      const g = await tx.guest.update({ where: { id }, data: input });
      await this.audit.record(tx, t.tenantId, actorOf(u), 'guest.updated', 'Guest', id, { notes: before.notes, tags: before.tags }, input);
      return { id: g.id, name: g.name, email: g.email, phone: g.phone, notes: g.notes, tags: g.tags, visitCount: g.visitCount, noShowCount: g.noShowCount };
    });
  }

  /* ---------- Reports ---------- */

  /**
   * Daily booking totals by the tenant's local calendar day. "startAt" is timestamptz, so
   * "startAt" AT TIME ZONE <tenant tz> gives the local wall-clock time.
   * bookings = confirmed/seated/checked-in/completed/cancelled/no-show (holds, unpaid, pending approval,
   * rejected and expired excluded); covers = guests/seats/units of bookings that were (or will be) honoured.
   * Also: byService (revenue = frozen quote total, else priceMinor), bySource, cancellationRate, noShowRate,
   * avgLeadTimeHours (booking created -> start, walk-ins excluded).
   */
  @Get('reports/bookings')
  @Roles('OWNER', 'MANAGER')
  async report(@CurrentTenant() t: TenantContext, @Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    const q = parse(rangeQuerySchema, query);
    const zone = t.tenant.timeZone;
    const to = q.to ?? todayIn(zone);
    const from = q.from ?? DateTime.fromISO(to).minus({ days: 29 }).toISODate()!;
    assertDateRange(from, to);
    const rid = t.tenantId;
    const { rows, services, sources, lead } = await this.prisma.tenantTx(rid, async (tx) => {
      const rows = await tx.$queryRaw<DayRow[]>`
        WITH days AS (
          SELECT to_char(d, 'YYYY-MM-DD') AS day FROM generate_series(${from}::date, ${to}::date, interval '1 day') AS d
        ), r AS (
          SELECT to_char(("startAt" AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS day, status, source, "partySize"
            FROM "Reservation"
           WHERE "tenantId" = ${t.tenantId}
             AND status::text = ANY(${COUNTED})
             AND ("startAt" AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date
        )
        SELECT days.day,
               count(r.status) AS bookings,
               coalesce(sum(r."partySize") FILTER (WHERE r.status::text = ANY(${HONOURED})), 0) AS covers,
               count(*) FILTER (WHERE r.status = 'CANCELLED') AS cancellations,
               count(*) FILTER (WHERE r.status = 'NO_SHOW') AS "noShows",
               count(*) FILTER (WHERE r.source IN ('WIDGET','HOSTED')) AS online
          FROM days LEFT JOIN r ON r.day = days.day
         GROUP BY days.day ORDER BY days.day`;
      const inRange = Prisma.sql`r."tenantId" = ${rid} AND r.status::text = ANY(${COUNTED})
             AND (r."startAt" AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date`;
      const services = await tx.$queryRaw<ServiceRow[]>`
        SELECT r."serviceId", s.name, count(*) AS bookings,
               coalesce(sum(r."partySize") FILTER (WHERE r.status::text = ANY(${HONOURED})), 0) AS quantity,
               coalesce(sum(coalesce((r.quote->>'total_minor')::bigint, r."priceMinor"::bigint, 0)) FILTER (WHERE r.status::text = ANY(${HONOURED})), 0) AS revenue
          FROM "Reservation" r LEFT JOIN "Service" s ON s.id = r."serviceId"
         WHERE ${inRange}
         GROUP BY r."serviceId", s.name
         ORDER BY count(*) DESC, s.name NULLS LAST`;
      const sources = await tx.$queryRaw<{ source: string; bookings: bigint }[]>`
        SELECT r.source::text AS source, count(*) AS bookings FROM "Reservation" r WHERE ${inRange} GROUP BY r.source ORDER BY count(*) DESC, r.source`;
      const [lead] = await tx.$queryRaw<{ hours: number | null }[]>`
        SELECT (avg(extract(epoch FROM (r."startAt" - r."createdAt"))) / 3600)::float8 AS hours
          FROM "Reservation" r WHERE ${inRange} AND r.source <> 'WALK_IN' AND r."startAt" > r."createdAt"`;
      return { rows, services, sources, lead };
    });
    const days = rows.map((d) => ({
      day: d.day,
      bookings: Number(d.bookings),
      covers: Number(d.covers),
      cancellations: Number(d.cancellations),
      noShows: Number(d.noShows),
      online: Number(d.online),
    }));
    const sum = (k: keyof (typeof days)[number]) => days.reduce((s, d) => s + (d[k] as number), 0);
    const totals = { bookings: sum('bookings'), covers: sum('covers'), cancellations: sum('cancellations'), noShows: sum('noShows'), online: sum('online') };
    const honourable = totals.bookings - totals.cancellations;
    const noShowRate = honourable > 0 ? Math.round((totals.noShows / honourable) * 1000) / 1000 : 0;
    const cancellationRate = totals.bookings > 0 ? Math.round((totals.cancellations / totals.bookings) * 1000) / 1000 : 0;
    const byService = services.map((r) => ({
      serviceId: r.serviceId,
      name: r.name ?? 'Table reservations',
      bookings: Number(r.bookings),
      quantity: Number(r.quantity),
      covers: Number(r.quantity),
      revenueMinor: Number(r.revenue),
    }));
    const bySource = sources.map((r) => ({ source: r.source, bookings: Number(r.bookings) }));
    const avgLeadTimeHours = lead?.hours == null ? null : Math.round(lead.hours * 10) / 10;

    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="bookings-${from}-to-${to}.csv"`);
      const lines = ['day,bookings,covers,cancellations,noShows,online', ...days.map((d) => [d.day, d.bookings, d.covers, d.cancellations, d.noShows, d.online].join(','))];
      return lines.join('\n') + '\n';
    }
    return { from, to, totals: { ...totals, noShowRate }, days, byService, bySource, cancellationRate, noShowRate, avgLeadTimeHours };
  }

  /* ---------- Members ---------- */

  @Get('members')
  @Roles('OWNER', 'MANAGER')
  members(@CurrentTenant() t: TenantContext) {
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const rows = await tx.membership.findMany({ where: { tenantId: t.tenantId }, include: { user: true }, orderBy: { createdAt: 'asc' } });
      return { items: rows.map((m) => ({ id: m.id, userId: m.userId, name: m.user.name, email: m.user.email, role: m.role })) };
    });
  }

  @Post('members')
  @Roles('OWNER', 'MANAGER')
  async invite(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(inviteMemberSchema, body);
    // Managers add managers and hosts; only an owner adds an owner (no privilege escalation).
    if (!assignableRoles(t.role).includes(input.role)) throw Errors.forbidden('Only an owner can add an owner');
    const tempPassword = randomToken(12);
    const result = await this.prisma.tenantTx(t.tenantId, async (tx) => {
      let user = await tx.user.findUnique({ where: { email: input.email } });
      const isNew = !user;
      if (!user) {
        // Temporary password: every admin route answers 403 PASSWORD_CHANGE_REQUIRED until the user sets their own.
        user = await tx.user.create({ data: { email: input.email, name: input.name, passwordHash: await bcrypt.hash(tempPassword, 10), mustChangePassword: true } });
      } else if (await tx.membership.findFirst({ where: { tenantId: t.tenantId, userId: user.id } })) {
        throw Errors.policy('This person is already a member of this business');
      }
      const m = await tx.membership.create({ data: { tenantId: t.tenantId, userId: user.id, role: input.role } });
      const member = { id: m.id, userId: user.id, name: user.name, email: user.email, role: m.role };
      await this.audit.record(tx, t.tenantId, actorOf(u), 'member.invited', 'Membership', m.id, undefined, member);
      return { member, isNew };
    });

    const login = `${env().WEB_ORIGIN.replace(/\/+$/, '')}/login`;
    const name = t.tenant.name;
    const pw = result.isNew ? `\nTemporary password: ${tempPassword}\nYou will be asked to choose your own password when you sign in.` : '\nSign in with your existing password.';
    await this.email.send({
      tenantId: t.tenantId,
      to: result.member.email,
      subject: `You've been invited to ${name} on Tanco Reserve`,
      text: `Hi ${input.name},\n\n${u.name} added you to ${name} as ${input.role}.\nSign in: ${login}\nEmail: ${result.member.email}${pw}\n`,
      html:
        `<p>Hi ${escapeHtml(input.name)},</p><p>${escapeHtml(u.name)} added you to <strong>${escapeHtml(name)}</strong> as ${input.role}.</p>` +
        `<p><a href="${login}">Sign in</a> with <strong>${escapeHtml(result.member.email)}</strong>.</p>` +
        (result.isNew ? `<p>Temporary password: <code>${tempPassword}</code><br>You will be asked to choose your own password when you sign in.</p>` : '<p>Use your existing password.</p>'),
      tags: { type: 'member.invited' },
    });
    return result.member;
  }

  /**
   * Lock the tenant's owner memberships, then check the last-owner rule, so two owners demoting or
   * removing each other concurrently cannot leave the business without an owner.
   */
  private async ownerCount(tx: Tx, tenantId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Membership" WHERE "tenantId" = ${tenantId} AND role = 'OWNER' FOR UPDATE`;
    return rows.length;
  }

  @Patch('members/:id')
  @Roles('OWNER', 'MANAGER')
  changeRole(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const { role } = parse(memberRoleSchema, body);
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const m = await tx.membership.findFirst({ where: { id, tenantId: t.tenantId }, include: { user: true } });
      if (!m) throw Errors.notFound('Member');
      if (m.userId === u.id) throw Errors.policy('You cannot change your own role; ask an owner');
      if (m.role === 'OWNER' && t.role !== 'OWNER') throw Errors.forbidden('Only an owner can change an owner');
      if (!assignableRoles(t.role).includes(role)) throw Errors.forbidden('Only an owner can make someone an owner');
      const view = (r: typeof role) => ({ id: m.id, userId: m.userId, name: m.user.name, email: m.user.email, role: r });
      if (m.role === role) return view(role);
      if (m.role === 'OWNER' && (await this.ownerCount(tx, t.tenantId)) <= 1) throw Errors.policy('A business must keep at least one owner');
      await tx.membership.update({ where: { id }, data: { role } });
      await this.audit.record(tx, t.tenantId, actorOf(u), 'member.role_changed', 'Membership', id, { userId: m.userId, role: m.role }, { userId: m.userId, role });
      return view(role);
    });
  }

  @Delete('members/:id')
  @HttpCode(204)
  @Roles('OWNER', 'MANAGER')
  removeMember(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const m = await tx.membership.findFirst({ where: { id, tenantId: t.tenantId }, include: { user: true } });
      if (!m) throw Errors.notFound('Member');
      if (m.userId === u.id) throw Errors.policy('You cannot remove yourself; ask an owner');
      if (m.role === 'OWNER' && t.role !== 'OWNER') throw Errors.forbidden('Only an owner can remove an owner');
      if (m.role === 'OWNER' && (await this.ownerCount(tx, t.tenantId)) <= 1) throw Errors.policy('A business must keep at least one owner');
      await tx.membership.delete({ where: { id } });
      await this.audit.record(tx, t.tenantId, actorOf(u), 'member.removed', 'Membership', id, { userId: m.userId, email: m.user.email, role: m.role }, undefined);
    });
  }

  /* ---------- Audit ---------- */

  @Get('audit')
  @Roles('OWNER')
  auditLog(@CurrentTenant() t: TenantContext, @Query() query: unknown) {
    const { limit } = parse(auditQuerySchema, query);
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const rows = await tx.auditLog.findMany({ where: { tenantId: t.tenantId }, orderBy: { at: 'desc' }, take: limit });
      const ids = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))];
      const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const names = new Map(users.map((x) => [x.id, x.name]));
      return {
        items: rows.map((r) => ({
          id: r.id,
          at: r.at.toISOString(),
          actorType: r.actorType,
          actorName: r.actorId ? (names.get(r.actorId) ?? null) : r.actorType === 'GUEST' ? 'Guest' : 'System',
          action: r.action,
          entity: r.entity,
          entityId: r.entityId,
          before: r.before,
          after: r.after,
        })),
      };
    });
  }

  /* ---------- Payments ---------- */

  @Get('payments')
  @Roles('OWNER', 'MANAGER')
  payments(@CurrentTenant() t: TenantContext, @Query() query: unknown) {
    const q = parse(rangeQuerySchema, query);
    const zone = t.tenant.timeZone;
    const to = q.to ?? todayIn(zone);
    const from = q.from ?? DateTime.fromISO(to).minus({ days: 29 }).toISODate()!;
    assertDateRange(from, to);
    const gte = DateTime.fromISO(from, { zone }).startOf('day').toJSDate();
    const lt = DateTime.fromISO(to, { zone }).plus({ days: 1 }).startOf('day').toJSDate();
    return this.prisma.tenantTx(t.tenantId, async (tx) => {
      const rows = await tx.payment.findMany({
        where: { tenantId: t.tenantId, createdAt: { gte, lt } },
        include: { reservation: { include: { guest: { select: { name: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      return {
        items: rows.map((p) => ({
          id: p.id,
          reservationId: p.reservationId,
          reference: reference(p.reservationId),
          guestName: p.reservation.guest?.name ?? null,
          provider: p.provider,
          amountMinor: p.amountMinor,
          currency: p.currency,
          status: p.status,
          refundedMinor: p.refundedMinor,
          createdAt: p.createdAt.toISOString(),
        })),
      };
    });
  }
}
