import { Injectable, Inject } from '@nestjs/common';
import { PrismaService } from '../db/prisma.service';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/** Housekeeping jobs. */
@Injectable()
export class MaintenanceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Idempotency keys are replayable for 24 h (contract); delete older ones. */
  async cleanupIdempotencyKeys(now = new Date()): Promise<number> {
    const r = await this.prisma.system.idempotencyKey.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - IDEMPOTENCY_TTL_MS) } },
    });
    return r.count;
  }
}
