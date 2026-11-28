import { Global, Module } from '@nestjs/common';
import { env } from '../config/env';
import { EMAIL_SENDER, PAYMENT_PROVIDER, SMS_PROVIDER } from './ports';
import { SimulatedPaymentProvider } from './payment/simulated-payment.provider';
import { SimulatedEmailSender } from './email/simulated-email.sender';
import { SimulatedSmsProvider } from './sms/simulated-sms.provider';

/**
 * Chooses each provider from the *_MODE environment variables.
 * Simulated implementations are the default so nothing blocks on accounts or keys.
 * (Live providers and CALENDAR_PROVIDER are added by the integrations work stream.)
 */
@Global()
@Module({
  providers: [
    SimulatedPaymentProvider,
    SimulatedEmailSender,
    SimulatedSmsProvider,
    {
      provide: PAYMENT_PROVIDER,
      inject: [SimulatedPaymentProvider],
      useFactory: (sim: SimulatedPaymentProvider) => {
        if (env().PAYMENT_MODE === 'stripe') throw new Error('Stripe provider not wired yet');
        return sim;
      },
    },
    { provide: EMAIL_SENDER, useExisting: SimulatedEmailSender },
    { provide: SMS_PROVIDER, useExisting: SimulatedSmsProvider },
  ],
  exports: [PAYMENT_PROVIDER, EMAIL_SENDER, SMS_PROVIDER],
})
export class IntegrationsModule {}
