import '../test/helpers/env';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import * as S from '@tanco/shared';
import { bootApp } from '../test/helpers/app';
import { ownerDb } from '../test/helpers/db';
import { DocRecorder, type OpMeta } from './recorder';
import { registeredRoutes } from './routes';
import { writeDocs } from './build';
import { scenario } from './scenario';

/**
 * Documentation capture: seed the demo data, drive every endpoint through real HTTP calls,
 * then write docs/openapi.json + docs/api-reference.md. Fails if any registered route is undocumented.
 * Run: pnpm --filter @tanco/api docs:generate
 */
let app: INestApplication;
let rec: DocRecorder;

beforeAll(async () => {
  execSync('npx tsx prisma/seed.ts', { stdio: 'pipe', env: process.env, cwd: resolve(__dirname, '..') });
  app = await bootApp();
  rec = new DocRecorder(app);
});

afterAll(async () => {
  await app?.close();
  await ownerDb.$disconnect();
});

describe('API documentation capture', () => {
  it('drives every endpoint and writes the reference', async () => {
    await scenario({ rec, app, S, DateTime, db: ownerDb });

    const documented = new Set(rec.recordings.map((r) => `${r.meta.method} ${r.meta.route}`));
    const missing = registeredRoutes(app).filter((r) => !documented.has(r));
    const version = (await import('../package.json')).version;
    writeDocs(resolve(__dirname, '../../../docs'), rec.recordings, version);
    // eslint-disable-next-line no-console
    console.log(`documented ${documented.size} operations, ${rec.recordings.length} examples; undocumented: ${missing.length ? missing.join(', ') : 'none'}`);
    expect(missing).toEqual([]);
  });
});

export type { OpMeta };
