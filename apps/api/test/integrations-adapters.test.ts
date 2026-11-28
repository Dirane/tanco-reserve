import { icsUidFor } from '../src/public/ics';
import './helpers/env';
import { describe, expect, it, vi } from 'vitest';

const oauthInstances: any[] = [];
vi.mock('@googleapis/calendar', () => {
  class OAuth2 {
    creds: unknown;
    handlers: Record<string, (t: unknown) => void> = {};
    constructor(...args: unknown[]) {
      oauthInstances.push({ args, self: this });
    }
    setCredentials(c: unknown) {
      this.creds = c;
    }
    on(ev: string, fn: (t: unknown) => void) {
      this.handlers[ev] = fn;
    }
  }
  return { auth: { OAuth2 }, calendar: vi.fn((opts: unknown) => ({ opts, events: {}, freebusy: {} })) };
});

import Stripe from 'stripe';
import { calendar } from '@googleapis/calendar';
import { StripePaymentProvider, mapStripeEvent } from '../src/integrations/payment/stripe-payment.provider';
import { buildIcs, foldLine, icsEscape } from '../src/integrations/calendar/ics';
import { IcsCalendarProvider } from '../src/integrations/calendar/ics-calendar.provider';
import { defaultCalendarClientFactory, GoogleCalendarProvider, googleEventId } from '../src/integrations/calendar/google-calendar.provider';
import { reservationCalendarEvent } from '../src/integrations/calendar/reservation-event';
import { decrypt, encrypt } from '../src/common/crypto';
import { accentColors, contrastRatio, escapeHtml, renderEmail, renderSms } from '../src/notifications/templates';
import type { NotificationContext } from '../src/notifications/types';
import type { PrismaService } from '../src/db/prisma.service';

describe('Stripe webhook verification (real SDK, offline)', () => {
  const stripe = new Stripe('sk_test_offline_only');
  const secret = 'whsec_test_secret';
  const provider = new StripePaymentProvider(stripe, secret);
  const payload = JSON.stringify({
    id: 'evt_123', object: 'event', type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_9', object: 'checkout.session', amount_total: 4000, payment_status: 'paid' } },
  });

  it('accepts a correctly signed event and maps it', () => {
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
    expect(provider.verifyWebhook(Buffer.from(payload), { 'stripe-signature': header })).toEqual({
      id: 'evt_123', type: 'checkout.session.completed', sessionId: 'cs_test_9', amountMinor: 4000,
    });
  });

  it('rejects a tampered body or wrong secret with WEBHOOK_SIGNATURE_INVALID', () => {
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' });
    expect(() => provider.verifyWebhook(Buffer.from(payload), { 'stripe-signature': header })).toThrow(/Invalid webhook signature/);
    const good = stripe.webhooks.generateTestHeaderString({ payload, secret });
    expect(() => provider.verifyWebhook(Buffer.from(payload.replace('4000', '1')), { 'stripe-signature': good })).toThrow(/Invalid webhook signature/);
  });

  it('maps expired / async failed and rejects unsupported events with a hint', () => {
    const ev = (type: string, obj: object = { id: 'cs_1' }) => ({ id: 'evt', type, data: { object: obj } }) as unknown as Stripe.Event;
    expect(mapStripeEvent(ev('checkout.session.expired'))).toEqual({ id: 'evt', type: 'checkout.session.expired', sessionId: 'cs_1' });
    expect(mapStripeEvent(ev('checkout.session.async_payment_failed'))).toEqual({ id: 'evt', type: 'payment_failed', sessionId: 'cs_1' });
    expect(mapStripeEvent(ev('checkout.session.async_payment_succeeded', { id: 'cs_1', amount_total: 5 }))).toMatchObject({ type: 'checkout.session.completed', amountMinor: 5 });
    expect(() => mapStripeEvent(ev('checkout.session.completed', { id: 'cs_1', payment_status: 'unpaid' }))).toThrow(/unpaid/);
    expect(() => mapStripeEvent(ev('charge.refunded'))).toThrow(/Subscribe the webhook only to/);
  });
});

