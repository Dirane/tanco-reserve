import { Controller, Get, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma, type Guest } from '@prisma/client';
import { PrismaService, type Tx } from '../db/prisma.service';
import { AuditService } from '../core/audit.service';
import { Errors } from '../common/errors';
import { AuthGuard, RolesGuard, TenantGuard } from '../auth/guards';
import { actorOf, CurrentUser, Roles, CurrentTenant } from '../auth/decorators';
import type { AuthUser, TenantContext } from '../auth/types';

export const ERASED_NAME = 'Erased guest';

/** Waitlist entries are not linked by id; they belong to the guest when email or phone match. */
function waitlistWhere(rid: string, g: Pick<Guest, 'email' | 'phone'>): Prisma.WaitlistEntryWhereInput | null {
  const or: Prisma.WaitlistEntryWhereInput[] = [];
  if (g.email) or.push({ email: { equals: g.email, mode: 'insensitive' } });
  if (g.phone) or.push({ phone: g.phone });
  return or.length ? { tenantId: rid, OR: or } : null;
}

const reference = (id: string) => `TR-${id.slice(-6).toUpperCase()}`;

/**
 * Data-subject rights (GDPR art. 15 / 17, spec §13). Export = everything held about one guest of this tenant.
 * Erase = anonymise PII in place, keep financial and audit rows (legal retention), idempotent.
 * Another tenant's guest id is 404 (RLS + explicit tenantId filter).
 */
@Controller('v1/admin/guests')
@UseGuards(AuthGuard, TenantGuard, RolesGuard)
export class PrivacyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async guest(tx: Tx, rid: string, id: string) {
    const g = await tx.guest.findFirst({ where: { id, tenantId: rid } });
    if (!g) throw Errors.notFound('Guest');
    return g;
  }

  @Get(':id/export')
  @Roles('OWNER', 'MANAGER')
  exportGuest(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const rid = t.tenantId;
    return this.prisma.tenantTx(rid, async (tx) => {
      const g = await this.guest(tx, rid, id);
      const reservations = await tx.reservation.findMany({
        where: { tenantId: rid, guestId: id },
        include: { service: { select: { name: true } }, payments: true },
        orderBy: { startAt: 'asc' },
      });
      const ids = reservations.map((r) => r.id);
      const notifications = ids.length ? await tx.notification.findMany({ where: { tenantId: rid, reservationId: { in: ids } }, orderBy: { createdAt: 'asc' } }) : [];
      const ww = waitlistWhere(rid, g);
      const waitlist = ww ? await tx.waitlistEntry.findMany({ where: ww, orderBy: { createdAt: 'asc' } }) : [];

      const out = {
        exportedAt: new Date().toISOString(),
        business: { id: t.tenant.id, name: t.tenant.name, slug: t.tenant.slug },
        guest: {
          id: g.id,
          name: g.name,
          email: g.email,
          phone: g.phone,
          notes: g.notes,
          tags: g.tags,
          visitCount: g.visitCount,
          noShowCount: g.noShowCount,
          marketingConsent: g.marketingConsent,
          smsConsent: g.smsConsent,
          createdAt: g.createdAt.toISOString(),
          updatedAt: g.updatedAt.toISOString(),
        },
        reservations: reservations.map((r) => ({
          id: r.id,
          reference: reference(r.id),
          status: r.status,
          model: r.model,
          service: r.service?.name ?? null,
          source: r.source,
          startAt: r.startAt.toISOString(),
          endAt: r.endAt.toISOString(),
          partySize: r.partySize,
          checkIn: r.checkIn,
          checkOut: r.checkOut,
          note: r.note,
          occasion: r.occasion,
          customFields: r.customFields,
          consentVersion: r.consentVersion,
          cancelReason: r.cancelReason,
          createdAt: r.createdAt.toISOString(),
        })),
        payments: reservations.flatMap((r) =>
          r.payments.map((p) => ({
            id: p.id,
            reservationId: r.id,
            amountMinor: p.amountMinor,
            currency: p.currency,
            status: p.status,
            refundedMinor: p.refundedMinor,
            createdAt: p.createdAt.toISOString(),
          })),
        ),
        notifications: notifications.map((n) => ({ reservationId: n.reservationId, type: n.type, channel: n.channel, status: n.status, createdAt: n.createdAt.toISOString() })),
        waitlist: waitlist.map((w) => ({
          id: w.id,
          date: w.date,
          partySize: w.partySize,
          name: w.name,
          email: w.email,
          phone: w.phone,
          note: w.note,
          status: w.status,
          createdAt: w.createdAt.toISOString(),
        })),
      };
      // The audit row records that an export happened, never the exported data.
      await this.audit.record(tx, rid, actorOf(u), 'guest.exported', 'Guest', id, undefined, {
        reservations: out.reservations.length,
        payments: out.payments.length,
        notifications: out.notifications.length,
        waitlist: out.waitlist.length,
      });
      res.setHeader('Content-Disposition', `attachment; filename="guest-${id}.json"`);
      res.setHeader('Cache-Control', 'no-store');
      return out;
    });
  }

  @Post(':id/erase')
  @HttpCode(200)
  @Roles('OWNER')
  erase(@CurrentTenant() t: TenantContext, @CurrentUser() u: AuthUser, @Param('id') id: string) {
    const rid = t.tenantId;
    return this.prisma.tenantTx(rid, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Guest" WHERE id = ${id} AND "tenantId" = ${rid} FOR UPDATE`;
      const g = await this.guest(tx, rid, id);
      const done = await tx.auditLog.findFirst({ where: { tenantId: rid, action: 'guest.erased', entityId: id }, orderBy: { at: 'asc' } });
      if (done && g.name === ERASED_NAME && !g.email && !g.phone) return { id, erased: true, alreadyErased: true, erasedAt: done.at.toISOString() };

      const ww = waitlistWhere(rid, g);
      const waitlist = ww ? await tx.waitlistEntry.updateMany({ where: ww, data: { name: ERASED_NAME, email: null, phone: null, note: null } }) : { count: 0 };
      const reservations = await tx.reservation.updateMany({
        where: { tenantId: rid, guestId: id },
        data: { customFields: Prisma.DbNull, note: null },
      });
      await tx.guest.update({
        where: { id },
        data: { name: ERASED_NAME, email: null, phone: null, notes: null, tags: [], marketingConsent: false, smsConsent: false },
      });
      const erasedAt = new Date();
      // No PII in the audit row: only what was done.
      await this.audit.record(tx, rid, actorOf(u), 'guest.erased', 'Guest', id, undefined, { reservations: reservations.count, waitlistEntries: waitlist.count });
      return { id, erased: true, alreadyErased: false, erasedAt: erasedAt.toISOString(), reservations: reservations.count, waitlistEntries: waitlist.count };
    });
  }
}
