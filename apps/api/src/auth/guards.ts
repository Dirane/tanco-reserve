import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import { Errors } from '../common/errors';
import { AuthService } from './auth.service';
import { ROLES_KEY } from './decorators';
import type { AuthedRequest } from './types';

/** Routes a user with a temporary password may still call (to see who they are and set a new one). */
const PASSWORD_CHANGE_EXEMPT = /^\/v1\/auth\//;

/**
 * Bearer token -> req.user. 401 when missing, invalid, expired or not linked to a user.
 * 403 PASSWORD_CHANGE_REQUIRED for every non-/v1/auth route while the user still has a temporary password.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.header('authorization') ?? '';
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    if (!m) throw Errors.unauthenticated();
    let identity;
    try {
      identity = await this.auth.verifyToken(m[1]!);
    } catch {
      throw Errors.unauthenticated('Invalid or expired token');
    }
    const user = await this.auth.resolveUser(identity);
    if (!user) throw Errors.unauthenticated('No Tanco Reserve account is linked to this sign-in');
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
    if (user.mustChangePassword && !PASSWORD_CHANGE_EXEMPT.test(path)) throw Errors.passwordChangeRequired();
    req.user = { id: user.id, email: user.email, name: user.name };
    return true;
  }
}

/**
 * Resolves the restaurant for this request from the caller's memberships:
 * X-Restaurant-Id if sent (must be one of theirs), else the first membership. 403 otherwise.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) throw Errors.unauthenticated();
    const wanted = req.header('x-restaurant-id')?.trim();
    const membership = await this.prisma.system.membership.findFirst({
      where: { userId: req.user.id, ...(wanted ? { restaurantId: wanted } : {}) },
      include: { restaurant: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!membership) throw Errors.forbidden('You are not a member of this restaurant');
    req.tenant = { restaurantId: membership.restaurantId, role: membership.role, restaurant: membership.restaurant };
    return true;
  }
}

/** Enforces @Roles(...). Runs after TenantGuard. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!roles || roles.length === 0) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.tenant || !roles.includes(req.tenant.role)) throw Errors.forbidden();
    return true;
  }
}
