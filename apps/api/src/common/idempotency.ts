import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import { AppError, Errors } from './errors';
import { sha256 } from './crypto';

/** Stored responses are replayed for this long (contract: 24 h). */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** statusCode 0 marks a key whose first request is still running. */
const IN_PROGRESS = 0;

export interface IdempotentResult<T = unknown> {
  status: number;
  body: T;
  replayed?: boolean;
}

/** Canonical JSON (sorted keys) so `{a,b}` and `{b,a}` hash the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export const requestHash = (body: unknown) => sha256(canonicalJson(body));

/** Read the Idempotency-Key header (validated); undefined when absent. */
export function idempotencyKeyFrom(headers: Record<string, string | string[] | undefined>): string | undefined {
  const raw = headers['idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (key === undefined || key === '') return undefined;
  if (key.length > 255 || !/^[\x21-\x7e]+$/.test(key))
    throw Errors.validation([{ path: 'Idempotency-Key', message: 'Must be 1-255 printable ASCII characters' }]);
  return key;
}

/**
 * Idempotency-Key support backed by the IdempotencyKey table (tenant scoped, RLS).
 *
 *  - The key is reserved first (row with statusCode 0) in its own transaction, so two concurrent
 *    requests with the same key cannot both run the handler.
 *  - Success responses are stored and replayed byte-for-byte (same status + body).
 *  - Same key with a different body -> 422 IDEMPOTENCY_CONFLICT.
 *  - A failed request (error thrown) releases the key so the client can retry.
 *
 * Usage (controller):
 *   const r = await idem.run({ restaurantId, scope: 'POST /v1/public/bookings', key, body }, () => work());
 *   res.status(r.status); return r.body;
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(
    opts: { restaurantId: string; scope: string; key: string | undefined; body: unknown },
    fn: () => Promise<IdempotentResult<T>>,
  ): Promise<IdempotentResult<T>> {
    if (!opts.key) return fn();
    const { restaurantId, scope, key } = opts;
    const hash = requestHash(opts.body);

    const existing = await this.reserve(restaurantId, scope, key, hash);
    if (existing) return existing as IdempotentResult<T>;

    let result: IdempotentResult<T>;
    try {
      result = await fn();
    } catch (e) {
      await this.prisma
        .tenantTx(restaurantId, (tx) => tx.idempotencyKey.deleteMany({ where: { restaurantId, scope, key, statusCode: IN_PROGRESS } }))
        .catch(() => undefined);
      throw e;
    }
    await this.prisma.tenantTx(restaurantId, (tx) =>
      tx.idempotencyKey.updateMany({
        where: { restaurantId, scope, key },
        data: { statusCode: result.status, responseBody: JSON.parse(JSON.stringify(result.body ?? null)) as Prisma.InputJsonValue },
      }),
    );
    return result;
  }

  /** Reserve the key. Returns a stored response to replay, or null when the caller should run the handler. */
  private async reserve(restaurantId: string, scope: string, key: string, hash: string): Promise<IdempotentResult | null> {
    const deadline = Date.now() + 10_000;
    for (;;) {
      try {
        await this.prisma.tenantTx(restaurantId, async (tx) => {
          // Expired keys are forgotten (kept 24 h).
          await tx.idempotencyKey.deleteMany({
            where: { restaurantId, scope, key, createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_TTL_MS) } },
          });
          await tx.idempotencyKey.create({
            data: { restaurantId, scope, key, requestHash: hash, statusCode: IN_PROGRESS, responseBody: {} },
          });
        });
        return null;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
      const row = await this.prisma.tenantTx(restaurantId, (tx) =>
        tx.idempotencyKey.findUnique({ where: { restaurantId_scope_key: { restaurantId, scope, key } } }),
      );
      if (!row) continue; // released by a failed first attempt: try to reserve again
      if (row.requestHash !== hash) throw Errors.idempotencyConflict();
      if (row.statusCode !== IN_PROGRESS) return { status: row.statusCode, body: row.responseBody, replayed: true };
      if (Date.now() > deadline)
        throw new AppError('IDEMPOTENCY_CONFLICT', 409, 'A request with this Idempotency-Key is still in progress');
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
