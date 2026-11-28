'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type { Availability, Catalog, PublicBooking } from '@/lib/types';

export function useCatalog(slug: string | null) {
  return useQuery({
    queryKey: ['catalog', slug],
    queryFn: ({ signal }) => apiFetch<Catalog>(`/v1/public/tenants/${encodeURIComponent(slug!)}/catalog`, { signal }),
    enabled: !!slug,
    staleTime: 5 * 60_000,
  });
}

export function useAvailability(params: { tenant: string; date: string; partySize: number; areaId?: string | null; enabled: boolean }) {
  return useQuery({
    queryKey: ['availability', params.tenant, params.date, params.partySize, params.areaId ?? null],
    queryFn: ({ signal }) =>
      apiFetch<Availability>('/v1/public/availability', {
        query: { tenant: params.tenant, date: params.date, party_size: params.partySize, area_id: params.areaId ?? undefined },
        signal,
      }),
    enabled: params.enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function usePublicBooking(token: string, opts: { pollWhilePending?: boolean } = {}) {
  return useQuery({
    queryKey: ['public-booking', token],
    queryFn: ({ signal }) => apiFetch<PublicBooking>(`/v1/public/bookings/${encodeURIComponent(token)}`, { signal }),
    // After paying, the webhook may land a moment later: poll a few times while PENDING_PAYMENT.
    refetchInterval: (q) =>
      opts.pollWhilePending && q.state.data?.status === 'PENDING_PAYMENT' && q.state.dataUpdateCount < 8 ? 2000 : false,
  });
}
