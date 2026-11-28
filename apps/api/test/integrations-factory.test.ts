import './helpers/env';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Every SDK is mocked: these tests never touch the network.
const stripeMock = {
  checkout: { sessions: { create: vi.fn(), retrieve: vi.fn() } },
  refunds: { create: vi.fn() },
  webhooks: { constructEvent: vi.fn() },
};
const twilioMock = { messages: { create: vi.fn() } };
const transportMock = { sendMail: vi.fn() };
const sesSend = vi.fn();

vi.mock('stripe', () => ({ default: vi.fn(() => stripeMock) }));
vi.mock('twilio', () => ({ default: vi.fn(() => twilioMock) }));
vi.mock('nodemailer', () => ({ default: { createTransport: vi.fn(() => transportMock) } }));
vi.mock('@aws-sdk/client-sesv2', () => ({
  SESv2Client: vi.fn(() => ({ send: sesSend })),
  SendEmailCommand: vi.fn(function (this: { input: unknown }, input: unknown) {
    this.input = input;
  }),
}));

import Stripe from 'stripe';
import twilio from 'twilio';
import nodemailer from 'nodemailer';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { env, resetEnvCache, type Env } from '../src/config/env';
import {
  IntegrationConfigError,
  integrationModes,
  selectCalendarProvider,
  selectEmailSender,
  selectPaymentProvider,
  selectSmsProvider,
} from '../src/integrations/factories';
import { StripePaymentProvider } from '../src/integrations/payment/stripe-payment.provider';
import { SmtpEmailSender } from '../src/integrations/email/smtp-email.sender';
import { SesEmailSender } from '../src/integrations/email/ses-email.sender';
import { TwilioSmsProvider } from '../src/integrations/sms/twilio-sms.provider';
import { IcsCalendarProvider } from '../src/integrations/calendar/ics-calendar.provider';
import { GoogleCalendarProvider } from '../src/integrations/calendar/google-calendar.provider';
import type { PrismaService } from '../src/db/prisma.service';

const sim = { name: 'simulated' } as never;
const prisma = {} as PrismaService;
const withEnv = (over: Partial<Record<keyof Env, string>>): Env => ({ ...env(), ...over }) as Env;

