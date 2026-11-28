import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { env } from '../config/env';

export type Tx = Prisma.TransactionClient;

/**
 * Two database clients:
 *  - app:    connects as tanco_app; row-level security is enforced. Use tenantTx().
 *  - system: connects as tanco_worker (BYPASSRLS); only for login, token/slug lookups and jobs.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly app: PrismaClient;
  readonly system: PrismaClient;

  constructor() {
    this.app = new PrismaClient({ datasourceUrl: env().APP_DATABASE_URL });
    this.system = new PrismaClient({ datasourceUrl: env().SYSTEM_DATABASE_URL });
  }

  /**
   * Run fn in one transaction scoped to a restaurant. Every query inside sees only that
   * restaurant's rows, because RLS policies compare against app.restaurant_id.
   */
  async tenantTx<T>(
    restaurantId: string,
    fn: (tx: Tx) => Promise<T>,
    opts: { isolationLevel?: Prisma.TransactionIsolationLevel; timeout?: number } = {},
  ): Promise<T> {
    return this.app.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${restaurantId}, true)`;
        return fn(tx);
      },
      { timeout: opts.timeout ?? 15_000, maxWait: 10_000, isolationLevel: opts.isolationLevel },
    );
  }

  async onModuleDestroy() {
    await Promise.all([this.app.$disconnect(), this.system.$disconnect()]);
  }
}
