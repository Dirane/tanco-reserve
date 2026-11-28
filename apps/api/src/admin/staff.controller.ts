import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import bcrypt from 'bcryptjs';
import { DateTime } from 'luxon';
import { guestPatchSchema, inviteMemberSchema } from '@tanco/shared';
import { PrismaService } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { randomToken } from '../common/crypto';
import { env } from '../config/env';
import { EMAIL_SENDER, type EmailSender } from '../integrations/ports';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, Tenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';
import { escapeHtml } from '../auth/auth.service';
import { assertDateRange, reference, todayIn } from './admin.util';
import { auditQuerySchema, guestsQuerySchema, rangeQuerySchema } from './schemas';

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
  guests(@Tenant() t: TenantContext, @Query() query: unknown) {
    const { search } = parse(guestsQuerySchema, query);
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const rows = await tx.guest.findMany({
        where: {
          restaurantId: t.restaurantId,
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
  patchGuest(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(guestPatchSchema, body);
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const before = await tx.guest.findFirst({ where: { id, restaurantId: t.restaurantId } });
      if (!before) throw Errors.notFound('Guest');
      const g = await tx.guest.update({ where: { id }, data: input });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'guest.updated', 'Guest', id, { notes: before.notes, tags: before.tags }, input);
      return { id: g.id, name: g.name, email: g.email, phone: g.phone, notes: g.notes, tags: g.tags, visitCount: g.visitCount, noShowCount: g.noShowCount };
    });
  }

  /* ---------- Reports ---------- */

  /**
   * Daily booking totals by the restaurant's local calendar day. "startAt" is timestamptz, so
   * "startAt" AT TIME ZONE <restaurant tz> gives the local wall-clock time.
   * bookings = confirmed/seated/completed/cancelled/no-show (holds, unpaid and expired excluded);
   * covers = guests of bookings that were (or will be) honoured.
   */
  @Get('reports/bookings')
  @Roles('OWNER', 'MANAGER')
  async report(@Tenant() t: TenantContext, @Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    const q = parse(rangeQuerySchema, query);
    const zone = t.restaurant.timeZone;
    const to = q.to ?? todayIn(zone);
    const from = q.from ?? DateTime.fromISO(to).minus({ days: 29 }).toISODate()!;
    assertDateRange(from, to);
    const rows = await this.prisma.tenantTx(t.restaurantId, (tx) =>
      tx.$queryRaw<DayRow[]>`
        WITH days AS (
          SELECT to_char(d, 'YYYY-MM-DD') AS day FROM generate_series(${from}::date, ${to}::date, interval '1 day') AS d
        ), r AS (
          SELECT to_char(("startAt" AT TIME ZONE ${zone})::date, 'YYYY-MM-DD') AS day, status, source, "partySize"
            FROM "Reservation"
           WHERE "restaurantId" = ${t.restaurantId}
             AND status IN ('CONFIRMED','SEATED','COMPLETED','CANCELLED','NO_SHOW')
             AND ("startAt" AT TIME ZONE ${zone})::date BETWEEN ${from}::date AND ${to}::date
        )
        SELECT days.day,
               count(r.status) AS bookings,
               coalesce(sum(r."partySize") FILTER (WHERE r.status IN ('CONFIRMED','SEATED','COMPLETED')), 0) AS covers,
               count(*) FILTER (WHERE r.status = 'CANCELLED') AS cancellations,
               count(*) FILTER (WHERE r.status = 'NO_SHOW') AS "noShows",
               count(*) FILTER (WHERE r.source IN ('WIDGET','HOSTED')) AS online
          FROM days LEFT JOIN r ON r.day = days.day
         GROUP BY days.day ORDER BY days.day`,
    );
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

    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="bookings-${from}-to-${to}.csv"`);
      const lines = ['day,bookings,covers,cancellations,noShows,online', ...days.map((d) => [d.day, d.bookings, d.covers, d.cancellations, d.noShows, d.online].join(','))];
      return lines.join('\n') + '\n';
    }
    return { from, to, totals: { ...totals, noShowRate }, days };
  }

  /* ---------- Members ---------- */

  @Get('members')
  @Roles('OWNER')
  members(@Tenant() t: TenantContext) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const rows = await tx.membership.findMany({ where: { restaurantId: t.restaurantId }, include: { user: true }, orderBy: { createdAt: 'asc' } });
      return { items: rows.map((m) => ({ id: m.id, userId: m.userId, name: m.user.name, email: m.user.email, role: m.role })) };
    });
  }

  @Post('members')
  @Roles('OWNER')
  async invite(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Body() body: unknown) {
    const input = parse(inviteMemberSchema, body);
    const tempPassword = randomToken(9);
    const result = await this.prisma.tenantTx(t.restaurantId, async (tx) => {
      let user = await tx.user.findUnique({ where: { email: input.email } });
      const isNew = !user;
      if (!user) {
        user = await tx.user.create({ data: { email: input.email, name: input.name, passwordHash: await bcrypt.hash(tempPassword, 10) } });
      } else if (await tx.membership.findFirst({ where: { restaurantId: t.restaurantId, userId: user.id } })) {
        throw Errors.policy('This person is already a member of this restaurant');
      }
      const m = await tx.membership.create({ data: { restaurantId: t.restaurantId, userId: user.id, role: input.role } });
      const member = { id: m.id, userId: user.id, name: user.name, email: user.email, role: m.role };
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'member.invited', 'Membership', m.id, undefined, member);
      return { member, isNew };
    });

    const login = `${env().WEB_ORIGIN.replace(/\/+$/, '')}/login`;
    const name = t.restaurant.name;
    const pw = result.isNew ? `\nTemporary password: ${tempPassword}\nPlease change it after you sign in.` : '\nSign in with your existing password.';
    await this.email.send({
      restaurantId: t.restaurantId,
      to: result.member.email,
      subject: `You've been invited to ${name} on Tanco Reserve`,
      text: `Hi ${input.name},\n\n${u.name} added you to ${name} as ${input.role}.\nSign in: ${login}\nEmail: ${result.member.email}${pw}\n`,
      html:
        `<p>Hi ${escapeHtml(input.name)},</p><p>${escapeHtml(u.name)} added you to <strong>${escapeHtml(name)}</strong> as ${input.role}.</p>` +
        `<p><a href="${login}">Sign in</a> with <strong>${escapeHtml(result.member.email)}</strong>.</p>` +
        (result.isNew ? `<p>Temporary password: <code>${tempPassword}</code><br>Please change it after you sign in.</p>` : '<p>Use your existing password.</p>'),
      tags: { type: 'member.invited' },
    });
    return result.member;
  }

  @Delete('members/:id')
  @HttpCode(204)
  @Roles('OWNER')
  removeMember(@Tenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const m = await tx.membership.findFirst({ where: { id, restaurantId: t.restaurantId }, include: { user: true } });
      if (!m) throw Errors.notFound('Member');
      if (m.role === 'OWNER') {
        const owners = await tx.membership.count({ where: { restaurantId: t.restaurantId, role: 'OWNER' } });
        if (owners <= 1) throw Errors.policy('A restaurant must keep at least one owner');
      }
      await tx.membership.delete({ where: { id } });
      await this.audit.record(tx, t.restaurantId, actorOf(u), 'member.removed', 'Membership', id, { userId: m.userId, email: m.user.email, role: m.role }, undefined);
    });
  }

  /* ---------- Audit ---------- */

  @Get('audit')
  @Roles('OWNER')
  auditLog(@Tenant() t: TenantContext, @Query() query: unknown) {
    const { limit } = parse(auditQuerySchema, query);
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const rows = await tx.auditLog.findMany({ where: { restaurantId: t.restaurantId }, orderBy: { at: 'desc' }, take: limit });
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
  payments(@Tenant() t: TenantContext, @Query() query: unknown) {
    const q = parse(rangeQuerySchema, query);
    const zone = t.restaurant.timeZone;
    const to = q.to ?? todayIn(zone);
    const from = q.from ?? DateTime.fromISO(to).minus({ days: 29 }).toISODate()!;
    assertDateRange(from, to);
    const gte = DateTime.fromISO(from, { zone }).startOf('day').toJSDate();
    const lt = DateTime.fromISO(to, { zone }).plus({ days: 1 }).startOf('day').toJSDate();
    return this.prisma.tenantTx(t.restaurantId, async (tx) => {
      const rows = await tx.payment.findMany({
        where: { restaurantId: t.restaurantId, createdAt: { gte, lt } },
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