describe('ICS (RFC 5545)', () => {
  const ev = reservationCalendarEvent({
    id: 'clx123abc456',
    startAt: new Date('2027-06-10T23:00:00.000Z'),
    endAt: new Date('2027-06-11T00:30:00.000Z'),
    partySize: 4,
    version: 3,
    guestName: 'Ana, "the" diner; VIP',
    manageUrl: 'http://localhost:3000/manage/tok',
    restaurant: { name: 'Bella Trattoria', address: '1 Main St, Chicago, IL', phone: '+1 312 555 0142', timeZone: 'America/Chicago' },
  });
  const ics = new IcsCalendarProvider().toIcs(ev);

  it('is a valid VCALENDAR with CRLF line endings and UTC times', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/); // no bare LF / CR
    expect(ics).toContain('\r\nDTSTART:20270610T230000Z\r\n');
    expect(ics).toContain('\r\nDTEND:20270611T003000Z\r\n');
    expect(ics).toMatch(/\r\nDTSTAMP:\d{8}T\d{6}Z\r\n/);
    expect(ics).toContain(`UID:${icsUidFor('clx123abc456')}`);
    expect(ics).toContain('SEQUENCE:3');
    expect(ics).toContain('LOCATION:1 Main St\\, Chicago\\, IL');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('END:VEVENT');
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it('escapes text and folds long lines', () => {
    expect(icsEscape('a,b;c\\d\ne')).toBe('a\\,b\;c\\\\d\\ne');
    const folded = foldLine(`DESCRIPTION:${'x'.repeat(200)}`);
    expect(folded.split('\r\n ').join('')).toBe(`DESCRIPTION:${'x'.repeat(200)}`);
    expect(folded.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    const unicode = foldLine(`SUMMARY:${'é'.repeat(80)}`);
    expect(unicode.split('\r\n ').join('')).toBe(`SUMMARY:${'é'.repeat(80)}`);
  });

  it('cancelled events use METHOD:CANCEL', () => {
    const c = buildIcs({ ...ev, status: 'CANCELLED' });
    expect(c).toContain('METHOD:CANCEL');
    expect(c).toContain('STATUS:CANCELLED');
  });

  it('ics provider sync methods are no-ops', async () => {
    const p = new IcsCalendarProvider();
    expect(await p.pushEvent()).toBeNull();
    expect(await p.listBusy()).toEqual([]);
  });
});

describe('Google Calendar adapter (mocked SDK)', () => {
  const tokens = { access_token: 'at', refresh_token: 'rt', expiry_date: 1 };
  const conn = { restaurantId: 'r1', provider: 'google', status: 'CONNECTED', calendarId: 'primary', encryptedToken: encrypt(JSON.stringify(tokens)) };
  const update = vi.fn(async () => ({}));
  const fakePrisma = { system: { calendarConnection: { findUnique: vi.fn(async () => conn), update } } } as unknown as PrismaService;

  it('default factory builds an OAuth2 client with the decrypted tokens and persists refreshed tokens', async () => {
    const onTokens = vi.fn();
    const api = defaultCalendarClientFactory({ clientId: 'cid', clientSecret: 'cs', redirectUri: 'http://cb' })(tokens, onTokens) as any;
    const inst = oauthInstances.at(-1)!;
    expect(inst.args).toEqual(['cid', 'cs', 'http://cb']);
    expect(inst.self.creds).toEqual(tokens);
    expect(calendar).toHaveBeenCalledWith({ version: 'v3', auth: inst.self });
    expect(api.opts.version).toBe('v3');
    inst.self.handlers.tokens({ access_token: 'new' });
    expect(onTokens).toHaveBeenCalledWith({ ...tokens, access_token: 'new', refresh_token: 'rt' });
  });

  it('pushEvent inserts with a deterministic id; 409 on retry updates instead of duplicating', async () => {
    const api = {
      events: {
        insert: vi.fn().mockResolvedValueOnce({ data: { id: 'evt-google' } }).mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 409 })),
        update: vi.fn(async () => ({ data: {} })),
        delete: vi.fn().mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 410 })),
      },
      freebusy: {
        query: vi.fn(async () => ({ data: { calendars: { primary: { busy: [{ start: '2027-06-10T18:00:00Z', end: '2027-06-10T19:00:00Z' }] } } } })),
      },
    };
    let refreshed: ((t: object) => void) | undefined;
    const p = new GoogleCalendarProvider(fakePrisma, (t, on) => {
      expect(t).toEqual(tokens);
      refreshed = on;
      return api as any;
    });
    const ev = { uid: 'res1@tanco-reserve', title: 'T', description: 'D', start: new Date('2027-06-10T23:00:00Z'), end: new Date('2027-06-11T00:30:00Z'), timeZone: 'America/Chicago' };
    expect(await p.pushEvent('r1', ev)).toEqual({ externalEventId: 'evt-google' });
    const body = api.events.insert.mock.calls[0]![0];
    expect(body.calendarId).toBe('primary');
    expect(body.requestBody).toMatchObject({ id: googleEventId(ev.uid), iCalUID: ev.uid, start: { dateTime: '2027-06-10T23:00:00.000Z', timeZone: 'America/Chicago' } });
    expect(googleEventId(ev.uid)).toMatch(/^[a-v0-9]{5,1024}$/);

    expect(await p.pushEvent('r1', ev)).toEqual({ externalEventId: googleEventId(ev.uid) });
    expect(api.events.update).toHaveBeenCalledTimes(1);

    await p.deleteEvent('r1', 'evt-google'); // 410 Gone is fine
    expect(await p.listBusy('r1', new Date('2027-06-10T00:00:00Z'), new Date('2027-06-11T00:00:00Z'))).toEqual([
      { start: new Date('2027-06-10T18:00:00Z'), end: new Date('2027-06-10T19:00:00Z') },
    ]);
    expect((api.freebusy.query.mock.calls[0] as any[])[0]).toMatchObject({ requestBody: { items: [{ id: 'primary' }] } });

    refreshed!({ access_token: 'new-at', refresh_token: 'rt' });
    await new Promise((r) => setTimeout(r, 0));
    const saved = (update.mock.calls.at(-1) as any)[0].data.encryptedToken as string;
    expect(JSON.parse(decrypt(saved))).toMatchObject({ access_token: 'new-at' });
  });
});

