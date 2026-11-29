import { NextResponse, type NextRequest } from 'next/server';
import { frameAncestors, slugFromPath } from './components/booking/universal/lib/frame-policy';

/**
 * Booking-page framing policy (Next 16 request proxy).
 *
 * Embedded booking pages (`?embed=1`, used by the widget iframe) may only be framed by the business's
 * allowlisted origins: `Content-Security-Policy: frame-ancestors 'self' <catalog.embed_origins…>`.
 * The catalog is fetched server-side with a short in-memory cache; on any error the policy falls back
 * to `'self'`. Non-embedded pages keep the global `frame-ancestors 'none'` from next.config.ts.
 */

const API = (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const TTL_MS = 60_000;
const MAX_ENTRIES = 1000;
const FETCH_TIMEOUT_MS = 1500;

type Entry<T> = { value: T; at: number };
const originCache = new Map<string, Entry<string[]>>();
const tokenSlugCache = new Map<string, Entry<string | null>>();

function cached<T>(map: Map<string, Entry<T>>, key: string): T | undefined {
  const e = map.get(key);
  if (!e) return undefined;
  if (Date.now() - e.at > TTL_MS) {
    map.delete(key);
    return undefined;
  }
  return e.value;
}

function store<T>(map: Map<string, Entry<T>>, key: string, value: T) {
  if (map.size >= MAX_ENTRIES) map.delete(map.keys().next().value as string);
  map.set(key, { value, at: Date.now() });
}

async function getJson(path: string): Promise<unknown> {
  const res = await fetch(`${API}${path}`, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function embedOrigins(slug: string): Promise<string[]> {
  const hit = cached(originCache, slug);
  if (hit) return hit;
  try {
    const body = (await getJson(`/v1/public/tenants/${encodeURIComponent(slug)}/catalog`)) as { embed_origins?: unknown };
    const origins = Array.isArray(body.embed_origins) ? body.embed_origins.filter((o): o is string => typeof o === 'string') : [];
    store(originCache, slug, origins);
    return origins;
  } catch {
    // Not cached: a transient API error should not pin the strict fallback for a minute.
    return [];
  }
}

async function slugForManageToken(token: string): Promise<string | null> {
  const hit = cached(tokenSlugCache, token);
  if (hit !== undefined) return hit;
  try {
    const body = (await getJson(`/v1/public/bookings/${encodeURIComponent(token)}`)) as { restaurant?: { slug?: unknown } };
    const slug = typeof body.restaurant?.slug === 'string' ? body.restaurant.slug : null;
    store(tokenSlugCache, token, slug);
    return slug;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  if (searchParams.get('embed') !== '1') return NextResponse.next();
  const target = slugFromPath(pathname);
  if (!target) return NextResponse.next();
  const slug = target.kind === 'slug' ? target.slug : await slugForManageToken(target.token);
  const origins = slug ? await embedOrigins(slug) : [];
  const res = NextResponse.next();
  res.headers.set('Content-Security-Policy', `frame-ancestors ${frameAncestors(origins)}`);
  return res;
}

export const config = {
  matcher: [
    // Booking pages only: skip Next internals, files with an extension, staff and dev surfaces.
    '/((?!_next/|api/|dashboard|login|dev/|sim/|widget/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)',
  ],
};
