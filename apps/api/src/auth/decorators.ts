import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@prisma/client';
import type { Actor } from '../core/audit.service';
import type { AuthedRequest, AuthUser, TenantContext } from './types';

export const ROLES_KEY = 'tanco:roles';

/** Restrict a handler (or controller) to these roles. No decorator = every member role. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** req.tenant (set by TenantGuard). */
export const CurrentTenant = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): TenantContext => ctx.switchToHttp().getRequest<AuthedRequest>().tenant!,
);

/** req.user (set by AuthGuard). */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<AuthedRequest>().user!,
);

/** Audit actor for the signed-in staff user. */
export const actorOf = (user: AuthUser): Actor => ({ type: 'USER', id: user.id });
