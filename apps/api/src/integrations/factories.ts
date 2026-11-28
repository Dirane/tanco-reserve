import Stripe from 'stripe';
import nodemailer from 'nodemailer';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import twilio from 'twilio';
import type { Env } from '../config/env';
import type { PrismaService } from '../db/prisma.service';
import type { CalendarProvider, EmailSender, PaymentProvider, SmsProvider } from './ports';
import { StripePaymentProvider } from './payment/stripe-payment.provider';
import { SmtpEmailSender } from './email/smtp-email.sender';
import { SesEmailSender } from './email/ses-email.sender';
import { TwilioSmsProvider } from './sms/twilio-sms.provider';
import { IcsCalendarProvider } from './calendar/ics-calendar.provider';
import { defaultCalendarClientFactory, GoogleCalendarProvider } from './calendar/google-calendar.provider';

/**
 * Provider selection, one function per port. Simulated is the default; a live mode without its
 * keys fails at boot with a message naming the missing variables (never silently at first use).
 */
export class IntegrationConfigError extends Error {
  constructor(mode: string, missing: string[]) {
    super(`${mode} requires ${missing.join(', ')} to be set (or switch back to the simulated mode)`);
    this.name = 'IntegrationConfigError';
  }
}

function requireKeys(e: Env, mode: string, keys: (keyof Env)[]) {
  const missing = keys.filter((k) => !e[k]);
  if (missing.length) throw new IntegrationConfigError(mode, missing as string[]);
}

export function selectPaymentProvider(e: Env, simulated: PaymentProvider): PaymentProvider {
  if (e.PAYMENT_MODE !== 'stripe') return simulated;
  requireKeys(e, 'PAYMENT_MODE=stripe', ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']);
  return new StripePaymentProvider(new Stripe(e.STRIPE_SECRET_KEY!), e.STRIPE_WEBHOOK_SECRET!);
}

export function selectEmailSender(e: Env, simulated: EmailSender): EmailSender {
  switch (e.EMAIL_MODE) {
    case 'smtp':
      requireKeys(e, 'EMAIL_MODE=smtp', ['SMTP_URL', 'EMAIL_FROM']);
      return new SmtpEmailSender(nodemailer.createTransport(e.SMTP_URL!), e.EMAIL_FROM);
    case 'ses':
      requireKeys(e, 'EMAIL_MODE=ses', ['SES_REGION', 'EMAIL_FROM']);
      return new SesEmailSender(new SESv2Client({ region: e.SES_REGION }), e.EMAIL_FROM, process.env.SES_CONFIGURATION_SET || undefined);
    default:
      return simulated;
  }
}

export function selectSmsProvider(e: Env, simulated: SmsProvider): SmsProvider {
  if (e.SMS_MODE !== 'twilio') return simulated;
  requireKeys(e, 'SMS_MODE=twilio', ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']);
  return new TwilioSmsProvider(twilio(e.TWILIO_ACCOUNT_SID!, e.TWILIO_AUTH_TOKEN!), e.TWILIO_FROM!);
}

export function selectCalendarProvider(e: Env, ics: IcsCalendarProvider, prisma: PrismaService): CalendarProvider {
  if (e.CALENDAR_MODE !== 'google') return ics;
  requireKeys(e, 'CALENDAR_MODE=google', ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI']);
  return new GoogleCalendarProvider(
    prisma,
    defaultCalendarClientFactory({
      clientId: e.GOOGLE_CLIENT_ID!,
      clientSecret: e.GOOGLE_CLIENT_SECRET!,
      redirectUri: e.GOOGLE_REDIRECT_URI!,
    }),
  );
}

/** Which integrations currently run simulated (Dev API /v1/dev/status, /ready). */
export function integrationModes(e: Env) {
  const modes = { auth: e.AUTH_MODE, payment: e.PAYMENT_MODE, email: e.EMAIL_MODE, sms: e.SMS_MODE, calendar: e.CALENDAR_MODE };
  const simulated = (Object.entries(modes) as [string, string][])
    .filter(([, m]) => m === 'simulated' || m === 'ics')
    .map(([k]) => k);
  return { modes, simulated };
}
