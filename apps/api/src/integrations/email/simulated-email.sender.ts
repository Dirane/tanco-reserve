import { Injectable, Logger, Inject } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service';
import type { EmailMessage, EmailSender } from '../ports';

/** Simulated email: stores the rendered message for the Dev Inbox instead of sending it. */
@Injectable()
export class SimulatedEmailSender implements EmailSender {
  readonly name = 'simulated' as const;
  private readonly log = new Logger('SimEmail');

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async send(msg: EmailMessage) {
    const row = await this.prisma.system.simMessage.create({
      data: {
        restaurantId: msg.restaurantId ?? null,
        channel: 'email',
        to: msg.to,
        subject: msg.subject,
        body: msg.text,
        html: msg.html,
        meta: {
          tags: msg.tags ?? {},
          attachments: (msg.attachments ?? []).map((a) => a.filename),
          // Full attachment content so the Dev Inbox can show / download the .ics.
          attachmentFiles: (msg.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
        } as Prisma.InputJsonValue,
      },
    });
    this.log.log(`email to ${msg.to}: ${msg.subject}`);
    return { messageId: `sim_${row.id}` };
  }
}
