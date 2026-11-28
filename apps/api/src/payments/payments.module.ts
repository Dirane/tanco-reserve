import { Module } from '@nestjs/common';
import { DevCheckoutController } from './dev-checkout.controller';
import { PaymentsWebhookController } from './payments.controller';
import { PaymentsService } from './payments.service';

/** Deposits: checkout, webhooks (signature + de-dup), refunds, and the simulated checkout backend. */
@Module({
  controllers: [PaymentsWebhookController, DevCheckoutController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
