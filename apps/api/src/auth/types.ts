import type { Request } from 'express';
import type { Tenant, Role } from '@prisma/client';

/** The signed-in staff user (attached by AuthGuard). */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

/** The tenant the request acts on (attached by TenantGuard). Never taken from the body. */
export interface TenantContext {
  tenantId: string;
  role: Role;
  tenant: Tenant;
}

export interface AuthedRequest extends Request {
  id?: string;
  user?: AuthUser;
  tenant?: TenantContext;
}

export interface MembershipView {
  tenantId: string;
  tenantName: string;
  slug: string;
  role: Role;
}

/** /v1/auth/me membership (tenant switcher). tenantName kept for existing clients. */
export interface MembershipDetail extends MembershipView {
  name: string;
  industry: string;
  status: string;
}
