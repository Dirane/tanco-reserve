import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const baseSecurityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(self)' },
];

/**
 * Framing policy
 * - Default: nothing may frame the app (CSP frame-ancestors 'none' + X-Frame-Options DENY).
 * - Diner booking routes opened with `?embed=1` (the widget iframe) may be framed by any origin.
 *   MVP trade-off: the ideal is a per-restaurant allowlist (Restaurant.allowedOrigins) applied by a
 *   proxy that resolves the tenant; the widget loader additionally checks message origins.
 * - Staff routes (/dashboard, /login) and the dev inbox are never frameable, even with ?embed=1.
 */
const nextConfig: NextConfig = {
  transpilePackages: ['@tanco/shared'],
  poweredByHeader: false,
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
  async headers() {
    const denyFraming = [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
      { key: 'X-Frame-Options', value: 'DENY' },
    ];
    return [
      { source: '/:path*', headers: baseSecurityHeaders },
      {
        source: '/:path*',
        missing: [{ type: 'query', key: 'embed', value: '1' }],
        headers: denyFraming,
      },
      {
        source: '/:path*',
        has: [{ type: 'query', key: 'embed', value: '1' }],
        headers: [{ key: 'Content-Security-Policy', value: 'frame-ancestors *' }],
      },
      // Staff and dev surfaces: always deny framing (overrides the embed rule above).
      { source: '/dashboard/:path*', headers: denyFraming },
      { source: '/dashboard', headers: denyFraming },
      { source: '/login', headers: denyFraming },
      { source: '/dev/:path*', headers: denyFraming },
    ];
  },
};

export default withNextIntl(nextConfig);
