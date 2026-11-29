import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** Documentation capture run (not part of `pnpm test`). */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['docs-gen/**/*.docs.ts'],
    globalSetup: ['test/global-setup.ts'],
    testTimeout: 300_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
