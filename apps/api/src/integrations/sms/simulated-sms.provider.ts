import { Injectable, Logger, Inject } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service';
import type { SmsMessage, SmsProvider } from '../ports';

/** Simulated SMS: stored for the Dev Inbox. */
@Injectable()
export class SimulatedSmsProvider implements SmsProvider {
  readonly name = 'simulated' as const;
  private readonly log = new Logger('SimSms');

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async send(msg: SmsMessage) {
    const row = await this.prisma.system.simMessage.create({
      data: { restaurantId: msg.restaurantId ?? null, channel: 'sms', to: msg.to, body: msg.body },
    });
    this.log.log(`sms to ${msg.to}`);
    return { messageId: `sim_${row.id}` };
  }
}
