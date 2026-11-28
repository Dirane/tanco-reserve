import './env';
import { PrismaClient } from '@prisma/client';

/** Owner connection, used only by tests to reset state. */
export const ownerDb = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

export async function resetDb() {
  const tables = await ownerDb.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  if (list) await ownerDb.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}
