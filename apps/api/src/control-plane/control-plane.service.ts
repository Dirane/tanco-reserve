import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { normalizePlatformPermissions, type PlatformPermission } from '@tanco/shared';
import type { Prisma, TenantStatus } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { invalidateEmbedOrigins } from '../platform/origin-cache';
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
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const suspendSchema = z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500) });

const DAY = 86_400_000;

@Injectable()
export class ControlPlaneService {
  constructor(private readonly prisma: PrismaService) {}

  async overview() {
    const db = this.prisma.system;
    const since = new Date(Date.now() - 7 * DAY);
    const [byStatus, byIndustry, bookings7d, users] = await Promise.all([
      db.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
      db.tenant.groupBy({ by: ['industry'], _count: { _all: true } }),
      db.reservation.count({ where: { createdAt: { gte: since }, status: { notIn: ['HELD', 'EXPIRED'] } } }),
      db.user.count(),
    ]);
    return {
      tenants: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
      industries: Object.fromEntries(byIndustry.map((r) => [r.industry ?? 'restaurant', r._count._all])),
      bookingsLast7Days: bookings7d,
      users,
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
    const where: Prisma.TenantWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q.toLowerCase() } }, { email: { contains: q.q, mode: 'insensitive' } }] } : {}),
      // Newest first: createdAt desc, id desc.
      ...(after ? { AND: [{ OR: [{ createdAt: { lt: after.c } }, { createdAt: after.c, id: { lt: after.i } }] }] } : {}),
    };
    const rows = await db.tenant.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      include: { _count: { select: { memberships: true, services: true } } },
    });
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
      })),
      nextCursor: rows.length > q.limit && last ? Buffer.from(JSON.stringify({ c: last.createdAt.toISOString(), i: last.id })).toString('base64url') : null,
    };
  }

  async detail(id: string) {
    const db = this.prisma.system;
    const r = await db.tenant.findUnique({
      where: { id },
      include: { memberships: { include: { user: { select: { name: true, email: true, mfaEnabled: true } } }, orderBy: { createdAt: 'asc' } } },
    });
    if (!r) throw Errors.notFound('Business');
    const audit = await db.auditLog.findMany({ where: { tenantId: id, actorType: 'PLATFORM' }, orderBy: { at: 'desc' }, take: 20 });
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      industry: r.industry ?? 'restaurant',
      status: r.status,
      email: r.email,
      phone: r.phone,
      timeZone: r.timeZone,
      createdAt: r.createdAt.toISOString(),
      suspendedAt: r.suspendedAt?.toISOString() ?? null,
      suspendedReason: r.suspendedReason,
      team: r.memberships.map((m) => ({ name: m.user.name, email: m.user.email, role: m.role, mfaEnabled: m.user.mfaEnabled })),
      platformActions: audit.map((a) => ({ action: a.action, at: a.at.toISOString(), actorId: a.actorId, after: a.after })),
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
