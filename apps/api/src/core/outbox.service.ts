import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { EventType } from '@tanco/shared';
import type { Tx } from '../db/prisma.service';

/**
 * Transactional outbox. Called inside the same transaction as the business change,
 * so the event exists if and only if the change was saved. The worker relays it.
 */
@Injectable()
export class OutboxService {
  async emit(tx: Tx, restaurantId: string, type: EventType, payload: Record<string, unknown>) {
    await tx.outboxEvent.create({
      data: { restaurantId, type, payload: payload as Prisma.InputJsonValue },
    });
  }
}
