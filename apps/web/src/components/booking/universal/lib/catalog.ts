import type { PublicService } from '@/lib/types-public';

/** Groups services by category, keeping the API order (sortOrder) inside and between groups. */
export function groupServices(services: PublicService[], fallback: string): { category: string; services: PublicService[] }[] {
  const out = new Map<string, PublicService[]>();
  for (const s of services) {
    const k = s.category?.trim() || fallback;
    out.set(k, [...(out.get(k) ?? []), s]);
  }
  return [...out.entries()].map(([category, list]) => ({ category, services: list }));
}
