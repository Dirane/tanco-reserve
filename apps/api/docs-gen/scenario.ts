import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { DateTime as LuxonDateTime } from 'luxon';
import type * as Shared from '@tanco/shared';
import type { DocRecorder, OpMeta } from './recorder';

export interface Ctx {
  rec: DocRecorder;
  app: INestApplication;
  S: typeof Shared;
  DateTime: typeof LuxonDateTime;
  db: PrismaClient;
}

const KEY = () => `doc-${Math.random().toString(36).slice(2, 10)}`;

/** Ordered walk through the whole API. Each section documents one area with success and error examples. */
export async function scenario(ctx: Ctx) {
  const env = await setup(ctx);
  await health(ctx);
  await restaurantPublic(ctx, env);
}

async function setup({ db, DateTime }: Ctx) {
  const bella = await db.restaurant.findUniqueOrThrow({ where: { slug: 'bella-trattoria' } });
  // A date a week out on a weekday the restaurant serves dinner.
  let d = DateTime.now().setZone(bella.timeZone).plus({ days: 7 });
  while (d.weekday === 1) d = d.plus({ days: 1 });
  return { bella, date: d.toISODate()! };
}

type Env = Awaited<ReturnType<typeof setup>>;

async function health({ rec }: Ctx) {
  const base = { tag: 'Health', auth: 'none' as const };
  await rec.call({ ...base, method: 'GET', route: '/health', summary: 'Liveness probe' }, { url: '/health' }, 200);
  await rec.call({ ...base, method: 'GET', route: '/ready', summary: 'Readiness probe (database, queue, integrations)' }, { url: '/ready' }, 200);
}

async function restaurantPublic({ rec, S }: Ctx, env: Env) {
  const tag = 'Public · Restaurants';
  const catalog: OpMeta = { tag: 'Public · Catalog', method: 'GET', route: '/v1/public/tenants/{slug}/catalog', summary: 'Business profile, booking rules and bookable services', auth: 'public-key' };
  await rec.call(catalog, { url: `/v1/public/tenants/${env.bella.slug}/catalog`, example: 'Restaurant' }, 200);
  await rec.call(catalog, { url: '/v1/public/tenants/no-such-business/catalog', example: 'Unknown business' }, 404);

  const avail: OpMeta = { tag, method: 'GET', route: '/v1/public/availability', summary: 'Free table times for a date and party size', auth: 'public-key', query: S.availabilityQuerySchema };
  const a = await rec.call(avail, { url: '/v1/public/availability', query: { tenant: env.bella.slug, date: env.date, party_size: 2 } }, 200);
  await rec.call(avail, { url: '/v1/public/availability', query: { tenant: env.bella.slug, date: 'tomorrow', party_size: 2 }, example: 'Invalid date' }, 400);
  const slot = a.body.slots[Math.floor(a.body.slots.length / 2)];

  const hold: OpMeta = { tag, method: 'POST', route: '/v1/public/booking-holds', summary: 'Hold a table for 7 minutes', description: 'Re-checks availability atomically; the database exclusion constraint makes double booking impossible.', auth: 'public-key', body: S.createHoldSchema, idempotent: true };
  const h = await rec.call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': KEY() }, body: { tenant: env.bella.slug, start: slot.start, party_size: 2 }, example: 'Table party' }, 201);

  const book: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings', summary: 'Confirm a hold with guest details', description: 'Returns CONFIRMED, PENDING_PAYMENT (with checkout_url) or PENDING_APPROVAL.', auth: 'public-key', body: S.confirmBookingSchema, idempotent: true };
  const guest = { name: 'Dana Whitfield', email: 'dana.whitfield@example.com', phone: '+1 312 555 0142', marketing_consent: false, sms_consent: true };
  const b = await rec.call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: h.body.hold_token, guest, note: 'Window seat if possible', policy_accepted: true, consent_version: S.CONSENT_VERSION }, example: 'Restaurant booking confirmed' }, 201);
  const token = b.body.manage_token as string;

  const get: OpMeta = { tag: 'Public · Bookings', method: 'GET', route: '/v1/public/bookings/{token}', summary: 'View a booking by its secret manage token', auth: 'public-key' };
  await rec.call(get, { url: `/v1/public/bookings/${token}`, example: 'Restaurant booking' }, 200);
  await rec.call(get, { url: '/v1/public/bookings/not-a-real-token-000000000000', example: 'Unknown token' }, 404);

  const ics: OpMeta = { tag: 'Public · Bookings', method: 'GET', route: '/v1/public/bookings/{token}/ics', summary: 'Download the booking as an iCalendar (.ics) file', auth: 'public-key' };
  await rec.call(ics, { url: `/v1/public/bookings/${token}/ics` }, 200);

  const later = a.body.slots[a.body.slots.length - 1];
  const resched: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings/{token}/reschedule', summary: 'Move a booking (new slot reserved before the old one is released)', auth: 'public-key', body: S.rescheduleSchema };
  await rec.call(resched, { url: `/v1/public/bookings/${token}/reschedule`, body: { start: later.start, party_size: 3 }, example: 'Restaurant: later time, bigger party' }, 200);

  const cancel: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings/{token}/cancel', summary: 'Cancel a booking (before the cutoff; deposits refunded)', auth: 'public-key', body: S.cancelSchema };
  await rec.call(cancel, { url: `/v1/public/bookings/${token}/cancel`, body: { reason: 'Plans changed' } }, 200);
}
