import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type WebhookDelivery } from '@prisma/client';
import { PrismaService } from '../db/prisma.service';
import { decrypt } from '../common/crypto';
import { EVENT_ID_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, guardedPost, signatureHeaderValue } from '../platform/webhook-security';
import { WEBHOOK_BACKOFF_MS, WEBHOOK_MAX_ATTEMPTS, isFanOutEvent, webhookBody } from '../platform/webhook-events';
import { JOB_QUEUE, QUEUES, jobId, type JobQueue } from './jobs';

/** A claimed attempt is leased this long (longer than the 10 s request timeout) before it can be retried. */
const LEASE_MS = 60_000;
const TIMEOUT_MS = 10_000;

export interface WebhookDeliverJob {
  deliveryId: string;
}

export type DeliveryOutcome = 'succeeded' | 'failed' | 'dead' | 'skipped';

type SystemTx = Prisma.TransactionClient;

/**
 * Outbound webhooks (docs/universal-design.md §8).
 *  fanOut:     outbox event -> one WebhookDelivery per subscribed active endpoint (unique endpointId+eventId, so idempotent)
 *  enqueueDue: PENDING/FAILED deliveries whose nextAttemptAt has come -> webhook-deliver jobs (deterministic job ids)
 *  deliver:    claim (lease), sign, POST through the SSRF guard, then SUCCEEDED / FAILED with backoff / DEAD after 8 attempts
 */
@Injectable()
export class WebhookDeliveryService {
  private readonly log = new Logger('Webhooks');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  /** Create deliveries for one outbox event inside the relay transaction. Returns the newly created ones. */
  async fanOut(tx: SystemTx, ev: { id: string; restaurantId: string; type: string; payload: unknown; createdAt: Date }, now = new Date()): Promise<WebhookDelivery[]> {
    if (!isFanOutEvent(ev.type)) return [];
    const endpoints = await tx.webhookEndpoint.findMany({
      where: { restaurantId: ev.restaurantId, active: true, OR: [{ events: { has: '*' } }, { events: { has: ev.type } }] },
      select: { id: true },
    });
    if (!endpoints.length) return [];
    const body = webhookBody(ev) as unknown as Prisma.InputJsonValue;
    return tx.webhookDelivery.createManyAndReturn({
      data: endpoints.map((e) => ({ restaurantId: ev.restaurantId, endpointId: e.id, eventId: ev.id, eventType: ev.type, payload: body, status: 'PENDING' as const, nextAttemptAt: now })),
      skipDuplicates: true,
    });
  }

  /** Job id per scheduled attempt: re-enqueueing the same attempt is a no-op. */
  private attemptJobId(d: Pick<WebhookDelivery, 'id' | 'attempts' | 'nextAttemptAt'>) {
    return jobId('webhook', d.id, d.attempts, d.nextAttemptAt?.getTime() ?? 0);
  }

  async enqueue(d: Pick<WebhookDelivery, 'id' | 'attempts' | 'nextAttemptAt'>) {
    await this.queue.send(QUEUES.WEBHOOK_DELIVER, { deliveryId: d.id } satisfies WebhookDeliverJob, { id: this.attemptJobId(d) });
  }

  /** Enqueue every delivery that is due (retries, test events and replays created by the API). */
  async enqueueDue(now = new Date(), limit = 200): Promise<number> {
    const due = await this.prisma.system.webhookDelivery.findMany({
      where: { status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: now } },
      select: { id: true, attempts: true, nextAttemptAt: true },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    });
    for (const d of due) await this.enqueue(d);
    return due.length;
  }

  async deliver(deliveryId: string, now = new Date()): Promise<DeliveryOutcome> {
    const db = this.prisma.system;
    // Claim: only one worker attempts a given delivery at a time.
    const claimed = await db.webhookDelivery.updateMany({
      where: { id: deliveryId, status: { in: ['PENDING', 'FAILED'] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
    });
    if (claimed.count !== 1) return 'skipped';
    const d = await db.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } });
    if (!d) return 'skipped';
    const attempts = d.attempts + 1;
    if (!d.endpoint.active) {
      await db.webhookDelivery.update({ where: { id: d.id }, data: { status: 'DEAD', attempts, lastError: 'Endpoint is disabled', nextAttemptAt: null } });
      return 'dead';
    }

    const body = JSON.stringify(d.payload);
    const timestamp = Math.floor(Date.now() / 1000);
    let status: number | null = null;
    let error: string | null = null;
    try {
      const secret = decrypt(d.endpoint.secretEnc);
      const res = await guardedPost(
        d.endpoint.url,
        body,
        {
          [EVENT_ID_HEADER]: d.eventId,
          [TIMESTAMP_HEADER]: String(timestamp),
          [SIGNATURE_HEADER]: signatureHeaderValue(secret, timestamp, body),
        },
        { timeoutMs: TIMEOUT_MS },
      );
      status = res.status;
      if (status < 200 || status >= 300) error = `HTTP ${status}${res.body ? `: ${res.body.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`;
    } catch (e) {
      error = describe(e);
    }

    if (!error) {
      await db.webhookDelivery.update({ where: { id: d.id }, data: { status: 'SUCCEEDED', attempts, lastStatusCode: status, lastError: null, deliveredAt: new Date(), nextAttemptAt: null } });
      return 'succeeded';
    }
    const dead = attempts >= WEBHOOK_MAX_ATTEMPTS;
    const next = dead ? null : new Date(now.getTime() + WEBHOOK_BACKOFF_MS[Math.min(attempts - 1, WEBHOOK_BACKOFF_MS.length - 1)]!);
    await db.webhookDelivery.update({
      where: { id: d.id },
      data: { status: dead ? 'DEAD' : 'FAILED', attempts, lastStatusCode: status, lastError: error.slice(0, 500), nextAttemptAt: next },
    });
    this.log.warn(`delivery ${d.id} (${d.eventType}) attempt ${attempts} failed: ${error.slice(0, 120)}${dead ? ' -> DEAD' : ''}`);
    return dead ? 'dead' : 'failed';
  }
}

function describe(e: unknown): string {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'ECONNREFUSED') return 'Connection refused';
  if (err?.code === 'ENOTFOUND') return 'Host not found';
  if (err?.code === 'ECONNRESET') return 'Connection reset';
  return String(err?.message ?? e).slice(0, 300);
}
