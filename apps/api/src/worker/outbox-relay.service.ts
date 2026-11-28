import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import { JOB_QUEUE, QUEUES, jobId, type JobQueue, type OutboxEventJob } from './jobs';

/**
 * Transactional outbox relay. Claims up to `batch` unprocessed events with FOR UPDATE SKIP LOCKED
 * (so several relays never take the same row), enqueues one handle-event job per event with a
 * deterministic job id, then marks them processed in the same transaction. If the transaction
 * rolls back after enqueueing, the event is relayed again: delivery is at-least-once and every
 * downstream handler is idempotent.
 */
@Injectable()
export class OutboxRelayService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  async relayOnce(batch = 50): Promise<number> {
    return this.prisma.system.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<OutboxEventJob[]>`
          SELECT id, "restaurantId", type, payload FROM "OutboxEvent"
           WHERE "processedAt" IS NULL
           ORDER BY "createdAt"
           LIMIT ${batch}
           FOR UPDATE SKIP LOCKED`;
        if (!rows.length) return 0;
        for (const ev of rows) {
          await this.queue.send(QUEUES.HANDLE_EVENT, { id: ev.id, restaurantId: ev.restaurantId, type: ev.type, payload: ev.payload }, { id: jobId('event', ev.id) });
        }
        await tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { processedAt: new Date() } });
        return rows.length;
      },
      { timeout: 30_000, maxWait: 10_000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  /** Drain everything currently waiting (used by the interval loop). */
  async drain(batch = 50): Promise<number> {
    let total = 0;
    for (;;) {
      const n = await this.relayOnce(batch);
      total += n;
      if (n < batch) return total;
    }
  }
}
