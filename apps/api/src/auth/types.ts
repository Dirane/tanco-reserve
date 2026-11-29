import type { Request } from 'express';
import type { Restaurant, Role } from '@prisma/client';

/** The signed-in staff user (attached by AuthGuard). */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

/** The restaurant the request acts on (attached by TenantGuard). Never taken from the body. */
export interface TenantContext {
  restaurantId: string;
  role: Role;
  restaurant: Restaurant;
}

export interface AuthedRequest extends Request {
  id?: string;
  user?: AuthUser;
  tenant?: TenantContext;
}

export interface MembershipView {
  restaurantId: string;
  restaurantName: string;
  slug: string;
  role: Role;
}

/** /v1/auth/me membership (tenant switcher). restaurantName kept for existing clients. */
export interface MembershipDetail extends MembershipView {
  name: string;
  industry: string;
  status: string;
}
