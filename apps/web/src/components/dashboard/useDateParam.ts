'use client';
import { useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { todayIn } from '@/lib/format';

/** Selected service date kept in `?date=` so Today and Timeline links are shareable. */
export function useDateParam(zone: string): [string, (d: string) => void, string] {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const today = todayIn(zone);
  const raw = sp.get('date');
  const date = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : today;
  const set = useCallback(
    (d: string) => {
      const params = new URLSearchParams(sp.toString());
      if (d === today) params.delete('date');
      else params.set('date', d);
      const q = params.toString();
      router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    },
    [sp, router, pathname, today],
  );
  return [date, set, today];
}
