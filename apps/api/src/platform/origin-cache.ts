import type { PrismaClient } from '@prisma/client';

const TTL_MS = 60_000;

/**
 * Union of every tenant's allowedOrigins, used by the CORS layer for /v1/public/* (bootstrap.ts).
 * Loaded with the BYPASSRLS client and cached for at most 60 s; refreshes never block a request
 * once a first value exists. The per-tenant check (403 ORIGIN_NOT_ALLOWED) happens in the endpoint.
 */
export class EmbedOriginCache {
  private origins = new Set<string>();
  private loadedAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(private readonly db: () => PrismaClient) {}

  private load() {
    this.inflight ??= (async () => {
      try {
        const rows = await this.db().$queryRaw<{ origin: string }[]>`
          SELECT DISTINCT unnest("allowedOrigins") AS origin FROM "Restaurant" WHERE status <> 'SUSPENDED'`;
        this.origins = new Set(rows.map((r) => r.origin));
        this.loadedAt = Date.now();
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  async has(origin: string): Promise<boolean> {
    if (!this.loadedAt) await this.load();
    else if (Date.now() - this.loadedAt > TTL_MS) void this.load().catch(() => undefined);
    return this.origins.has(origin);
  }

  /** Called after a tenant changes its widget origins (same process); other instances catch up within 60 s. */
  invalidate() {
    this.loadedAt = 0;
  }
}

let instance: EmbedOriginCache | null = null;
export const setEmbedOriginCache = (c: EmbedOriginCache) => (instance = c);
export const invalidateEmbedOrigins = () => instance?.invalidate();
