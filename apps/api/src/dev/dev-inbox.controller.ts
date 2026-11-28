import { Controller, Delete, Get, HttpCode, Query, Inject } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../config/env';
import { Errors } from '../common/errors';
import { parse } from '../common/zod';
import { PrismaService } from '../db/prisma.service';
import { integrationModes } from '../integrations/factories';

/** Query for GET /v1/dev/inbox (dev-only endpoint, so the schema lives here rather than in @tanco/shared). */
const inboxQuerySchema = z.object({
  channel: z.enum(['email', 'sms']).optional(),
  to: z.string().trim().min(1).max(320).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Dev tools are hidden (404) in production and when the integration they show is live. */
function devOnly(...channels: ('email' | 'sms')[]) {
  const e = env();
  if (e.NODE_ENV === 'production') throw Errors.notFound('Route');
  const simulated = channels.filter((c) => (c === 'email' ? e.EMAIL_MODE : e.SMS_MODE) === 'simulated');
  if (channels.length && !simulated.length) throw Errors.notFound('Route');
  return simulated;
}

@Controller('v1/dev')
export class DevInboxController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Simulated emails and SMS, newest first. */
  @Get('inbox')
  async inbox(@Query() query: unknown) {
    const q = parse(inboxQuerySchema, query);
    const allowed = devOnly(...(q.channel ? [q.channel] : (['email', 'sms'] as const)));
    const rows = await this.prisma.system.simMessage.findMany({
      where: { channel: { in: allowed }, ...(q.to ? { to: { equals: q.to, mode: 'insensitive' } } : {}) },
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
    const allowed = devOnly('email', 'sms');
    const r = await this.prisma.system.simMessage.deleteMany({ where: { channel: { in: allowed } } });
    return { deleted: r.count };
  }

  /** Which integrations run simulated. */
  @Get('status')
  status() {
    devOnly();
    return integrationModes(env());
  }
}
