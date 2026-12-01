'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { MeResponse, Resource, Service, UniversalTenant } from '@/lib/types-admin';
import { asItems, useAdminQuery, useTenantQuery, type ListResponse } from '../hooks';
import { isRestaurantIndustry } from '../nav';

export function useTenant() {
  const q = useTenantQuery();
  return { ...q, data: q.data as unknown as UniversalTenant | undefined };
}

export function useServices(opts: { enabled?: boolean } = {}) {
  const q = useAdminQuery<ListResponse<Service>>(['services'], '/v1/admin/services', { includeInactive: 'true' }, { staleTime: 30_000, enabled: opts.enabled });
  return { ...q, items: asItems(q.data) };
}

export function useResources(opts: { enabled?: boolean } = {}) {
  const q = useAdminQuery<ListResponse<Resource>>(['resources'], '/v1/admin/resources', { includeInactive: 'true' }, { staleTime: 30_000, enabled: opts.enabled });
  return { ...q, items: asItems(q.data) };
}

/**
 * Industry of the active tenant. `ready` is false until the tenant has loaded; tenants without an
 * `industry` (pre-Phase 2 API) count as restaurants so Phase 1 screens never break.
 */
export function useIndustry() {
  const tenant = useTenant();
  const industry = tenant.data?.industry ?? null;
  const isRestaurant = isRestaurantIndustry(industry);
  const services = useServices({ enabled: !!tenant.data && !isRestaurant });
  const models = [...new Set(services.items.map((s) => s.model))];
  return { ready: !!tenant.data, industry, isRestaurant, models, tenant: tenant.data, servicesLoading: services.isPending && !isRestaurant };
}

/** `/v1/auth/me` (memberships + mustChangePassword). Keyed by user so a tenant switch keeps it. */
export function useMe() {
  const { session } = useAuth();
  return useQuery<MeResponse>({
    queryKey: ['me', session?.user.id ?? null],
    queryFn: ({ signal }) => apiFetch<MeResponse>('/v1/auth/me', { signal }),
    enabled: !!session,
    staleTime: 60_000,
  });
}

export function mustChangePassword(me: MeResponse | undefined): boolean {
  return !!(me?.mustChangePassword ?? me?.user?.mustChangePassword);
}
