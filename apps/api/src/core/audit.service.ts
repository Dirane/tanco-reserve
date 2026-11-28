import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../db/prisma.service';

export interface Actor {
  type: 'USER' | 'GUEST' | 'SYSTEM';
  id?: string | null;
}

export const SYSTEM_ACTOR: Actor = { type: 'SYSTEM' };
export const GUEST_ACTOR: Actor = { type: 'GUEST' };

/** Append-only audit trail: who changed what, before and after. */
@Injectable()
export class AuditService {
  async record(
    tx: Tx,
    restaurantId: string,
    actor: Actor,
    action: string,
    entity: string,
    entityId: string | null,
    before?: unknown,
    after?: unknown,
  ) {
    await tx.auditLog.create({
      data: {
        restaurantId,
        actorType: actor.type,
        actorId: actor.id ?? null,
        action,
        entity,
        entityId,
        before: before === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue),
        after: after === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue),
      },
    });
  }
}
