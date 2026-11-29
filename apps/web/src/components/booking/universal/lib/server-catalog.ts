import { API_URL } from '@/lib/api';
import type { UniversalCatalog } from '@/lib/types-public';

/** Catalog for metadata (server components). Cached briefly; null on any error. */
export async function fetchCatalogForMetadata(slug: string): Promise<UniversalCatalog | null> {
  try {
    const res = await fetch(`${API_URL}/v1/public/tenants/${encodeURIComponent(slug)}/catalog`, {
      headers: { Accept: 'application/json' },
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(2000),
    });
    return res.ok ? ((await res.json()) as UniversalCatalog) : null;
  } catch {
    return null;
  }
}

export function titleFromSlug(slug: string): string {
  return slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
