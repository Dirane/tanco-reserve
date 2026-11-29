/** Pure helpers for the booking-page framing policy (used by src/proxy.ts; unit-tested). */

/** First path segments that are never a tenant slug. */
const RESERVED = new Set(['dashboard', 'login', 'dev', 'sim', 'widget', 'api', '_next', 'favicon.ico', 'robots.txt', 'sitemap.xml']);
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;

export type FrameTarget = { kind: 'slug'; slug: string } | { kind: 'manage'; token: string } | null;

/** Which tenant a booking route belongs to: `/{slug}/…` or `/manage/{token}`. */
export function slugFromPath(pathname: string): FrameTarget {
  const segs = pathname.split('/').filter(Boolean);
  const first = segs[0];
  if (!first) return null;
  if (first === 'manage') {
    const token = segs[1];
    return token && /^[A-Za-z0-9_-]{8,200}$/.test(token) ? { kind: 'manage', token } : null;
  }
  if (RESERVED.has(first) || !SLUG_RE.test(first)) return null;
  return { kind: 'slug', slug: first };
}

/**
 * A CSP source expression for an allowlisted origin, or null when it is not a plain origin
 * (scheme://host[:port], optionally `*.` subdomain wildcard). Rejecting anything else prevents
 * header injection (`;`, spaces, quotes) from tenant-controlled data.
 */
export function cspOrigin(raw: string): string | null {
  const v = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/(\*\.)?[a-z0-9.-]+(:\d{1,5})?$/i.test(v)) return null;
  if (v.includes('..')) return null;
  return v.toLowerCase();
}

/** `'self' a b c` with invalid and duplicate origins removed. */
export function frameAncestors(origins: readonly string[]): string {
  const out = new Set<string>();
  for (const o of origins) {
    const v = cspOrigin(o);
    if (v) out.add(v);
  }
  return ["'self'", ...out].join(' ');
}
