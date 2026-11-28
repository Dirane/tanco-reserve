'use client';
import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { apiFetch, type RequestOptions } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { AdminBooking, BookingsResponse, Restaurant } from '@/lib/types';

type Query = RequestOptions['query'];

/** Admin GET scoped to the active restaurant: key = ['admin', restaurantId, ...key]. */
export function useAdminQuery<T>(
  key: readonly unknown[],
  path: string,
  query?: Query,
  options?: Omit<UseQueryOptions<T, Error, T, readonly unknown[]>, 'queryKey' | 'queryFn'>,
) {
  const { session } = useAuth();
  const rid = session?.restaurantId ?? null;
  return useQuery<T, Error, T, readonly unknown[]>({
    queryKey: ['admin', rid, ...key, query ?? null],
    queryFn: ({ signal }) => apiFetch<T>(path, { query, signal }),
    ...options,
    enabled: !!session && (options?.enabled ?? true),
  });
}

/** Admin write; invalidates every admin query of the active restaurant (or only `invalidate` keys). */
export function useAdminMutation<TVars, TRes = unknown>(
  fn: (vars: TVars) => { path: string } & RequestOptions,
  opts: { invalidate?: readonly unknown[][]; onSuccess?: (res: TRes, vars: TVars) => void } = {},
) {
  const qc = useQueryClient();
  const { session } = useAuth();
  const rid = session?.restaurantId ?? null;
  return useMutation<TRes, Error, TVars>({
    mutationFn: (vars) => {
      const { path, ...rest } = fn(vars);
      return apiFetch<TRes>(path, rest);
    },
    onSuccess: async (res, vars) => {
      if (opts.invalidate) await Promise.all(opts.invalidate.map((k) => qc.invalidateQueries({ queryKey: ['admin', rid, ...k] })));
      else await qc.invalidateQueries({ queryKey: ['admin', rid] });
      opts.onSuccess?.(res, vars);
    },
  });
}

export function useRestaurant() {
  return useAdminQuery<Restaurant>(['restaurant'], '/v1/admin/restaurant', undefined, { staleTime: 30_000 });
}

export function useBookings(date: string, opts: { live?: boolean } = {}) {
  return useAdminQuery<BookingsResponse>(['bookings', date], '/v1/admin/bookings', { date }, {
    refetchInterval: opts.live ? 15_000 : false,
    refetchOnWindowFocus: true,
  });
}

export function useStatusChange() {
  return useAdminMutation<{ booking: AdminBooking; status: string; reason?: string }, AdminBooking>(({ booking, status, reason }) => ({
    path: `/v1/admin/bookings/${booking.id}/status`,
    method: 'POST',
    body: reason ? { status, reason } : { status },
  }));
}

/** Some list endpoints return a bare array, others `{ items }`: accept both. */
export type ListResponse<T> = T[] | { items: T[] };
export function asItems<T>(d: ListResponse<T> | undefined | null): T[] {
  if (!d) return [];
  return Array.isArray(d) ? d : (d.items ?? []);
}
