import { Controller, HttpCode, Param, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { PaymentsService } from './payments.service';

/** Provider webhooks. The signature is checked over the exact raw bytes (app uses rawBody: true). */
@Controller('v1/webhooks/payments')
@SkipThrottle()
export class PaymentsWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':provider')
  @HttpCode(200)
  async webhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    const { received } = await this.payments.handleWebhook(provider, req.rawBody, req.headers);
    return { received };
  }
}
