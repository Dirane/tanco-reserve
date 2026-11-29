'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import type {
  HoldSummary,
  ServiceAvailability,
  SessionsResponse,
  StayCalendarResponse,
  StayResponse,
  WaitlistEntryPublic,
} from '@/lib/types-public';

/** TIME_SLOT and RESOURCE_WINDOW slots for one local date. */
export function useServiceAvailability(p: {
  tenant: string;
  serviceId: string;
  date: string;
  quantity: number;
  resourceId?: string | null;
  durationMinutes?: number | null;
  enabled: boolean;
}) {
  return useQuery({
    queryKey: ['service-availability', p.tenant, p.serviceId, p.date, p.quantity, p.resourceId ?? null, p.durationMinutes ?? null],
    queryFn: ({ signal }) =>
      apiFetch<ServiceAvailability>(`/v1/public/services/${encodeURIComponent(p.serviceId)}/availability`, {
        query: {
          tenant: p.tenant,
          date: p.date,
          quantity: p.quantity,
          resource_id: p.resourceId ?? undefined,
          duration_minutes: p.durationMinutes ?? undefined,
        },
        signal,
      }),
    enabled: p.enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function useSessions(p: { tenant: string; serviceId: string; from: string; to: string; quantity: number; enabled: boolean }) {
  return useQuery({
    queryKey: ['service-sessions', p.tenant, p.serviceId, p.from, p.to, p.quantity],
    queryFn: ({ signal }) =>
      apiFetch<SessionsResponse>(`/v1/public/services/${encodeURIComponent(p.serviceId)}/sessions`, {
        query: { tenant: p.tenant, from: p.from, to: p.to, quantity: p.quantity },
        signal,
      }),
    enabled: p.enabled,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
}

export function useStayCalendar(p: { tenant: string; serviceId: string; from: string; days: number; enabled: boolean }) {
  return useQuery({
    queryKey: ['stay-calendar', p.tenant, p.serviceId, p.from, p.days],
    queryFn: ({ signal }) =>
      apiFetch<StayCalendarResponse>(`/v1/public/services/${encodeURIComponent(p.serviceId)}/stay-calendar`, {
        query: { tenant: p.tenant, from: p.from, days: p.days },
        signal,
      }),
    enabled: p.enabled && p.days > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useStayQuote(p: { tenant: string; serviceId: string; checkIn: string | null; checkOut: string | null; quantity: number }) {
  return useQuery({
    queryKey: ['stay-quote', p.tenant, p.serviceId, p.checkIn, p.checkOut, p.quantity],
    queryFn: ({ signal }) =>
      apiFetch<StayResponse>(`/v1/public/services/${encodeURIComponent(p.serviceId)}/stay`, {
        query: { tenant: p.tenant, check_in: p.checkIn!, check_out: p.checkOut!, quantity: p.quantity },
        signal,
      }),
    enabled: !!p.checkIn && !!p.checkOut,
    staleTime: 15_000,
  });
}

export function useHoldSummary(token: string) {
  return useQuery({
    queryKey: ['hold-summary', token],
    queryFn: ({ signal }) => apiFetch<HoldSummary>(`/v1/public/booking-holds/${encodeURIComponent(token)}`, { signal }),
    enabled: !!token,
    refetchOnWindowFocus: false,
  });
}

export function useWaitlistEntry(token: string) {
  return useQuery({
    queryKey: ['waitlist-entry', token],
    queryFn: ({ signal }) => apiFetch<WaitlistEntryPublic>(`/v1/public/waitlist/${encodeURIComponent(token)}`, { signal }),
    enabled: !!token,
    refetchInterval: (q) => (q.state.data?.status === 'WAITING' ? 30_000 : false),
  });
}
