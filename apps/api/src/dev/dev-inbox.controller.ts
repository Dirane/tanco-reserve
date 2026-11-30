import { Controller, Delete, Get, HttpCode, Query, Inject, Post, Req, Headers } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { PrismaService } from '../db/prisma.service';
import { integrationModes } from '../integrations/factories';
import { decrypt } from '../common/crypto';
import { EVENT_ID_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyTancoSignature } from '../platform/webhook-security';

/** Query for GET /v1/dev/inbox (dev-only endpoint, so the schema lives here rather than in @tanco/shared). */
const inboxQuerySchema = z.object({
  channel: z.enum(['email', 'sms', 'webhook']).optional(),
  /** Exact recipient (case-insensitive), used by tests and tools. */
  to: z.string().trim().min(1).max(320).optional(),
  /** Partial recipient search for the Dev inbox filter box ("olivia" finds olivia.martin@…). */
  q: z.string().trim().min(1).max(320).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

type Channel = 'email' | 'sms' | 'webhook';

/**
 * Dev tools are hidden (404) in production and when the integration they show is live.
 * The webhook channel (deliveries received by POST /v1/dev/webhook-sink) is always simulated outside
 * production; it is listed by default only next to a simulated email/SMS channel.
 */
function devOnly(...channels: Channel[]) {
  // Checked before env(): production config validation must not turn a hidden route into a 500.
  if (process.env.NODE_ENV === 'production') throw Errors.notFound('Route');
  const e = env();
  const simulated = channels.filter((c) => c === 'webhook' || (c === 'email' ? e.EMAIL_MODE : e.SMS_MODE) === 'simulated');
  if (channels.length && !simulated.length) throw Errors.notFound('Route');
  // The combined listing needs a simulated email or SMS channel (webhooks alone are asked for explicitly).
  if (channels.length > 1 && !simulated.some((c) => c !== 'webhook')) throw Errors.notFound('Route');
  return simulated;
}

const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

@Controller('v1/dev')
export class DevInboxController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Simulated emails and SMS, newest first. */
  @Get('inbox')
  async inbox(@Query() query: unknown) {
    const q = parse(inboxQuerySchema, query);
    const allowed = devOnly(...(q.channel ? [q.channel] : (['email', 'sms', 'webhook'] as const)));
    const rows = await this.prisma.system.simMessage.findMany({
      where: { channel: { in: allowed }, ...(q.to ? { to: { equals: q.to, mode: 'insensitive' } } : {}), ...(q.q ? { to: { contains: q.q, mode: 'insensitive' } } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit,
    });
    return {
      items: rows.map((m) => ({
        id: m.id,
        channel: m.channel,
        to: m.to,
        subject: m.subject,
        body: m.body,
        html: m.html,
        status: m.status,
        created_at: m.createdAt.toISOString(),
        attachments: ((m.meta as { attachmentFiles?: { filename: string; contentType: string; content: string }[] } | null)?.attachmentFiles ?? []).map(
          (a) => ({ filename: a.filename, content_type: a.contentType, content: a.content }),
        ),
      })),
    };
  }

  /** Clear the simulated inbox. */
  @Delete('inbox')
  @HttpCode(200)
  async clear() {
    const allowed = devOnly('email', 'sms', 'webhook');
    const r = await this.prisma.system.simMessage.deleteMany({ where: { channel: { in: allowed } } });
    return { deleted: r.count };
  }

  /**
   * Webhook receiver for local testing: point a webhook endpoint at
   * http://localhost:3001/v1/dev/webhook-sink and deliveries appear in the Dev Inbox (channel "webhook").
   * The signature is checked with the endpoint's secret (found via X-Tanco-Event-ID) and the result stored.
   */
  @Post('webhook-sink')
  @HttpCode(200)
  async webhookSink(@Req() req: RawBodyRequest<Request>, @Headers() headers: Record<string, string | string[] | undefined>) {
    devOnly('webhook');
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    const eventId = header(headers[EVENT_ID_HEADER.toLowerCase()]).slice(0, 120);
    const timestamp = header(headers[TIMESTAMP_HEADER.toLowerCase()]);
    const signature = header(headers[SIGNATURE_HEADER.toLowerCase()]);
    let parsed: { type?: unknown; tenant_id?: unknown } = {};
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      /* stored as received */
    }
    let signatureValid: boolean | null = null;
    const delivery = eventId
      ? await this.prisma.system.webhookDelivery.findFirst({ where: { eventId }, include: { endpoint: { select: { secretEnc: true } } }, orderBy: { createdAt: 'desc' } })
      : null;
    if (delivery) signatureValid = verifyTancoSignature(decrypt(delivery.endpoint.secretEnc), timestamp, raw, signature);
    const type = typeof parsed.type === 'string' ? parsed.type.slice(0, 80) : 'unknown';
    const m = await this.prisma.system.simMessage.create({
      data: {
        restaurantId: typeof parsed.tenant_id === 'string' ? parsed.tenant_id.slice(0, 64) : (delivery?.restaurantId ?? null),
        channel: 'webhook',
        to: 'webhook-sink',
        subject: `${type}${eventId ? ` (${eventId})` : ''}`,
        body: raw.slice(0, 20_000),
        status: signatureValid === false ? 'SIGNATURE_INVALID' : 'DELIVERED',
        meta: { eventId, timestamp, signature, signatureValid },
      },
    });
    return { received: true, id: m.id, signature_valid: signatureValid };
  }

  /** Which integrations run simulated. */
  @Get('status')
  status() {
    devOnly();
    return integrationModes(env());
  }
}
