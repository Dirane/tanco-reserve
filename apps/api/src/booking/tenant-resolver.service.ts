import { Injectable } from '@nestjs/common';
import type { Tenant } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { safeEqual } from '../common/crypto';
import { assertOriginAllowed } from '../common/origin-policy';

/** Who is calling a public endpoint: the optional widget public key and the browser Origin. */
export interface PublicCaller {
  publicKey?: string;
  origin?: string;
}

export function callerOf(req: Request): PublicCaller {
  return { publicKey: req.header('x-tanco-public-key') ?? undefined, origin: req.header('origin') ?? undefined };
}

/**
 * Resolves the tenant of a public request (system client: slug / token lookups only) and enforces
 * the public-key and embed-origin policies on every resolution. A wrong public key is 404 (never
 * reveals the tenant); a foreign Origin is 403 ORIGIN_NOT_ALLOWED.
 */
@Injectable()
export class TenantResolver {
  constructor(private readonly prisma: PrismaService) {}

  check(r: Tenant, caller: PublicCaller): Tenant {
    if (caller.publicKey !== undefined && !safeEqual(caller.publicKey, r.publicKey)) throw Errors.notFound('Tenant');
    if (r.status === 'SUSPENDED') throw Errors.tenantDisabled();
    assertOriginAllowed(r, caller.origin);
    return r;
  }

  private async byId(id: string, caller: PublicCaller) {
    return this.check(await this.prisma.system.tenant.findUniqueOrThrow({ where: { id } }), caller);
  }

  async bySlug(slug: string, caller: PublicCaller) {
    const r = await this.prisma.system.tenant.findUnique({ where: { slug } });
    if (!r) throw Errors.notFound('Tenant');
    return this.check(r, caller);
  }

  async liveBySlug(slug: string, caller: PublicCaller) {
    const r = await this.bySlug(slug, caller);
    if (r.status !== 'LIVE') throw Errors.notLive();
    return r;
  }

  async byHoldToken(holdToken: string, caller: PublicCaller) {
    const res = await this.prisma.system.reservation.findUnique({ where: { holdToken }, select: { tenantId: true } });
    if (!res) throw Errors.notFound('Hold');
    return this.byId(res.tenantId, caller);
  }

  async byManageToken(manageToken: string, caller: PublicCaller) {
    const res = await this.prisma.system.reservation.findUnique({ where: { manageToken }, select: { tenantId: true, model: true } });
    if (!res) throw Errors.notFound('Booking');
    return { tenant: await this.byId(res.tenantId, caller), isService: res.model !== 'TABLE_PARTY' };
  }

  async byWaitlistToken(token: string, caller: PublicCaller) {
    const e = await this.prisma.system.waitlistEntry.findUnique({ where: { token }, select: { tenantId: true } });
    if (!e) throw Errors.notFound('Waitlist entry');
    return this.byId(e.tenantId, caller);
  }
}
