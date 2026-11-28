import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@tanco/shared'],
  poweredByHeader: false,
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
};

export default nextConfig;
