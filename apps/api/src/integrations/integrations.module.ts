import { Global, Module } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../db/prisma.service';
import { CALENDAR_PROVIDER, EMAIL_SENDER, PAYMENT_PROVIDER, SMS_PROVIDER } from './ports';
import { SimulatedPaymentProvider } from './payment/simulated-payment.provider';
import { SimulatedEmailSender } from './email/simulated-email.sender';
import { SimulatedSmsProvider } from './sms/simulated-sms.provider';
import { IcsCalendarProvider } from './calendar/ics-calendar.provider';
import { selectCalendarProvider, selectEmailSender, selectPaymentProvider, selectSmsProvider } from './factories';

/**
 * Chooses each provider from the *_MODE environment variables (see factories.ts).
 * Simulated implementations are the default so nothing blocks on accounts or keys;
 * the live adapters (Stripe, SMTP, SES, Twilio, Google Calendar) are switched on by env only.
 */
@Global()
@Module({
  providers: [
    SimulatedPaymentProvider,
    SimulatedEmailSender,
    SimulatedSmsProvider,
    IcsCalendarProvider,
    {
      provide: PAYMENT_PROVIDER,
      inject: [SimulatedPaymentProvider],
      useFactory: (sim: SimulatedPaymentProvider) => selectPaymentProvider(env(), sim),
    },
    {
      provide: EMAIL_SENDER,
      inject: [SimulatedEmailSender],
      useFactory: (sim: SimulatedEmailSender) => selectEmailSender(env(), sim),
    },
    {
      provide: SMS_PROVIDER,
      inject: [SimulatedSmsProvider],
      useFactory: (sim: SimulatedSmsProvider) => selectSmsProvider(env(), sim),
    },
    {
      provide: CALENDAR_PROVIDER,
      inject: [IcsCalendarProvider, PrismaService],
      useFactory: (ics: IcsCalendarProvider, prisma: PrismaService) => selectCalendarProvider(env(), ics, prisma),
    },
  ],
  exports: [PAYMENT_PROVIDER, EMAIL_SENDER, SMS_PROVIDER, CALENDAR_PROVIDER, SimulatedPaymentProvider],
})
export class IntegrationsModule {}
