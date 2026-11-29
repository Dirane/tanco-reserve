import path from 'node:path';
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
 * - Booking routes opened with `?embed=1` (the widget iframe) may be framed only by the business's
 *   allowlisted origins: src/proxy.ts sets `frame-ancestors 'self' <embed_origins>` per tenant.
 * - Staff routes (/dashboard, /login) and the dev inbox are never frameable, even with ?embed=1.
 */
const nextConfig: NextConfig = {
  transpilePackages: ['@tanco/shared'],
  // Container builds (apps/web/Dockerfile) set NEXT_OUTPUT=standalone for a minimal runtime image.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: path.join(process.cwd(), '../..') } : {}),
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
      // Staff and dev surfaces: always deny framing (overrides the embed rule above).
      { source: '/dashboard/:path*', headers: denyFraming },
      { source: '/dashboard', headers: denyFraming },
      { source: '/login', headers: denyFraming },
      { source: '/signup', headers: denyFraming },
      { source: '/dev/:path*', headers: denyFraming },
    ];
  },
};

export default withNextIntl(nextConfig);