describe('notification templates', () => {
  const ctx: NotificationContext = {
    reservation_id: 'r1', reference: 'TR-ABC123', status: 'CONFIRMED', version: 2,
    guest_name: '<script>alert(1)</script>', guest_email: 'a@b.co', guest_phone: '+1', sms_consent: true, email_invalid: false,
    party_size: 2, start: new Date(), end: new Date(), local_date: '2027-06-10', local_date_label: 'Thursday 10 June 2027',
    local_date_short: 'Thu 10 Jun', local_time: '19:00', local_time_label: '7:00 PM', timezone: 'America/Chicago',
    location: '1 Main St', note: null, cancel_reason: null, manage_url: 'http://localhost:3000/manage/tok', ics_url: 'x',
    restaurant: { id: 'x', name: 'Bella & Co', phone: '+1 312', email: 'r@b.co', accent_color: '#FDE68A', logo_url: null, address: '1 Main St', time_zone: 'America/Chicago' },
  };

  it('escapes variables and keeps accessible contrast on the accent colour', () => {
    const m = renderEmail('confirmed', ctx);
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('Bella &amp; Co');
    // Light accent -> dark text on the button and header.
    expect(accentColors('#FDE68A').fg).toBe('#111827');
    expect(accentColors('#0F766E').fg).toBe('#ffffff');
    expect(accentColors('not-a-colour').bg).toBe('#0F766E');
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(m.text).toContain('View or change your booking: http://localhost:3000/manage/tok');
  });

  it('renders every email type with subject, html and text', () => {
    for (const t of ['confirmed', 'pending_payment', 'rescheduled', 'cancelled', 'cancelled_restaurant', 'reminder_24h', 'payment_receipt', 'refund'] as const) {
      const m = renderEmail(t, { ...ctx, amount: { minor: 6000, currency: 'USD', formatted: '$60.00' }, checkout_url: 'http://pay' });
      expect(m.subject.length).toBeGreaterThan(5);
      expect(m.html).toContain('<!doctype html>');
      expect(m.text.length).toBeGreaterThan(20);
    }
    expect(renderSms('confirmed', ctx)).toContain('http://localhost:3000/manage/tok');
    expect(renderSms('reminder_24h', ctx)).toContain('tomorrow');
    expect(renderSms('refund', ctx)).toBeNull();
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });
});