describe('integration factories', () => {
  afterEach(() => resetEnvCache());

  it('picks the simulated / free implementations by default', () => {
    const e = env();
    expect(selectPaymentProvider(e, sim)).toBe(sim);
    expect(selectEmailSender(e, sim)).toBe(sim);
    expect(selectSmsProvider(e, sim)).toBe(sim);
    const ics = new IcsCalendarProvider();
    expect(selectCalendarProvider(e, ics, prisma)).toBe(ics);
    expect(integrationModes(e).simulated).toEqual(['auth', 'payment', 'email', 'sms', 'calendar']);
  });

  it('live modes without keys fail fast with a clear message', () => {
    expect(() => selectPaymentProvider(withEnv({ PAYMENT_MODE: 'stripe' }), sim)).toThrow(
      'PAYMENT_MODE=stripe requires STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET to be set',
    );
    expect(() => selectPaymentProvider(withEnv({ PAYMENT_MODE: 'stripe', STRIPE_SECRET_KEY: 'sk_test_1' }), sim)).toThrow(
      /requires STRIPE_WEBHOOK_SECRET/,
    );
    expect(() => selectEmailSender(withEnv({ EMAIL_MODE: 'smtp', SMTP_URL: undefined }), sim)).toThrow(/EMAIL_MODE=smtp requires SMTP_URL/);
    expect(() => selectSmsProvider(withEnv({ SMS_MODE: 'twilio' }), sim)).toThrow(
      /SMS_MODE=twilio requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM/,
    );
    expect(() => selectCalendarProvider(withEnv({ CALENDAR_MODE: 'google' }), new IcsCalendarProvider(), prisma)).toThrow(
      /CALENDAR_MODE=google requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI/,
    );
    expect(() => selectSmsProvider(withEnv({ SMS_MODE: 'twilio' }), sim)).toThrow(IntegrationConfigError);
  });

  it('builds the live adapters from their SDKs when keys are present', () => {
    const p = selectPaymentProvider(withEnv({ PAYMENT_MODE: 'stripe', STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' }), sim);
    expect(p).toBeInstanceOf(StripePaymentProvider);
    expect(Stripe).toHaveBeenCalledWith('sk_test_1');

    const smtp = selectEmailSender(withEnv({ EMAIL_MODE: 'smtp', SMTP_URL: 'smtp://localhost:1025' }), sim);
    expect(smtp).toBeInstanceOf(SmtpEmailSender);
    expect(nodemailer.createTransport).toHaveBeenCalledWith('smtp://localhost:1025');

    const ses = selectEmailSender(withEnv({ EMAIL_MODE: 'ses', SES_REGION: 'eu-west-1' }), sim);
    expect(ses).toBeInstanceOf(SesEmailSender);
    expect(SESv2Client).toHaveBeenCalledWith({ region: 'eu-west-1' });

    const sms = selectSmsProvider(withEnv({ SMS_MODE: 'twilio', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+15005550006' }), sim);
    expect(sms).toBeInstanceOf(TwilioSmsProvider);
    expect(twilio).toHaveBeenCalledWith('AC1', 't');

    const cal = selectCalendarProvider(
      withEnv({ CALENDAR_MODE: 'google', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REDIRECT_URI: 'http://x/cb' }),
      new IcsCalendarProvider(),
      prisma,
    );
    expect(cal).toBeInstanceOf(GoogleCalendarProvider);
  });

  it('Stripe adapter: checkout session with metadata, refund via payment intent, webhook mapping', async () => {
    const p = selectPaymentProvider(withEnv({ PAYMENT_MODE: 'stripe', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'whsec_1' }), sim);
    stripeMock.checkout.sessions.create.mockResolvedValue({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/cs_test_1' });
    const out = await p.createCheckout({
      restaurantId: 'r1', reservationId: 'res1', paymentId: 'pay1', amountMinor: 6000, currency: 'USD',
      description: 'Deposit', customerEmail: 'a@b.co', successUrl: 'http://ok', cancelUrl: 'http://no',
    });
    expect(out).toEqual({ sessionId: 'cs_test_1', checkoutUrl: 'https://checkout.stripe.com/c/cs_test_1' });
    const [params, opts] = stripeMock.checkout.sessions.create.mock.calls[0]!;
    expect(params).toMatchObject({
      mode: 'payment',
      metadata: { restaurantId: 'r1', reservationId: 'res1', paymentId: 'pay1' },
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 6000 } }],
      customer_email: 'a@b.co',
    });
    expect(opts).toEqual({ idempotencyKey: 'checkout_pay1' });

    stripeMock.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_test_1', payment_intent: 'pi_1', url: null });
    stripeMock.refunds.create.mockResolvedValue({ id: 're_1' });
    expect(await p.refund({ sessionId: 'cs_test_1', amountMinor: 2500 })).toEqual({ refundId: 're_1' });
    expect(stripeMock.refunds.create.mock.calls[0]![0]).toMatchObject({ payment_intent: 'pi_1', amount: 2500 });

    stripeMock.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_test_1', amount_total: 6000, payment_status: 'paid' } },
    });
    const ev = p.verifyWebhook(Buffer.from('{}'), { 'stripe-signature': 't=1,v1=abc' });
    expect(ev).toEqual({ id: 'evt_1', type: 'checkout.session.completed', sessionId: 'cs_test_1', amountMinor: 6000 });
    expect(stripeMock.webhooks.constructEvent).toHaveBeenCalledWith(Buffer.from('{}'), 't=1,v1=abc', 'whsec_1');

    stripeMock.webhooks.constructEvent.mockImplementation(() => {
      throw new Error('No signatures found matching the expected signature');
    });
    expect(() => p.verifyWebhook(Buffer.from('{}'), { 'stripe-signature': 'bad' })).toThrow(/Invalid webhook signature/);
    expect(() => p.verifyWebhook(Buffer.from('{}'), {})).toThrow(/Invalid webhook signature/);
  });

  it('Twilio adapter sends with a from number or a messaging service', async () => {
    twilioMock.messages.create.mockResolvedValue({ sid: 'SM1' });
    const sms = selectSmsProvider(withEnv({ SMS_MODE: 'twilio', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+15005550006' }), sim);
    expect(await sms.send({ to: '+13125550100', body: 'hi' })).toEqual({ messageId: 'SM1' });
    expect(twilioMock.messages.create).toHaveBeenLastCalledWith({ to: '+13125550100', body: 'hi', from: '+15005550006' });
    const svc = new TwilioSmsProvider(twilioMock, 'MG123');
    await svc.send({ to: '+1', body: 'x' });
    expect(twilioMock.messages.create).toHaveBeenLastCalledWith({ to: '+1', body: 'x', messagingServiceSid: 'MG123' });
  });

  it('SES adapter sends simple content with html, text and the .ics attachment', async () => {
    sesSend.mockResolvedValue({ MessageId: 'ses-1' });
    const ses = selectEmailSender(withEnv({ EMAIL_MODE: 'ses', EMAIL_FROM: 'Tanco <b@example.com>' }), sim);
    const out = await ses.send({
      to: 'ana@example.com', subject: 'Booked', html: '<p>hi</p>', text: 'hi', tags: { type: 'confirmed', reservation: 'TR-ABC' },
      attachments: [{ filename: 'booking.ics', content: 'BEGIN:VCALENDAR', contentType: 'text/calendar' }],
    });
    expect(out).toEqual({ messageId: 'ses-1' });
    const input = (sesSend.mock.calls[0]![0] as { input: any }).input;
    expect(input).toMatchObject({
      FromEmailAddress: 'Tanco <b@example.com>',
      Destination: { ToAddresses: ['ana@example.com'] },
      Content: { Simple: { Subject: { Data: 'Booked' }, Body: { Html: { Data: '<p>hi</p>' }, Text: { Data: 'hi' } } } },
      EmailTags: [{ Name: 'type', Value: 'confirmed' }, { Name: 'reservation', Value: 'TR-ABC' }],
    });
    const att = input.Content.Simple.Attachments[0];
    expect(att).toMatchObject({ FileName: 'booking.ics', ContentType: 'text/calendar', ContentDisposition: 'ATTACHMENT' });
    expect(Buffer.from(att.RawContent).toString()).toBe('BEGIN:VCALENDAR');
  });

  it('SMTP adapter passes html, text, attachments and tag headers to nodemailer', async () => {
    transportMock.sendMail.mockResolvedValue({ messageId: '<m1@local>' });
    const smtp = selectEmailSender(withEnv({ EMAIL_MODE: 'smtp', SMTP_URL: 'smtp://localhost:1025' }), sim);
    expect(await smtp.send({ to: 'a@b.co', subject: 'S', html: '<b>h</b>', text: 'h', tags: { type: 'confirmed' }, attachments: [{ filename: 'booking.ics', content: 'X', contentType: 'text/calendar' }] })).toEqual({ messageId: '<m1@local>' });
    expect(transportMock.sendMail.mock.calls[0]![0]).toMatchObject({
      to: 'a@b.co', subject: 'S', html: '<b>h</b>', text: 'h', headers: { 'X-Tanco-type': 'confirmed' },
      attachments: [{ filename: 'booking.ics', content: 'X', contentType: 'text/calendar' }],
    });
  });
});
