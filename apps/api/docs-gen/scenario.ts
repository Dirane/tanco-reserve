import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { DateTime as LuxonDateTime } from 'luxon';
import type * as Shared from '@tanco/shared';
import { SimulatedPaymentProvider } from '../src/integrations/payment/simulated-payment.provider';
import { suspendSchema } from '../src/control-plane/control-plane.service';
import { z } from 'zod';
import type { Auth, CallInput, DocRecorder, OpMeta } from './recorder';

/**
 * Ordered walk through the whole API against the seeded demo data. Each call is recorded and becomes
 * an example in apps/api/openapi.json. Later steps use ids returned by earlier ones,
 * so every example is consistent, real data.
 */
export interface Ctx {
  rec: DocRecorder;
  app: INestApplication;
  S: typeof Shared;
  DateTime: typeof LuxonDateTime;
  db: PrismaClient;
}

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const KEY = () => `doc-${Math.random().toString(36).slice(2, 10)}`;
const items = (b: Body): Body[] => (Array.isArray(b) ? b : (b.items ?? b.data ?? []));

let R: DocRecorder;
let Sx: typeof Shared;
let DT: typeof LuxonDateTime;
let DB: PrismaClient;

/** Shorthand: record one call. */
async function call(
  m: Pick<OpMeta, 'method' | 'route' | 'summary'> & Partial<OpMeta>,
  input: CallInput,
  status: number | null,
): Promise<Body> {
  const meta: OpMeta = { tag: m.tag ?? 'Misc', auth: (m.auth ?? 'bearer') as Auth, ...m } as OpMeta;
  const res = await R.call(meta, input, status);
  return (res.body ?? {}) as Body;
}

export async function scenario(ctx: Ctx) {
  R = ctx.rec;
  Sx = ctx.S;
  DT = ctx.DateTime;
  DB = ctx.db;
  await health();
  const tok = await auth();
  await tenantPublic();
  await payments();
  await services();
  await waitlist();
  await adminTenant(tok.manager, tok.owner);
  await adminConfig(tok.manager, tok.owner);
  await adminBookings(tok.manager);
  await adminStaff(tok.manager, tok.owner);
  await universalAdmin(tok.salonOwner, tok.fitness, tok.hotel);
  await platform(tok.salonOwner);
  await onboarding();
  await controlPlane();
  await dev();
}

/* ------------------------------------------------------------------ */

async function health() {
  const t = { tag: 'Health', auth: 'none' as const };
  await call({ ...t, method: 'GET', route: '/health', summary: 'Liveness probe' }, { url: '/health' }, 200);
  await call({ ...t, method: 'GET', route: '/ready', summary: 'Readiness probe (database, integration modes)' }, { url: '/ready' }, 200);
  await call({ ...t, method: 'GET', route: '/openapi.json', summary: 'This API specification (OpenAPI 3.1)' }, { url: '/openapi.json' }, 200);
  await call({ ...t, method: 'GET', route: '/docs', summary: 'Interactive API reference page' }, { url: '/docs' }, 200);
}

async function mfaCode(email: string) {
  const msg = await DB.simMessage.findFirstOrThrow({ where: { to: email, channel: 'email' }, orderBy: { createdAt: 'desc' } });
  return /\b(\d{6})\b/.exec(msg.body)![1]!;
}

async function auth() {
  const t = { tag: 'Auth', auth: 'none' as const };
  const login: OpMeta = { ...t, method: 'POST', route: '/v1/auth/login', summary: 'Sign in with email and password', description: 'Returns a session, or `mfaRequired` + `challengeId` when the account has MFA (code delivered by email; in simulated mode it appears in the Dev Inbox).', body: Sx.loginSchema };
  const manager = (await call(login, { url: '/v1/auth/login', body: { email: 'manager@demo.tanco', password: 'demo1234' }, example: 'Session (no MFA)' }, 200)).accessToken as string;
  const ch = await call(login, { url: '/v1/auth/login', body: { email: 'owner@demo.tanco', password: 'demo1234' }, example: 'MFA required' }, 200);
  await call(login, { url: '/v1/auth/login', body: { email: 'manager@demo.tanco', password: 'wrong-password' }, example: 'Wrong password' }, 401);
  await call(login, { url: '/v1/auth/login', body: { email: 'not-an-email', password: 'x' }, example: 'Invalid input' }, 400);

  const verify: OpMeta = { ...t, method: 'POST', route: '/v1/auth/mfa/verify', summary: 'Complete sign-in with the 6-digit MFA code', body: Sx.mfaVerifySchema };
  await call(verify, { url: '/v1/auth/mfa/verify', body: { challengeId: ch.challengeId, code: '000000' }, example: 'Wrong code' }, 401);
  const owner = (await call(verify, { url: '/v1/auth/mfa/verify', body: { challengeId: ch.challengeId, code: await mfaCode('owner@demo.tanco') }, example: 'Signed in' }, 200)).accessToken as string;

  await call({ tag: 'Auth', method: 'GET', route: '/v1/auth/me', summary: 'Current user and every business membership (tenant switcher)' }, { url: '/v1/auth/me', token: owner, example: 'Multi-business owner' }, 200);
  await call({ tag: 'Auth', method: 'GET', route: '/v1/auth/me', summary: 'Current user and every business membership (tenant switcher)' }, { url: '/v1/auth/me', example: 'No token' }, 401);

  const salonOwner = owner;
  const fitness = (await R.call(login, { url: '/v1/auth/login', body: { email: 'manager@fitness.demo.tanco', password: 'demo1234' }, example: 'Session (no MFA)' }, 200)).body.accessToken as string;
  R.recordings.pop();
  const hotel = (await R.call(login, { url: '/v1/auth/login', body: { email: 'manager@hotel.demo.tanco', password: 'demo1234' }, example: 'Session (no MFA)' }, 200)).body.accessToken as string;
  R.recordings.pop();
  return { manager, owner, salonOwner, fitness, hotel };
}

/* ------------------------------ public: restaurants ------------------------------ */

let bellaDate = '';
async function tenantPublic() {
  const bella = await DB.tenant.findUniqueOrThrow({ where: { slug: 'bella-trattoria' } });
  let d = DT.now().setZone(bella.timeZone).plus({ days: 7 });
  while (d.weekday === 1) d = d.plus({ days: 1 });
  bellaDate = d.toISODate()!;
  const tag = 'Public · Restaurants';
  const catalog: OpMeta = { tag: 'Public · Catalog', method: 'GET', route: '/v1/public/tenants/{slug}/catalog', summary: 'Business profile, booking rules and bookable services', description: '`booking_model` is `TABLE_PARTY` for restaurants and `SERVICES` for every other industry (then `services[]` lists what can be booked).', auth: 'public-key' };
  await call(catalog, { url: '/v1/public/tenants/bella-trattoria/catalog', example: 'Restaurant' }, 200);
  await call(catalog, { url: '/v1/public/tenants/luxe-hair-studio/catalog', example: 'Salon (services, staff, deposit)' }, 200);
  await call(catalog, { url: '/v1/public/tenants/bella-trattoria/catalog', headers: { Origin: 'https://evil.example' }, example: 'Website not allowlisted' }, 403);
  await call(catalog, { url: '/v1/public/tenants/no-such-business/catalog', example: 'Unknown business' }, 404);

  const avail: OpMeta = { tag, method: 'GET', route: '/v1/public/availability', summary: 'Free table times for a date and party size', auth: 'public-key', query: Sx.availabilityQuerySchema };
  const a = await call(avail, { url: '/v1/public/availability', query: { tenant: 'bella-trattoria', date: bellaDate, party_size: 2 } }, 200);
  await call(avail, { url: '/v1/public/availability', query: { tenant: 'bella-trattoria', date: bellaDate, party_size: 12 }, example: 'Party too large for online booking' }, 200);
  await call(avail, { url: '/v1/public/availability', query: { tenant: 'bella-trattoria', date: 'tomorrow', party_size: 2 }, example: 'Invalid date' }, 400);
  const slot = a.slots[Math.floor(a.slots.length / 2)];

  const hold: OpMeta = { tag: 'Public · Holds', method: 'POST', route: '/v1/public/booking-holds', summary: 'Hold inventory for a few minutes (table, appointment, seats, room or rental)', description: 'Restaurant shape `{tenant, start, party_size}` or service shape `{tenant, service_id, …}` (see the service examples). Availability is re-checked atomically; database exclusion constraints make double booking impossible.', auth: 'public-key', body: Sx.createHoldSchema, idempotent: true };
  const key = KEY();
  const h = await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': key }, body: { tenant: 'bella-trattoria', start: slot.start, party_size: 2 }, example: 'Table for 2' }, 201);
  await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': key }, body: { tenant: 'bella-trattoria', start: slot.start, party_size: 2 }, example: 'Retry with the same Idempotency-Key (same response)' }, 201);
  await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': key }, body: { tenant: 'bella-trattoria', start: slot.start, party_size: 3 }, example: 'Same key, different body' }, 422);
  await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': KEY() }, body: { tenant: 'bella-trattoria', start: `${bellaDate}T09:07:00Z`, party_size: 2 }, example: 'Time not offered (with alternatives)' }, 409);

  const holdGet: OpMeta = { tag: 'Public · Holds', method: 'GET', route: '/v1/public/booking-holds/{token}', summary: 'Hold summary (used by the waitlist claim page)', auth: 'public-key' };
  await call(holdGet, { url: `/v1/public/booking-holds/${h.hold_token}` }, 200);

  const book: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings', summary: 'Confirm a hold with customer details', description: 'Returns `CONFIRMED`, `PENDING_PAYMENT` (with `checkout_url`) or `PENDING_APPROVAL`. Service bookings may require `custom_fields` (the service’s intake questions).', auth: 'public-key', body: Sx.confirmBookingSchema, idempotent: true };
  const guest = { name: 'Dana Whitfield', email: 'dana.whitfield@example.com', phone: '+1 312 555 0142', marketing_consent: false, sms_consent: true };
  const b = await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: h.hold_token, guest, note: 'Window seat if possible', policy_accepted: true, consent_version: Sx.CONSENT_VERSION }, example: 'Restaurant booking confirmed' }, 201);
  await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: 'h_unknown_token_0000000000', guest, policy_accepted: true, consent_version: Sx.CONSENT_VERSION }, example: 'Unknown or used hold' }, 404);
  const token = b.manage_token as string;

  const get: OpMeta = { tag: 'Public · Bookings', method: 'GET', route: '/v1/public/bookings/{token}', summary: 'View a booking by its secret manage token', auth: 'public-key' };
  await call(get, { url: `/v1/public/bookings/${token}`, example: 'Restaurant booking' }, 200);
  await call(get, { url: '/v1/public/bookings/not-a-real-token-000000000000', example: 'Unknown token' }, 404);
  await call({ tag: 'Public · Bookings', method: 'GET', route: '/v1/public/bookings/{token}/ics', summary: 'Download the booking as an iCalendar (.ics) file', auth: 'public-key' }, { url: `/v1/public/bookings/${token}/ics` }, 200);

  const later = a.slots[a.slots.length - 1];
  const resched: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings/{token}/reschedule', summary: 'Move a booking (all in one transaction: the original is untouched if the new time is taken)', description: 'Restaurant: `{start, party_size?}`. Services: `{start, duration_minutes?}`, `{session_id}` or `{check_in, check_out}`.', auth: 'public-key', body: Sx.rescheduleSchema };
  await call(resched, { url: `/v1/public/bookings/${token}/reschedule`, body: { start: later.start, party_size: 3 }, example: 'Restaurant: later time, bigger party' }, 200);
  const cancel: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings/{token}/cancel', summary: 'Cancel a booking (before the cutoff; paid deposits refunded)', auth: 'public-key', body: Sx.cancelSchema };
  await call(cancel, { url: `/v1/public/bookings/${token}/cancel`, body: { reason: 'Plans changed' } }, 200);
}

/* ------------------------------ payments ------------------------------ */

async function bookService(slug: string, serviceName: string) {
  const svc = await DB.service.findFirstOrThrow({ where: { name: serviceName, tenant: { slug } } });
  return svc;
}

async function payments() {
  // A salon colour service takes a deposit: hold -> book -> simulated checkout -> signed webhook.
  const svc = await bookService('luxe-hair-studio', 'Colour & highlights');
  const date = await firstSlotDate('luxe-hair-studio', svc.id);
  const av = await raw('GET', `/v1/public/services/${svc.id}/availability`, { tenant: 'luxe-hair-studio', date });
  const h = await raw('POST', '/v1/public/booking-holds', undefined, { tenant: 'luxe-hair-studio', service_id: svc.id, start: av.slots[0].start });
  const b = await raw('POST', '/v1/public/bookings', undefined, { hold_token: h.hold_token, guest: { name: 'Priya Natarajan', email: 'priya@example.com' }, policy_accepted: true, consent_version: Sx.CONSENT_VERSION });
  const sessionId = String(b.checkout_url).split('/').pop()!;

  const t = { tag: 'Payments', auth: 'none' as const, devOnly: true };
  await call({ ...t, method: 'GET', route: '/v1/dev/sim/checkout/{id}', summary: 'Simulated hosted checkout session (Stripe stand-in)' }, { url: `/v1/dev/sim/checkout/${sessionId}` }, 200);
  await call({ ...t, method: 'POST', route: '/v1/dev/sim/checkout/{id}/pay', summary: 'Simulate a successful card payment (emits the signed provider webhook)' }, { url: `/v1/dev/sim/checkout/${sessionId}/pay` }, 200);

  // Second booking to show a decline.
  const h2 = await raw('POST', '/v1/public/booking-holds', undefined, { tenant: 'luxe-hair-studio', service_id: svc.id, start: av.slots[av.slots.length - 1].start });
  const b2 = await raw('POST', '/v1/public/bookings', undefined, { hold_token: h2.hold_token, guest: { name: 'Leo Martins', email: 'leo@example.com' }, policy_accepted: true, consent_version: Sx.CONSENT_VERSION });
  const s2 = String(b2.checkout_url).split('/').pop()!;
  await call({ ...t, method: 'POST', route: '/v1/dev/sim/checkout/{id}/decline', summary: 'Simulate a declined card' }, { url: `/v1/dev/sim/checkout/${s2}/decline` }, 200);

  const wh: OpMeta = { tag: 'Payments', method: 'POST', route: '/v1/webhooks/payments/{provider}', summary: 'Payment provider webhook (signature verified, idempotent, order-independent)', description: '`provider` is `simulated` or `stripe`. The simulated provider signs with `tanco-signature: t=<unix>,v1=<hmac-sha256(secret, "t.body")>`; Stripe uses `Stripe-Signature`.', auth: 'signature' };
  const event = JSON.stringify({ id: 'evt_doc_replay', type: 'checkout.session.completed', sessionId, amountMinor: 0 });
  await call(wh, { url: '/v1/webhooks/payments/simulated', raw: true, body: event, headers: { 'tanco-signature': SimulatedPaymentProvider.sign(event) }, example: 'Duplicate delivery (already applied, acknowledged)' }, 200);
  await call(wh, { url: '/v1/webhooks/payments/simulated', raw: true, body: event, headers: { 'tanco-signature': 't=1,v1=deadbeef' }, example: 'Bad signature' }, 400);
}

/* helpers that call without recording (setup steps) */
async function raw(method: string, url: string, query?: Body, body?: Body, token?: string, headers: Record<string, string> = {}) {
  const request = (await import('supertest')).default;
  let r = request(R.app.getHttpServer())[method.toLowerCase() as 'get'](url);
  if (token) r = r.set('Authorization', `Bearer ${token}`);
  if (method === 'POST' && url.includes('booking')) r = r.set('Idempotency-Key', KEY());
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  if (query) r = r.query(query);
  if (body) r = r.send(body);
  const res = await r;
  if (res.status >= 400) throw new Error(`setup ${method} ${url} -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Body;
}

async function firstSlotDate(slug: string, serviceId: string, extra: Body = {}) {
  for (let i = 2; i < 30; i++) {
    const date = DT.now().plus({ days: i }).toISODate()!;
    const a = await raw('GET', `/v1/public/services/${serviceId}/availability`, { tenant: slug, date, ...extra });
    if (a.slots?.length >= 2) return date;
  }
  throw new Error(`no availability for ${slug}`);
}

/* ------------------------------ public: services ------------------------------ */

let clinicPending = '';
async function services() {
  const tagA = 'Public · Services';
  const salon = await bookService('luxe-hair-studio', "Men's cut");
  const date = await firstSlotDate('luxe-hair-studio', salon.id);
  const availability: OpMeta = { tag: tagA, method: 'GET', route: '/v1/public/services/{id}/availability', summary: 'Appointment or rental start times for a date (TIME_SLOT, RESOURCE_WINDOW)', description: 'Each slot carries `remaining` and a full `quote`. `resource_id` picks a staff member; `duration_minutes` and `quantity` apply to rentals.', auth: 'public-key', query: Sx.serviceAvailabilityQuerySchema };
  const av = await call(availability, { url: `/v1/public/services/${salon.id}/availability`, query: { tenant: 'luxe-hair-studio', date }, example: 'Salon appointment' }, 200);
  const bikes = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'city-bike-rentals' }, model: 'RESOURCE_WINDOW' }, orderBy: { sortOrder: 'asc' } });
  const bikeDate = await firstSlotDate('city-bike-rentals', bikes.id, { duration_minutes: bikes.durationMinutes * 2, quantity: 2 });
  const bav = await call(availability, { url: `/v1/public/services/${bikes.id}/availability`, query: { tenant: 'city-bike-rentals', date: bikeDate, duration_minutes: bikes.durationMinutes * 2, quantity: 2 }, example: 'Bike rental: 2 bikes for 2 hours' }, 200);
  await call(availability, { url: `/v1/public/services/${bikes.id}/availability`, query: { tenant: 'city-bike-rentals', date: bikeDate, duration_minutes: 45 }, example: 'Duration not a whole number of units' }, 200);

  const hold: OpMeta = { tag: 'Public · Holds', method: 'POST', route: '/v1/public/booking-holds', summary: 'Hold inventory for a few minutes (table, appointment, seats, room or rental)', auth: 'public-key', body: Sx.createServiceHoldSchema, idempotent: true };
  const book: OpMeta = { tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings', summary: 'Confirm a hold with customer details', auth: 'public-key', body: Sx.confirmBookingSchema, idempotent: true };
  const consent = { policy_accepted: true, consent_version: Sx.CONSENT_VERSION };

  const sh = await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': KEY() }, body: { tenant: 'luxe-hair-studio', service_id: salon.id, start: av.slots[1].start }, example: 'Salon appointment (any stylist)' }, 201);
  const sb = await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: sh.hold_token, guest: { name: 'Marcus Lee', email: 'marcus.lee@example.com' }, ...consent }, example: 'Salon appointment confirmed' }, 201);
  await call({ tag: 'Public · Bookings', method: 'GET', route: '/v1/public/bookings/{token}', summary: 'View a booking by its secret manage token', auth: 'public-key' }, { url: `/v1/public/bookings/${sb.manage_token}`, example: 'Salon appointment' }, 200);
  await call({ tag: 'Public · Bookings', method: 'POST', route: '/v1/public/bookings/{token}/reschedule', summary: 'Move a booking', auth: 'public-key', body: Sx.serviceRescheduleSchema }, { url: `/v1/public/bookings/${sb.manage_token}/reschedule`, body: { start: av.slots[av.slots.length - 1].start }, example: 'Appointment: new time' }, 200);

  await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': KEY() }, body: { tenant: 'city-bike-rentals', service_id: bikes.id, start: bav.slots[0].start, duration_minutes: bikes.durationMinutes * 2, quantity: 2 }, example: 'Rental: 2 bikes, 2 hours' }, 201);

  // Sessions (fitness class).
  const cls = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'peak-fitness' }, model: 'CAPACITY_SESSION' }, orderBy: { sortOrder: 'asc' } });
  const from = DT.now().plus({ days: 1 }).toISODate()!;
  const to = DT.now().plus({ days: 7 }).toISODate()!;
  const sessions = await call({ tag: tagA, method: 'GET', route: '/v1/public/services/{id}/sessions', summary: 'Scheduled classes/sessions with seats left (CAPACITY_SESSION)', auth: 'public-key', query: Sx.sessionsQuerySchema }, { url: `/v1/public/services/${cls.id}/sessions`, query: { tenant: 'peak-fitness', from, to } }, 200);
  const sess = items(sessions.sessions ?? sessions).find((s: Body) => s.bookable)!;
  const ch = await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': KEY() }, body: { tenant: 'peak-fitness', service_id: cls.id, session_id: sess.id, quantity: 2 }, example: 'Class: 2 seats' }, 201);
  await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: ch.hold_token, guest: { name: 'Hana Sato', email: 'hana.sato@example.com' }, ...consent }, example: 'Class seats confirmed' }, 201);

  // Stays (hotel).
  const room = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'harbor-view-inn' }, model: 'NIGHTLY_STAY' }, orderBy: { sortOrder: 'asc' } });
  const nights = Math.max(2, room.minNights);
  const cal = await call({ tag: tagA, method: 'GET', route: '/v1/public/services/{id}/stay-calendar', summary: 'Rooms left and nightly price per arrival date (NIGHTLY_STAY)', auth: 'public-key', query: Sx.stayCalendarQuerySchema }, { url: `/v1/public/services/${room.id}/stay-calendar`, query: { tenant: 'harbor-view-inn', from: DT.now().plus({ days: 10 }).toISODate()!, days: 14 } }, 200);
  const arrival = (cal.days as Body[]).find((d, i, all) => d.arrival_allowed && all.slice(i, i + nights).every((x) => x.rooms_left > 0))!.date as string;
  const departure = DT.fromISO(arrival).plus({ days: nights }).toISODate()!;
  const stay: OpMeta = { tag: tagA, method: 'GET', route: '/v1/public/services/{id}/stay', summary: 'Check a date range and get the full quote (NIGHTLY_STAY)', auth: 'public-key', query: Sx.stayQuerySchema };
  await call(stay, { url: `/v1/public/services/${room.id}/stay`, query: { tenant: 'harbor-view-inn', check_in: arrival, check_out: departure, quantity: 1 }, example: `${nights} nights` }, 200);
  await call(stay, { url: `/v1/public/services/${room.id}/stay`, query: { tenant: 'harbor-view-inn', check_in: arrival, check_out: arrival, quantity: 1 }, example: 'Check-out not after check-in' }, 200);
  const rh = await call(hold, { url: '/v1/public/booking-holds', headers: { 'Idempotency-Key': KEY() }, body: { tenant: 'harbor-view-inn', service_id: room.id, check_in: arrival, check_out: departure, quantity: 1 }, example: `Hotel room, ${nights} nights` }, 201);
  await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: rh.hold_token, guest: { name: 'Olivia Brandt', email: 'olivia.brandt@example.com' }, note: 'Late arrival around 22:00', ...consent }, example: 'Stay with 20% deposit → checkout' }, 201);

  // Approval + intake fields (medical new-patient exam).
  const exam = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'bright-smile-clinic' }, requiresApproval: true } });
  const edate = await firstSlotDate('bright-smile-clinic', exam.id);
  const eav = await raw('GET', `/v1/public/services/${exam.id}/availability`, { tenant: 'bright-smile-clinic', date: edate });
  const eh = await raw('POST', '/v1/public/booking-holds', undefined, { tenant: 'bright-smile-clinic', service_id: exam.id, start: eav.slots[0].start });
  const fields = (exam.intakeFields as Body[]) ?? [];
  const answers = Object.fromEntries(fields.map((f) => [f.key, f.type === 'checkbox' ? true : f.type === 'select' ? f.options[0] : f.type === 'number' ? 1 : f.type === 'date' ? '1990-04-12' : 'First visit']));
  if (fields.some((f) => f.required)) await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: eh.hold_token, guest: { name: 'Ruth Okafor', email: 'ruth.okafor@example.com' }, custom_fields: {}, ...consent }, example: 'Missing required intake answer' }, 400);
  const eb = await call(book, { url: '/v1/public/bookings', headers: { 'Idempotency-Key': KEY() }, body: { hold_token: eh.hold_token, guest: { name: 'Ruth Okafor', email: 'ruth.okafor@example.com', phone: '+1 415 555 0199' }, custom_fields: answers, ...consent }, example: 'Request that needs approval' }, 201);
  clinicPending = eb.booking?.reference ?? '';
}

/* ------------------------------ waitlist ------------------------------ */

async function waitlist() {
  const t = { tag: 'Public · Waitlist', auth: 'public-key' as const };
  const cls = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'peak-fitness' }, model: 'CAPACITY_SESSION' }, orderBy: { sortOrder: 'asc' } });
  const join: OpMeta = { ...t, method: 'POST', route: '/v1/public/waitlist', summary: 'Join the waitlist; you get an offer link when a spot frees up', body: Sx.waitlistJoinSchema };
  const date = DT.now().plus({ days: 3 }).toISODate()!;
  const w = await call(join, { url: '/v1/public/waitlist', body: { tenant: 'peak-fitness', service_id: cls.id, date, party_size: 1, preferred_from: '17:00', preferred_to: '20:00', guest: { name: 'Noah Kim', email: 'noah.kim@example.com' } }, example: 'Class waitlist' }, 201);
  await call(join, { url: '/v1/public/waitlist', body: { tenant: 'bella-trattoria', date: bellaDate, party_size: 4, preferred_from: '19:00', preferred_to: '21:00', guest: { name: 'Emma Rossi', phone: '+1 312 555 0177' } }, example: 'Restaurant waitlist' }, 201);
  await call(join, { url: '/v1/public/waitlist', body: { tenant: 'peak-fitness', service_id: cls.id, date, party_size: 1, guest: { name: 'No Contact' } }, example: 'Email or phone required' }, 400);
  await call({ ...t, method: 'GET', route: '/v1/public/waitlist/{token}', summary: 'Waitlist entry status (and the live offer, when there is one)' }, { url: `/v1/public/waitlist/${w.token}` }, 200);
  await call({ ...t, method: 'POST', route: '/v1/public/waitlist/{token}/cancel', summary: 'Leave the waitlist' }, { url: `/v1/public/waitlist/${w.token}/cancel` }, 200);

  // Find my booking: same 202 answer whether or not the email has bookings (no enumeration).
  const lookup: OpMeta = {
    tag: 'Public · Bookings',
    auth: 'public-key',
    method: 'POST',
    route: '/v1/public/booking-lookups',
    summary: 'Email the manage link of every upcoming booking under this address (always 202; max one email per booking per hour)',
    body: Sx.bookingLookupSchema,
  };
  await call(lookup, { url: '/v1/public/booking-lookups', body: { tenant: 'luxe-hair-studio', email: 'ana.guest@example.com' }, example: 'Request links' }, 202);
  await call(lookup, { url: '/v1/public/booking-lookups', body: { tenant: 'luxe-hair-studio', email: 'not-an-email' }, example: 'Invalid email' }, 400);
}

/* ------------------------------ admin: tenant (Phase 1) ------------------------------ */

async function adminTenant(tok: string, owner: string) {
  const bellaId = (await DB.tenant.findUniqueOrThrow({ where: { slug: 'bella-trattoria' } })).id;
  const O = { token: owner, headers: { 'X-Tenant-Id': bellaId } };
  const own = { roles: ['OWNER'] };
  const t = { tag: 'Admin · Business', roles: ['OWNER', 'MANAGER'] };
  await call({ ...t, method: 'GET', route: '/v1/admin/tenant', summary: 'Business profile, status and setup checklist', roles: ['OWNER', 'MANAGER', 'HOST'] }, { url: '/v1/admin/tenant', token: tok }, 200);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/tenant', summary: 'Update the business profile', body: Sx.updateTenantSchema }, { url: '/v1/admin/tenant', token: tok, body: { description: 'Family-run trattoria serving handmade pasta since 1998.', phone: '+1 312 555 0100' } }, 200);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/tenant', summary: 'Update the business profile', body: Sx.updateTenantSchema }, { url: '/v1/admin/tenant', token: tok, body: { menuUrl: 'https://bellatrattoria.example/menu', websiteUrl: 'https://bellatrattoria.example', instagram: '@bellatrattoria' }, example: 'Booking page links' }, 200);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/tenant', summary: 'Update the business profile', body: Sx.updateTenantSchema }, { url: '/v1/admin/tenant', token: tok, body: { menuUrl: 'javascript:alert(1)' }, example: 'Unsafe link refused' }, 400);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/tenant', summary: 'Update the business profile', body: Sx.updateTenantSchema }, { url: '/v1/admin/tenant', token: tok, body: { timeZone: 'Mars/Olympus' }, example: 'Unknown time zone' }, 400);
  const w = await call({ ...t, method: 'GET', route: '/v1/admin/widget', summary: 'Embed settings and the copy-paste snippet', ...own }, { url: '/v1/admin/widget', ...O }, 200);
  await call({ ...t, method: 'PUT', route: '/v1/admin/widget', summary: 'Set allowlisted websites, accent colour and logo', body: Sx.widgetSettingsSchema, ...own }, { url: '/v1/admin/widget', ...O, body: { allowedOrigins: [...new Set([...(w.allowedOrigins as string[]), 'https://bellatrattoria.example'])], accentColor: w.accentColor, logoUrl: null } }, 200);
  await call({ ...t, method: 'PUT', route: '/v1/admin/widget', summary: 'Set allowlisted websites, accent colour and logo', body: Sx.widgetSettingsSchema, ...own }, { url: '/v1/admin/widget', ...O, body: { allowedOrigins: ['https://site.example/path'], accentColor: '#0F766E' }, example: 'Origin with a path' }, 400);
  await call({ ...t, method: 'GET', route: '/v1/admin/integrations', summary: 'Integration modes and calendar connection status', ...own }, { url: '/v1/admin/integrations', ...O }, 200);
  await callAny({ ...t, method: 'POST', route: '/v1/admin/integrations/google/connect', summary: 'Start the Google Calendar OAuth flow (CALENDAR_MODE=google)', ...own }, { url: '/v1/admin/integrations/google/connect', ...O, example: 'Calendar in free .ics mode' });
  await callAny({ tag: 'Admin · Business', auth: 'none', method: 'GET', route: '/v1/admin/integrations/google/callback', summary: 'Google OAuth redirect target (validates the signed state)' }, { url: '/v1/admin/integrations/google/callback', query: { state: 'invalid', code: 'x' }, example: 'Invalid state' });
}

/** Record whatever status comes back (outcome depends on configuration or earlier state; never 5xx). */
async function callAny(m: Pick<OpMeta, 'method' | 'route' | 'summary'> & Partial<OpMeta>, input: CallInput) {
  return call(m, input, null);
}

async function adminConfig(tok: string, owner: string) {
  const bellaId = (await DB.tenant.findUniqueOrThrow({ where: { slug: 'bella-trattoria' } })).id;
  const O = { token: owner, headers: { 'X-Tenant-Id': bellaId } };
  const t = { tag: 'Admin · Restaurant setup', roles: ['OWNER', 'MANAGER'] };
  await call({ ...t, method: 'GET', route: '/v1/admin/areas', summary: 'Dining areas' }, { url: '/v1/admin/areas', token: tok }, 200);
  const area = await call({ ...t, method: 'POST', route: '/v1/admin/areas', summary: 'Create an area', body: Sx.areaSchema }, { url: '/v1/admin/areas', token: tok, body: { name: 'Garden', onlineBookable: true, sortOrder: 9 } }, 201);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/areas/{id}', summary: 'Update an area' }, { url: `/v1/admin/areas/${area.id}`, token: tok, body: { onlineBookable: false } }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/tables', summary: 'Tables' }, { url: '/v1/admin/tables', token: tok }, 200);
  const table = await call({ ...t, method: 'POST', route: '/v1/admin/tables', summary: 'Create a table', body: Sx.tableSchema }, { url: '/v1/admin/tables', token: tok, body: { areaId: area.id, name: 'G1', minSeats: 2, maxSeats: 4 } }, 201);
  await call({ ...t, method: 'POST', route: '/v1/admin/tables', summary: 'Create a table', body: Sx.tableSchema }, { url: '/v1/admin/tables', token: tok, body: { areaId: area.id, name: 'G2', minSeats: 6, maxSeats: 2 }, example: 'minSeats > maxSeats' }, 400);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/tables/{id}', summary: 'Update a table' }, { url: `/v1/admin/tables/${table.id}`, token: tok, body: { maxSeats: 5 } }, 200);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/tables/{id}', summary: 'Deactivate a table' }, { url: `/v1/admin/tables/${table.id}`, token: tok }, 204);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/areas/{id}', summary: 'Delete an area (no active tables)' }, { url: `/v1/admin/areas/${area.id}`, token: tok }, 204);
  await call({ ...t, method: 'GET', route: '/v1/admin/availability-rules', summary: 'Opening hours (service periods) and closures' }, { url: '/v1/admin/availability-rules', token: tok }, 200);
  const p = await call({ ...t, method: 'POST', route: '/v1/admin/availability-rules/periods', summary: 'Add opening hours for a weekday', body: Sx.servicePeriodSchema }, { url: '/v1/admin/availability-rules/periods', token: tok, body: { name: 'Brunch', weekday: 7, startTime: '10:00', endTime: '13:30' } }, 201);
  await call({ ...t, method: 'PUT', route: '/v1/admin/availability-rules/periods/{id}', summary: 'Replace one period', body: Sx.servicePeriodSchema }, { url: `/v1/admin/availability-rules/periods/${p.id}`, token: tok, body: { name: 'Brunch', weekday: 7, startTime: '10:30', endTime: '14:00' } }, 200);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/availability-rules/periods/{id}', summary: 'Remove a period' }, { url: `/v1/admin/availability-rules/periods/${p.id}`, token: tok }, 204);
  const c = await call({ ...t, method: 'POST', route: '/v1/admin/availability-rules/closures', summary: 'Close for a date (holiday)', body: Sx.closureSchema }, { url: '/v1/admin/availability-rules/closures', token: tok, body: { date: DT.now().plus({ days: 200 }).toISODate(), reason: 'Staff holiday' } }, 201);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/availability-rules/closures/{id}', summary: 'Reopen a closed date' }, { url: `/v1/admin/availability-rules/closures/${c.id}`, token: tok }, 204);
  const rules = await call({ ...t, method: 'GET', route: '/v1/admin/booking-rules', summary: 'Booking rules (party sizes, notice, turn times, deposits)' }, { url: '/v1/admin/booking-rules', token: tok }, 200);
  const { slotMinutes, maxDaysAhead, minNoticeMinutes, minParty, maxParty, cancelCutoffMinutes, depositFromPartySize, depositPerGuestMinor, currency, turnTimes } = rules;
  await call({ ...t, method: 'PUT', route: '/v1/admin/booking-rules', summary: 'Replace booking rules (revisioned)', body: Sx.bookingRulesSchema }, { url: '/v1/admin/booking-rules', token: tok, body: { slotMinutes, maxDaysAhead, minNoticeMinutes, minParty, maxParty, cancelCutoffMinutes, depositFromPartySize, depositPerGuestMinor, currency, turnTimes } }, 200);
  // Restaurant setup endpoints, shown on the draft tenant (owner of Sushi Kaze).
  await call({ ...t, method: 'POST', route: '/v1/admin/setup/auto-populate', summary: 'Generate areas, tables and default hours from the restaurant template', body: Sx.autoPopulateSchema, roles: ['OWNER'] }, { url: '/v1/admin/setup/auto-populate', ...O, body: { tableCount: 14, style: 'casual' }, example: 'Refused: upcoming bookings exist' }, 422);
  await call({ ...t, method: 'POST', route: '/v1/admin/tenant/go-live', summary: 'Open online booking once the setup checklist is complete', roles: ['OWNER'] }, { url: '/v1/admin/tenant/go-live', ...O, example: 'Already live' }, 200);
}

async function adminBookings(tok: string) {
  const t = { tag: 'Admin · Bookings', roles: ['OWNER', 'MANAGER', 'HOST'] };
  const listMeta = {
    ...t,
    method: 'GET' as const,
    route: '/v1/admin/bookings',
    summary: 'Bookings: one day, or search across dates with cursor pagination',
    description:
      'Without search parameters: one local day (`date`, default today) with a summary. With any of `from`, `to`, `q`, `cursor`, `limit`: search mode, ordered by start then id, `limit` 1–200 (default 50), and `nextCursor` to pass back as `cursor` (null on the last page). `q` matches guest name, email, phone or a reference (TR-XXXXXX).',
  };
  const list = await call(listMeta, { url: '/v1/admin/bookings', token: tok, query: { date: bellaDate }, example: 'One day' }, 200);
  await call(listMeta, { url: '/v1/admin/bookings', token: tok, query: { from: bellaDate, limit: 2 }, example: 'Search with a page size (pass nextCursor back as cursor)' }, 200);
  await call(listMeta, { url: '/v1/admin/bookings', token: tok, query: { q: 'chen', from: bellaDate }, example: 'Text search' }, 200);
  const first = items(list)[0];
  if (first) await call({ ...t, method: 'GET', route: '/v1/admin/bookings/{id}', summary: 'One booking with guest, payments and history' }, { url: `/v1/admin/bookings/${first.id}`, token: tok }, 200);
  const create: OpMeta = { ...t, method: 'POST', route: '/v1/admin/bookings', summary: 'Create a booking as staff (phone, walk-in, or any service model)', description: 'Restaurant shape `{start?, partySize, tableId?, source, guest}` (no start = walk-in now) or service shape `{serviceId, start | sessionId | checkIn+checkOut, quantity, …}`. Staff may override notice and booking window, never conflicts.', body: Sx.adminBookingSchema, idempotent: true };
  const start = DT.fromISO(`${bellaDate}T19:45`, { zone: 'America/Chicago' }).toUTC().toISO();
  const nb = await call(create, { url: '/v1/admin/bookings', token: tok, headers: { 'Idempotency-Key': KEY() }, body: { start, partySize: 4, source: 'PHONE', guest: { name: 'Gwen Park', phone: '+1 312 555 0110' }, note: 'Anniversary' }, example: 'Phone booking' }, 201);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/bookings/{id}', summary: 'Move a booking or edit its note (conflicts re-checked)', body: Sx.adminPatchBookingSchema }, { url: `/v1/admin/bookings/${nb.id}`, token: tok, body: { note: 'Anniversary — bring dessert candle' } }, 200);
  const status: OpMeta = { ...t, method: 'POST', route: '/v1/admin/bookings/{id}/status', summary: 'Change status (seat, check in, complete, no-show, cancel, approve, reject)', body: Sx.statusChangeSchema };
  await call(status, { url: `/v1/admin/bookings/${nb.id}/status`, token: tok, body: { status: 'COMPLETED' }, example: 'Illegal transition' }, 409);
  await call(status, { url: `/v1/admin/bookings/${nb.id}/status`, token: tok, body: { status: 'CANCELLED', reason: 'Guest called to cancel' }, example: 'Cancel' }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/tables/timeline', summary: 'Table × time grid for a day' }, { url: '/v1/admin/tables/timeline', token: tok, query: { date: bellaDate } }, 200);
}

async function adminStaff(tok: string, owner: string) {
  const bellaId = (await DB.tenant.findUniqueOrThrow({ where: { slug: 'bella-trattoria' } })).id;
  const O = { token: owner, headers: { 'X-Tenant-Id': bellaId } };
  const own = { roles: ['OWNER'] };
  const t = { tag: 'Admin · Customers, team & reports', roles: ['OWNER', 'MANAGER'] };
  const g = await call({ ...t, method: 'GET', route: '/v1/admin/guests', summary: 'Customer list with visit history (search with q)' }, { url: '/v1/admin/guests', token: tok, query: { q: 'dana' } }, 200);
  const guest = items(g)[0];
  await call({ ...t, method: 'PATCH', route: '/v1/admin/guests/{id}', summary: 'Staff notes and tags for a customer', body: Sx.guestPatchSchema }, { url: `/v1/admin/guests/${guest.id}`, token: tok, body: { notes: 'Prefers a window table', tags: ['regular'] } }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/guests/{id}/export', summary: 'Export everything held about a customer (GDPR access)' }, { url: `/v1/admin/guests/${guest.id}/export`, token: tok }, 200);
  await call({ ...t, method: 'POST', route: '/v1/admin/guests/{id}/erase', summary: 'Erase a customer’s personal data (OWNER; keeps financial and audit rows)', roles: ['OWNER'] }, { url: `/v1/admin/guests/${guest.id}/erase`, token: tok, example: 'Manager is not allowed' }, 403);
  await call({ ...t, method: 'POST', route: '/v1/admin/guests/{id}/erase', summary: 'Erase a customer’s personal data (OWNER; keeps financial and audit rows)', roles: ['OWNER'] }, { url: `/v1/admin/guests/${guest.id}/erase`, ...O, example: 'Erased' }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/reports/bookings', summary: 'KPIs: bookings, covers, revenue, by day/service/source, cancellation and no-show rates' }, { url: '/v1/admin/reports/bookings', token: tok, query: { from: DT.now().minus({ days: 30 }).toISODate()!, to: DT.now().plus({ days: 30 }).toISODate()! } }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/audit', summary: 'Audit log (actor, action, before/after)', ...own }, { url: '/v1/admin/audit', ...O, query: { limit: 3 } }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/payments', summary: 'Payments and refunds' }, { url: '/v1/admin/payments', token: tok }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/members', summary: 'Team members and roles', roles: ['OWNER', 'MANAGER'] }, { url: '/v1/admin/members', ...O }, 200);
  const inv = await call({ ...t, method: 'POST', route: '/v1/admin/members', summary: 'Invite a member (emails a temporary password they must change)', description: 'Owners invite any role; managers invite managers and hosts only.', body: Sx.inviteMemberSchema, roles: ['OWNER', 'MANAGER'] }, { url: '/v1/admin/members', ...O, body: { email: 'jordan.host@example.com', name: 'Jordan Reyes', role: 'HOST' } }, 201);
  const mid = inv.id ?? inv.membership?.id;
  await call({ ...t, method: 'PATCH', route: '/v1/admin/members/{id}', summary: 'Change a member’s role (never your own; the last owner stays)', description: 'Managers change managers and hosts between those two roles; only owners change or create owners.', roles: ['OWNER', 'MANAGER'], body: Sx.memberRoleSchema }, { url: `/v1/admin/members/${mid}`, ...O, body: { role: 'MANAGER' } }, 200);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/members/{id}', summary: 'Remove a member (not yourself; managers cannot remove owners)', roles: ['OWNER', 'MANAGER'] }, { url: `/v1/admin/members/${mid}`, ...O }, 204);
}

/* ------------------------------ admin: universal ------------------------------ */

async function universalAdmin(owner: string, fitness: string, hotel: string) {
  const salon = await DB.tenant.findUniqueOrThrow({ where: { slug: 'luxe-hair-studio' } });
  const H = { 'X-Tenant-Id': salon.id };
  const t = { tag: 'Admin · Services & resources', roles: ['OWNER', 'MANAGER'] };
  await call({ ...t, method: 'GET', route: '/v1/admin/services', summary: 'Services (add includeInactive=true for archived ones)', roles: ['OWNER', 'MANAGER', 'HOST'] }, { url: '/v1/admin/services', token: owner, headers: H }, 200);
  const svc = await call({ ...t, method: 'POST', route: '/v1/admin/services', summary: 'Create a service (any booking model)', body: Sx.createServiceSchema }, {
    url: '/v1/admin/services', token: owner, headers: H,
    body: { model: 'TIME_SLOT', name: 'Keratin treatment', category: 'Treatments', durationMinutes: 90, bufferAfterMinutes: 15, priceMinor: 18000, currency: 'USD', paymentMode: 'DEPOSIT', depositPercent: 25, taxRateBps: 800, cancelCutoffMinutes: 1440, intakeFields: [{ key: 'hair_length', label: 'Hair length', type: 'select', required: true, options: ['Short', 'Medium', 'Long'] }] },
    example: 'Appointment with deposit and intake question',
  }, 201);
  await call({ ...t, method: 'POST', route: '/v1/admin/services', summary: 'Create a service (any booking model)', body: Sx.createServiceSchema }, { url: '/v1/admin/services', token: owner, headers: H, body: { model: 'TIME_SLOT', name: 'Broken', durationMinutes: 60, paymentMode: 'DEPOSIT' }, example: 'Deposit without an amount' }, 400);
  await call({ ...t, method: 'GET', route: '/v1/admin/services/{id}', summary: 'One service with its resource links', roles: ['OWNER', 'MANAGER', 'HOST'] }, { url: `/v1/admin/services/${svc.id}`, token: owner, headers: H }, 200);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/services/{id}', summary: 'Edit a service (bumps its revision; frozen quotes are unaffected)', body: Sx.patchServiceSchema }, { url: `/v1/admin/services/${svc.id}`, token: owner, headers: H, body: { priceMinor: 19500 } }, 200);

  await call({ ...t, method: 'GET', route: '/v1/admin/resources', summary: 'Staff, rooms, chairs, bays, equipment…', roles: ['OWNER', 'MANAGER', 'HOST'] }, { url: '/v1/admin/resources', token: owner, headers: H }, 200);
  const res = await call({ ...t, method: 'POST', route: '/v1/admin/resources', summary: 'Create a resource', body: Sx.createResourceSchema }, { url: '/v1/admin/resources', token: owner, headers: H, body: { type: 'STAFF', name: 'Imani', description: 'Senior stylist, keratin specialist', color: '#7C3AED' } }, 201);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/resources/{id}', summary: 'Edit or deactivate a resource', body: Sx.patchResourceSchema }, { url: `/v1/admin/resources/${res.id}`, token: owner, headers: H, body: { description: 'Senior stylist' } }, 200);
  await call({ ...t, method: 'PUT', route: '/v1/admin/resources/{id}/hours', summary: 'Set weekly working hours (empty = follows business hours)', body: Sx.resourceHoursSchema }, { url: `/v1/admin/resources/${res.id}/hours`, token: owner, headers: H, body: { hours: [2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '10:00', endTime: '18:00' })) } }, 200);
  await call({ ...t, method: 'PUT', route: '/v1/admin/services/{id}/resources', summary: 'Assign resources to the service’s roles (e.g. provider + room)', body: Sx.serviceLinksSchema }, { url: `/v1/admin/services/${svc.id}/resources`, token: owner, headers: H, body: { links: [{ resourceId: res.id, role: 'primary' }] } }, 200);

  const bt = { tag: 'Admin · Schedules', roles: ['OWNER', 'MANAGER'] };
  const from = DT.now().plus({ days: 40 }).startOf('day');
  const bo = await call({ ...bt, method: 'POST', route: '/v1/admin/blackouts', summary: 'Time off, maintenance or business closure (returns affected bookings to review)', body: Sx.blackoutSchema }, { url: '/v1/admin/blackouts', token: owner, headers: H, body: { resourceId: res.id, startAt: from.toUTC().toISO(), endAt: from.plus({ days: 2 }).toUTC().toISO(), reason: 'Training course' } }, 201);
  await call({ ...bt, method: 'GET', route: '/v1/admin/blackouts', summary: 'Blackouts in a date range', roles: ['OWNER', 'MANAGER', 'HOST'] }, { url: '/v1/admin/blackouts', token: owner, headers: H, query: { from: from.toISODate()!, to: from.plus({ days: 7 }).toISODate()! } }, 200);
  await call({ ...bt, method: 'DELETE', route: '/v1/admin/blackouts/{id}', summary: 'Remove a blackout' }, { url: `/v1/admin/blackouts/${bo.id ?? bo.blackout?.id}`, token: owner, headers: H }, 204);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/services/{id}', summary: 'Archive a service (existing bookings keep it)' }, { url: `/v1/admin/services/${svc.id}`, token: owner, headers: H }, 204);
  await call({ ...t, method: 'DELETE', route: '/v1/admin/resources/{id}', summary: 'Deactivate a resource' }, { url: `/v1/admin/resources/${res.id}`, token: owner, headers: H }, 204);

  // Sessions (fitness manager).
  const cls = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'peak-fitness' }, model: 'CAPACITY_SESSION' }, orderBy: { sortOrder: 'asc' } });
  const sFrom = DT.now().plus({ days: 60 }).toISODate()!;
  await call({ ...bt, method: 'GET', route: '/v1/admin/sessions', summary: 'Sessions in a range with booked seats', roles: ['OWNER', 'MANAGER', 'HOST'] }, { url: '/v1/admin/sessions', token: fitness, query: { from: DT.now().toISODate()!, to: DT.now().plus({ days: 3 }).toISODate()!, serviceId: cls.id } }, 200);
  const one = await call({ ...bt, method: 'POST', route: '/v1/admin/sessions', summary: 'Schedule one session', body: Sx.createSessionSchema }, { url: '/v1/admin/sessions', token: fitness, body: { serviceId: cls.id, startAt: DT.fromISO(`${sFrom}T07:30`, { zone: 'America/Chicago' }).toUTC().toISO(), capacity: 16, note: 'Guest instructor' } }, 201);
  await call({ ...bt, method: 'POST', route: '/v1/admin/sessions/bulk', summary: 'Weekly timetable → independent sessions (conflicts and DST gaps reported)', body: Sx.bulkSessionsSchema }, { url: '/v1/admin/sessions/bulk', token: fitness, body: { serviceId: cls.id, weekdays: [2, 4], startTime: '06:30', from: sFrom, to: DT.fromISO(sFrom).plus({ days: 13 }).toISODate(), capacity: 14 } }, 201);
  await call({ ...bt, method: 'PATCH', route: '/v1/admin/sessions/{id}', summary: 'Change capacity (not below booked seats) or note', body: Sx.patchSessionSchema }, { url: `/v1/admin/sessions/${one.id}`, token: fitness, body: { capacity: 18 } }, 200);
  await call({ ...bt, method: 'POST', route: '/v1/admin/sessions/{id}/cancel', summary: 'Cancel a session: bookings cancelled, refunded and notified', body: Sx.cancelSessionSchema }, { url: `/v1/admin/sessions/${one.id}/cancel`, token: fitness, body: { reason: 'Studio maintenance' } }, 200);

  // Nightly rates (hotel manager).
  const room = await DB.service.findFirstOrThrow({ where: { tenant: { slug: 'harbor-view-inn' }, model: 'NIGHTLY_STAY' }, orderBy: { sortOrder: 'asc' } });
  const rFrom = DT.now().plus({ days: 30 }).toISODate()!;
  await call({ ...bt, method: 'PUT', route: '/v1/admin/services/{id}/rates', summary: 'Set (or clear with null) nightly price overrides', body: Sx.ratesSchema }, { url: `/v1/admin/services/${room.id}/rates`, token: hotel, body: { rates: [{ date: rFrom, priceMinor: 21000 }, { date: DT.fromISO(rFrom).plus({ days: 1 }).toISODate(), priceMinor: null }] } }, 200);
  await call({ ...bt, method: 'GET', route: '/v1/admin/services/{id}/rates', summary: 'Base price and overrides in a range' }, { url: `/v1/admin/services/${room.id}/rates`, token: hotel, query: { from: rFrom, to: DT.fromISO(rFrom).plus({ days: 6 }).toISODate()! } }, 200);

  // Approvals + waitlist (medical clinic, as owner).
  const clinic = await DB.tenant.findUniqueOrThrow({ where: { slug: 'bright-smile-clinic' } });
  const D = { 'X-Tenant-Id': clinic.id };
  const at = { tag: 'Admin · Bookings', roles: ['OWNER', 'MANAGER', 'HOST'] };
  const ap = await call({ ...at, method: 'GET', route: '/v1/admin/approvals', summary: 'Requests waiting for approval' }, { url: '/v1/admin/approvals', token: owner, headers: D }, 200);
  const pending = items(ap)[0];
  if (pending) await call({ ...at, method: 'POST', route: '/v1/admin/bookings/{id}/status', summary: 'Change status (seat, check in, complete, no-show, cancel, approve, reject)', body: Sx.statusChangeSchema }, { url: `/v1/admin/bookings/${pending.id}/status`, token: owner, headers: D, body: { status: 'CONFIRMED' }, example: `Approve a request${clinicPending ? ` (${clinicPending})` : ''}` }, 200);
  const svcBook: OpMeta = { ...at, method: 'POST', route: '/v1/admin/bookings', summary: 'Create a booking as staff (phone, walk-in, or any service model)', body: Sx.adminServiceBookingSchema, idempotent: true };
  const clean = await DB.service.findFirstOrThrow({ where: { tenantId: clinic.id, requiresApproval: false, active: true } });
  const cdate = await firstSlotDate('bright-smile-clinic', clean.id);
  const cav = await raw('GET', `/v1/public/services/${clean.id}/availability`, { tenant: 'bright-smile-clinic', date: cdate });
  await call(svcBook, { url: '/v1/admin/bookings', token: owner, headers: { ...D, 'Idempotency-Key': KEY() }, body: { serviceId: clean.id, start: cav.slots[0].start, source: 'PHONE', guest: { name: 'Victor Hale', phone: '+1 415 555 0123' } }, example: 'Phone booking for an appointment (provider + room)' }, 201);

  const wt = { tag: 'Admin · Waitlist', roles: ['OWNER', 'MANAGER', 'HOST'] };
  const wl = await call({ ...wt, method: 'GET', route: '/v1/admin/waitlist', summary: 'Waitlist entries by status', query: Sx.waitlistAdminQuerySchema }, { url: '/v1/admin/waitlist', token: (await managerToken()), query: { status: 'WAITING' } }, 200);
  const entry = items(wl)[0];
  if (entry) {
    await callAny({ ...wt, method: 'POST', route: '/v1/admin/waitlist/{id}/offer', summary: 'Offer the next free slot to this entry now (creates a time-limited hold)' }, { url: `/v1/admin/waitlist/${entry.id}/offer`, token: await managerToken() });
    await callAny({ ...wt, method: 'POST', route: '/v1/admin/waitlist/{id}/cancel', summary: 'Remove an entry' }, { url: `/v1/admin/waitlist/${entry.id}/cancel`, token: await managerToken() });
  }
}

let mgr = '';
async function managerToken() {
  if (!mgr) mgr = (await raw('POST', '/v1/auth/login', undefined, { email: 'manager@demo.tanco', password: 'demo1234' })).accessToken;
  return mgr;
}

/* ------------------------------ platform: webhooks ------------------------------ */

async function platform(owner: string) {
  const salon = await DB.tenant.findUniqueOrThrow({ where: { slug: 'luxe-hair-studio' } });
  const H = { 'X-Tenant-Id': salon.id };
  const t = { tag: 'Admin · Webhooks', roles: ['OWNER', 'MANAGER'] };
  await call({ ...t, method: 'GET', route: '/v1/admin/webhook-event-types', summary: 'Event types you can subscribe to' }, { url: '/v1/admin/webhook-event-types', token: owner, headers: H }, 200);
  const ep = await call({ ...t, method: 'POST', route: '/v1/admin/webhook-endpoints', summary: 'Register an endpoint (the signing secret is returned only once)', body: Sx.createWebhookEndpointSchema }, { url: '/v1/admin/webhook-endpoints', token: owner, headers: H, body: { url: 'http://localhost:3001/v1/dev/webhook-sink', description: 'CRM sync', events: ['reservation.confirmed.v1', 'reservation.cancelled.v1'] } }, 201);
  await call({ ...t, method: 'POST', route: '/v1/admin/webhook-endpoints', summary: 'Register an endpoint (the signing secret is returned only once)', body: Sx.createWebhookEndpointSchema }, { url: '/v1/admin/webhook-endpoints', token: owner, headers: H, body: { url: 'ftp://files.example', events: ['*'] }, example: 'Refused by the URL guard (not http/https)' }, 422);
  const id = ep.id ?? ep.endpoint?.id;
  await call({ ...t, method: 'GET', route: '/v1/admin/webhook-endpoints', summary: 'Endpoints (secrets never shown again)' }, { url: '/v1/admin/webhook-endpoints', token: owner, headers: H }, 200);
  await call({ ...t, method: 'GET', route: '/v1/admin/webhook-endpoints/{id}', summary: 'One endpoint with delivery stats' }, { url: `/v1/admin/webhook-endpoints/${id}`, token: owner, headers: H }, 200);
  await call({ ...t, method: 'PATCH', route: '/v1/admin/webhook-endpoints/{id}', summary: 'Change URL, events or pause it', body: Sx.patchWebhookEndpointSchema }, { url: `/v1/admin/webhook-endpoints/${id}`, token: owner, headers: H, body: { events: ['*'] } }, 200);
  await call({ ...t, method: 'POST', route: '/v1/admin/webhook-endpoints/{id}/rotate-secret', summary: 'Rotate the signing secret (new one returned once)' }, { url: `/v1/admin/webhook-endpoints/${id}/rotate-secret`, token: owner, headers: H }, 200);
  await callAny({ ...t, method: 'POST', route: '/v1/admin/webhook-endpoints/{id}/test', summary: 'Send a signed webhook.test.v1 event' }, { url: `/v1/admin/webhook-endpoints/${id}/test`, token: owner, headers: H } as CallInput);
  const del = await call({ ...t, method: 'GET', route: '/v1/admin/webhook-endpoints/{id}/deliveries', summary: 'Delivery log (cursor pagination)' }, { url: `/v1/admin/webhook-endpoints/${id}/deliveries`, token: owner, headers: H }, 200);
  const d = items(del)[0];
  if (d) {
    await call({ ...t, method: 'GET', route: '/v1/admin/webhook-deliveries/{id}', summary: 'One delivery with payload and last response' }, { url: `/v1/admin/webhook-deliveries/${d.id}`, token: owner, headers: H }, 200);
    await callAny({ ...t, method: 'POST', route: '/v1/admin/webhook-deliveries/{id}/replay', summary: 'Re-send a delivery' }, { url: `/v1/admin/webhook-deliveries/${d.id}/replay`, token: owner, headers: H } as CallInput);
  }
  await call({ ...t, method: 'DELETE', route: '/v1/admin/webhook-endpoints/{id}', summary: 'Delete an endpoint' }, { url: `/v1/admin/webhook-endpoints/${id}`, token: owner, headers: H }, 204);
}

/* ------------------------------ onboarding ------------------------------ */

async function onboarding() {
  const t = { tag: 'Onboarding', auth: 'none' as const };
  const signup: OpMeta = { ...t, method: 'POST', route: '/v1/auth/signup', summary: 'Create a business (DRAFT) and its owner account', body: Sx.signupSchema };
  const s = await call(signup, { url: '/v1/auth/signup', body: { businessName: 'Northside Physio', industry: 'medical', timeZone: 'America/Denver', currency: 'USD', ownerName: 'Avery Collins', email: 'avery@northsidephysio.example', password: 'a-long-passphrase-42' } }, 201);
  await call(signup, { url: '/v1/auth/signup', body: { businessName: 'Again', industry: 'medical', timeZone: 'America/Denver', currency: 'USD', ownerName: 'X', email: 'avery@northsidephysio.example', password: 'a-long-passphrase-42' }, example: 'Email already registered' }, 422);
  await call(signup, { url: '/v1/auth/signup', body: { businessName: 'Weak Pw Clinic', industry: 'medical', timeZone: 'America/Denver', currency: 'USD', ownerName: 'Sam Lee', email: 'sam@weakpw.example', password: 'password1234567' }, example: 'Password fails the policy (common password)' }, 400);
  const tok = s.accessToken as string;
  const a = { tag: 'Onboarding', roles: ['OWNER', 'MANAGER'] };
  await call({ ...a, method: 'GET', route: '/v1/admin/industry-templates', summary: 'Industry templates (services, resources, hours, rules)' }, { url: '/v1/admin/industry-templates', token: tok }, 200);
  await call({ ...a, method: 'POST', route: '/v1/admin/setup/industry', summary: 'Apply an industry template to a new (DRAFT) business', body: Sx.industrySetupSchema }, { url: '/v1/admin/setup/industry', token: tok, body: { template: 'medical' } }, 201);
  await call({ ...a, method: 'POST', route: '/v1/admin/setup/industry', summary: 'Apply an industry template to a new (DRAFT) business', body: Sx.industrySetupSchema }, { url: '/v1/admin/setup/industry', token: tok, body: { template: 'medical' }, example: 'Already set up' }, 422);
  // Going live needs a paid plan: price check, hosted checkout, signed provider webhook (simulated Pay button here).
  await call({ tag: 'Admin · Business', roles: ['OWNER'], method: 'POST', route: '/v1/admin/tenant/go-live', summary: 'Open online booking once the setup checklist is complete' }, { url: '/v1/admin/tenant/go-live', token: tok, example: 'No paid plan yet' }, 422);
  const physioPlans = (await raw('GET', '/v1/billing/plans', { industry: 'medical' })).plans as { id: string; name: string }[];
  const physioPlan = physioPlans.find((p) => p.name === 'Core') ?? physioPlans[0]!;
  await call(quoteOp(), { url: '/v1/admin/billing/quote', token: tok, body: { planId: physioPlan.id, months: 12 }, example: '12 months (first subscription: free days on top)' }, 200);
  const co = await call(checkoutOp(), { url: '/v1/admin/billing/checkout', token: tok, body: { planId: physioPlan.id, months: 12, returnTo: 'setup' }, example: 'Pay for 12 months' }, 201);
  await raw('POST', `/v1/dev/sim/checkout/${String(co.checkoutUrl).split('/').pop()}/pay`);
  await call(checkoutGetOp(), { url: `/v1/admin/billing/checkouts/${co.id}`, token: tok, example: 'Paid (the plan has started)' }, 200);
  await call({ tag: 'Admin · Business', roles: ['OWNER', 'MANAGER'], method: 'POST', route: '/v1/admin/tenant/go-live', summary: 'Open online booking once the setup checklist is complete' }, { url: '/v1/admin/tenant/go-live', token: tok, example: 'Service business goes live' }, 200);
  const pw: OpMeta = { tag: 'Auth', method: 'POST', route: '/v1/auth/password', summary: 'Change your password (revokes older sessions, returns a fresh one)', body: Sx.passwordChangeSchema };
  await call(pw, { url: '/v1/auth/password', token: tok, body: { currentPassword: 'wrong', newPassword: 'another-long-pass-7' }, example: 'Wrong current password' }, 422);
  const np = await call(pw, { url: '/v1/auth/password', token: tok, body: { currentPassword: 'a-long-passphrase-42', newPassword: 'another-long-pass-7' }, example: 'Changed' }, 200);
  // Your account (any signed-in user, business staff or Tanco staff).
  const acc = { tag: 'Auth' };
  await call({ ...acc, method: 'GET', route: '/v1/auth/account', summary: 'Your account: profile, two-step sign-in, last sign-in, businesses and roles' } as OpMeta, { url: '/v1/auth/account', token: np.accessToken }, 200);
  const upd = await call({ ...acc, method: 'PATCH', route: '/v1/auth/account', summary: 'Change your name (returns a fresh session)', body: Sx.accountUpdateSchema } as OpMeta, { url: '/v1/auth/account', token: np.accessToken, body: { name: 'Avery J. Collins' } }, 200);
  const out = await call({ ...acc, method: 'POST', route: '/v1/auth/sessions/sign-out-others', summary: 'Sign out every other device (this one gets a fresh session)' } as OpMeta, { url: '/v1/auth/sessions/sign-out-others', token: upd.accessToken }, 200);
  await call({ tag: 'Auth', method: 'POST', route: '/v1/auth/logout', summary: 'Sign out (client drops the token)' }, { url: '/v1/auth/logout', token: out.accessToken }, 204);
}

/* ------------------------------ platform control plane ------------------------------ */

async function controlPlane() {
  const login = await raw('POST', '/v1/auth/login', undefined, { email: 'admin@tanco.demo', password: 'demo1234' });
  const ses = await raw('POST', '/v1/auth/mfa/verify', undefined, { challengeId: login.challengeId, code: await mfaCode('admin@tanco.demo') });
  const tok = ses.accessToken as string;
  const t = { tag: 'Platform (Tanco operators)', roles: ['PLATFORM_ADMIN'] };
  const priv = (p: string) => `Tanco staff with MFA and the \`${p}\` privilege.`;
  const note = 'Tanco staff only (platform access + MFA) with the `tenants.view` privilege. Cross-tenant by design, counts only (no customer data); every write is recorded in the business\'s own audit log and the platform activity log.';
  await call({ ...t, method: 'GET', route: '/v1/platform/overview', summary: 'Platform totals (businesses by status and industry, recent bookings)', description: note }, { url: '/v1/platform/overview', token: tok }, 200);
  await call({ ...t, method: 'GET', route: '/v1/platform/tenants', summary: 'All businesses (search, status filter, cursor pagination)', description: note }, { url: '/v1/platform/tenants', token: tok, query: { limit: 3 } }, 200);
  const sushi = await DB.tenant.findUniqueOrThrow({ where: { slug: 'sushi-kaze' } });
  await call({ ...t, method: 'GET', route: '/v1/platform/tenants/{id}', summary: 'One business: team, status, platform actions' }, { url: `/v1/platform/tenants/${sushi.id}`, token: tok }, 200);
  const suspend: OpMeta = { ...t, method: 'POST', route: '/v1/platform/tenants/{id}/suspend', summary: 'Suspend a business (public API answers 403 TENANT_DISABLED)', description: 'Staff can still sign in and see the reason; only the platform can reactivate.', body: suspendSchema } as OpMeta;
  await call(suspend, { url: `/v1/platform/tenants/${sushi.id}/suspend`, token: tok, body: { reason: 'Payment dispute under review' } }, 200);
  await call({ ...t, method: 'POST', route: '/v1/platform/tenants/{id}/reactivate', summary: 'Lift a suspension (restores the previous status)' } as OpMeta, { url: `/v1/platform/tenants/${sushi.id}/reactivate`, token: tok }, 200);
  const owner = (await raw('POST', '/v1/auth/login', undefined, { email: 'manager@demo.tanco', password: 'demo1234' })).accessToken;
  await call({ ...t, method: 'GET', route: '/v1/platform/tenants', summary: 'All businesses (search, status filter, cursor pagination)' }, { url: '/v1/platform/tenants', token: owner, example: 'A business user is refused' }, 403);

  // Staff management (privileges: tenants.view, tenants.suspend, staff.manage, activity.view).
  await call({ ...t, method: 'GET', route: '/v1/platform/staff', summary: 'Tanco staff with their privileges and access level', description: priv('staff.manage') }, { url: '/v1/platform/staff', token: tok }, 200);
  const create: OpMeta = { ...t, method: 'POST', route: '/v1/platform/staff', summary: 'Give someone platform access (new people get a temporary password by email; two-step sign-in is always on)', description: `${priv('staff.manage')} Privileges are normalised: \`tenants.suspend\` adds \`tenants.view\`.`, body: Sx.platformStaffCreateSchema } as OpMeta;
  const added = await call(create, { url: '/v1/platform/staff', token: tok, body: { email: 'ops.lead@tanco.example', name: 'Ops Lead', permissions: ['tenants.suspend', 'activity.view'] } }, 201);
  await call(create, { url: '/v1/platform/staff', token: tok, body: { email: 'ops.lead@tanco.example', name: 'Ops Lead', permissions: ['tenants.view'] }, example: 'Already has platform access' }, 422);
  const update: OpMeta = { ...t, method: 'PATCH', route: '/v1/platform/staff/{id}', summary: 'Rename a staff member or change their privileges (applies on their next request)', description: `${priv('staff.manage')} You can't change your own privileges, and at least one person keeps \`staff.manage\`.`, body: Sx.platformStaffUpdateSchema } as OpMeta;
  await call(update, { url: `/v1/platform/staff/${added.id}`, token: tok, body: { permissions: ['tenants.view'] } }, 200);
  const me = await DB.user.findUniqueOrThrow({ where: { email: 'admin@tanco.demo' } });
  await call(update, { url: `/v1/platform/staff/${me.id}`, token: tok, body: { permissions: ['tenants.view'] }, example: 'Changing your own access is refused' }, 422);
  await call({ ...t, method: 'DELETE', route: '/v1/platform/staff/{id}', summary: 'Remove platform access (business memberships are kept)', description: priv('staff.manage') } as OpMeta, { url: `/v1/platform/staff/${added.id}`, token: tok }, 204);
  await call({ ...t, method: 'GET', route: '/v1/platform/activity', summary: 'Platform activity log: staff changes and suspensions, newest first (cursor pagination)', description: priv('activity.view') } as OpMeta, { url: '/v1/platform/activity', token: tok, query: { limit: 5 } }, 200);
  const sup = await raw('POST', '/v1/auth/login', undefined, { email: 'support@tanco.demo', password: 'demo1234' });
  const supTok = (await raw('POST', '/v1/auth/mfa/verify', undefined, { challengeId: sup.challengeId, code: await mfaCode('support@tanco.demo') })).accessToken as string;
  await call(suspend, { url: `/v1/platform/tenants/${sushi.id}/suspend`, token: supTok, body: { reason: 'Payment dispute under review' }, example: 'Support level lacks tenants.suspend' }, 403);
  await administration(tok, supTok);
  await billing(tok, supTok);
}

/** Helping businesses, payment reminders, plan actions, reports and exports (platform console). */
async function administration(admin: string, support: string) {
  const t = { tag: 'Platform (Tanco operators)', roles: ['PLATFORM_ADMIN'] };
  const priv = (p: string) => `Tanco staff with MFA and the \`${p}\` privilege. Recorded in the business's audit log and the platform activity log.`;
  const bella = await DB.tenant.findUniqueOrThrow({ where: { slug: 'bella-trattoria' } });
  const sushi = await DB.tenant.findUniqueOrThrow({ where: { slug: 'sushi-kaze' } });
  await call({ ...t, method: 'GET', route: '/v1/platform/tenants', summary: 'All businesses (search, status filter, cursor pagination)' } as OpMeta, { url: '/v1/platform/tenants', token: admin, query: { plan: 'none', industry: 'restaurant' }, example: 'Restaurants without a plan' }, 200);
  const manager = await DB.user.findUniqueOrThrow({ where: { email: 'manager@demo.tanco' } });
  const reset: OpMeta = { ...t, method: 'POST', route: '/v1/platform/tenants/{id}/members/{userId}/reset-password', summary: "Reset a business admin's password (owner or manager)", description: `${priv('tenants.support')} A temporary password is emailed to that person only (never returned); their sessions are signed out and they choose a new password at the next sign-in. Hosts and Tanco staff accounts are refused.` } as OpMeta;
  await call(reset, { url: `/v1/platform/tenants/${bella.id}/members/${manager.id}/reset-password`, token: support }, 200);
  const host = await DB.user.findUniqueOrThrow({ where: { email: 'host@demo.tanco' } });
  await call(reset, { url: `/v1/platform/tenants/${bella.id}/members/${host.id}/reset-password`, token: support, example: 'Hosts are refused' }, 422);
  await call({ ...t, method: 'POST', route: '/v1/platform/tenants/{id}/notes', summary: 'Internal note about a business (never shown to the business)', description: 'Tanco staff with MFA and the `tenants.support` privilege.', body: Sx.platformNoteSchema } as OpMeta, { url: `/v1/platform/tenants/${bella.id}/notes`, token: support, body: { body: 'Called the owner about moving to a 12-month period.' } }, 201);
  const rem: OpMeta = { ...t, method: 'POST', route: '/v1/platform/billing/reminders', summary: 'Email payment reminders to the owners of one or many businesses', description: `${priv('billing.manage')} The reminder is picked from each plan: finish paying to go live, renewal coming up, plan ending, plan ended. Businesses reminded in the last 24 hours are skipped unless \`force\` is set.`, body: Sx.sendRemindersSchema } as OpMeta;
  const pv: OpMeta = { ...t, method: 'POST', route: '/v1/platform/billing/reminders/preview', summary: 'Preview payment reminders: the editable message per reminder, its placeholders and a filled-in example', description: `${priv('billing.manage')} Nothing is sent.`, body: Sx.previewRemindersSchema } as OpMeta;
  await call(pv, { url: '/v1/platform/billing/reminders/preview', token: admin, body: { tenantIds: [sushi.id, bella.id] } }, 200);
  await call(rem, { url: '/v1/platform/billing/reminders', token: admin, body: { tenantIds: [sushi.id, bella.id] } }, 200);
  await call(rem, { url: '/v1/platform/billing/reminders', token: admin, body: { tenantIds: [sushi.id], force: true, templates: { no_plan: { subject: 'Last step for {business}', body: 'Choose your plan to start taking bookings.' } } }, example: 'With an edited message' }, 200);
  await call(rem, { url: '/v1/platform/billing/reminders', token: admin, body: { tenantIds: [sushi.id], templates: { no_plan: { subject: 'Hi', body: 'Your {plan}' } } }, example: 'Unknown placeholder' }, 400);
  await call(rem, { url: '/v1/platform/billing/reminders', token: support, body: { tenantIds: [sushi.id] }, example: 'Support level lacks billing.manage' }, 403);
  await call({ ...t, method: 'POST', route: '/v1/platform/tenants/{id}/subscription/extend', summary: 'Add free days to the running plan (no charge)', description: priv('billing.manage'), body: Sx.extendSubscriptionSchema } as OpMeta, { url: `/v1/platform/tenants/${bella.id}/subscription/extend`, token: admin, body: { days: 7, reason: 'Booking page outage on 2 Dec' } }, 200);
  await call({ ...t, method: 'POST', route: '/v1/platform/tenants/{id}/subscription/cancel', summary: 'End the plan at the end of the paid period (nothing more is charged)', description: priv('billing.manage'), body: Sx.subscriptionReasonSchema } as OpMeta, { url: `/v1/platform/tenants/${bella.id}/subscription/cancel`, token: admin, body: { reason: 'Owner asked by phone' } }, 200);
  await call({ ...t, method: 'POST', route: '/v1/platform/tenants/{id}/subscription/resume', summary: 'Undo an end-of-period cancellation', description: priv('billing.manage'), body: Sx.subscriptionReasonSchema } as OpMeta, { url: `/v1/platform/tenants/${bella.id}/subscription/resume`, token: admin, body: { reason: 'Owner changed their mind' } }, 200);
  const rep: OpMeta = { ...t, method: 'GET', route: '/v1/platform/reports', summary: 'Revenue, sign-ups and bookings for a date range (by month, plan and business type)', description: 'Tanco staff with MFA and the `reports.view` privilege. Default: the last 12 months. Filters (business type, plan, business status) apply to every figure. Counts and amounts only.', query: Sx.platformRangeSchema } as OpMeta;
  await call(rep, { url: '/v1/platform/reports', token: admin }, 200);
  await call(rep, { url: '/v1/platform/reports', token: admin, query: { industry: 'restaurant', status: 'LIVE' }, example: 'Live restaurants only' }, 200);
  const exp = (route: string, summary: string, p: string) => ({ ...t, method: 'GET', route, summary, description: `Tanco staff with MFA and the \`${p}\` privilege. CSV (spreadsheet-safe: no cell is read as a formula). Business data and counts only, never customer details.` }) as OpMeta;
  await call(exp('/v1/platform/exports/businesses.csv', 'Export every business with its plan (CSV)', 'reports.view'), { url: '/v1/platform/exports/businesses.csv', token: admin }, 200);
  await call(exp('/v1/platform/exports/bills.csv', 'Export paid bills in a date range (CSV)', 'reports.view'), { url: '/v1/platform/exports/bills.csv', token: admin, query: { from: '2026-01-01' } }, 200);
  await call(exp('/v1/platform/exports/activity.csv', 'Export the platform activity log in a date range (CSV)', 'activity.view'), { url: '/v1/platform/exports/activity.csv', token: admin }, 200);
}

/* ------------------------------ subscriptions ------------------------------ */

const FLAT = 'One flat price per plan: no booking fees, no per-guest fees, nothing added on top.';
const quoteOp = () =>
  ({ tag: 'Admin · Billing', roles: ['OWNER'], method: 'POST', route: '/v1/admin/billing/quote', summary: 'Price for a plan and billing period (and code): exactly what the checkout will charge', description: `${FLAT} Longer periods carry the period discount; a first subscription gets the plan's free days on top of the first period.`, body: Sx.checkoutSchema }) as OpMeta;
const checkoutOp = () =>
  ({
    tag: 'Admin · Billing',
    roles: ['OWNER'],
    method: 'POST',
    route: '/v1/admin/billing/checkout',
    summary: "Pay for a plan and billing period: returns the payment provider's hosted checkout page",
    description: `${FLAT} Every amount is worked out by the server from the plan, period and code. The plan starts only when the provider's signed webhook confirms the payment (POST /v1/webhooks/payments/{provider}) and the paid amount matches; returning to the success page grants nothing. \`returnTo\` (setup | billing) picks where the provider sends the owner back. The same open request is reused for 30 minutes. A 100% discount needs no payment (status PAID at once).`,
    body: Sx.checkoutSchema,
  }) as OpMeta;
const checkoutGetOp = () => ({ tag: 'Admin · Billing', roles: ['OWNER'], method: 'GET', route: '/v1/admin/billing/checkouts/{id}', summary: 'Payment status (the return page polls this until the webhook has arrived)' }) as OpMeta;

async function billing(admin: string, support: string) {
  const flat = FLAT;
  // Public price list (website pricing section).
  const pub: OpMeta = { tag: 'Billing', auth: 'none', method: 'GET', route: '/v1/billing/plans', summary: 'Public price list: the plans a business type can choose, and the billing periods on offer', description: `${flat} A business type with plans of its own sees only those; otherwise the plans for all business types.`, query: Sx.publicPlansQuerySchema } as OpMeta;
  await call(pub, { url: '/v1/billing/plans', example: 'Default plans' }, 200);
  await call(pub, { url: '/v1/billing/plans', query: { industry: 'medical' }, example: 'For one business type' }, 200);

  // The business's own plan (owners only).
  const login = await raw('POST', '/v1/auth/login', undefined, { email: 'sushi.owner@demo.tanco', password: 'demo1234' });
  const owner = (login.challengeId ? (await raw('POST', '/v1/auth/mfa/verify', undefined, { challengeId: login.challengeId, code: await mfaCode('sushi.owner@demo.tanco') })).accessToken : login.accessToken) as string;
  const b = { tag: 'Admin · Billing', roles: ['OWNER'] };
  await call({ ...b, method: 'GET', route: '/v1/admin/billing', summary: 'Current plan, plans and billing periods this business can choose, and bills', description: flat } as OpMeta, { url: '/v1/admin/billing', token: owner }, 200);
  const plans = (await raw('GET', '/v1/billing/plans')).plans as { id: string; name: string }[];
  const core = plans.find((p) => p.name === 'Core') ?? plans[0]!;
  const pro = plans.find((p) => p.name === 'Pro') ?? plans[plans.length - 1]!;
  const preview: OpMeta = { ...b, method: 'POST', route: '/v1/admin/billing/promo-preview', summary: 'Check a promotion code against a plan (nothing is changed)', body: Sx.promoCodeSchema } as OpMeta;
  await call(preview, { url: '/v1/admin/billing/promo-preview', token: owner, body: { code: 'WELCOME20', planId: core.id } }, 200);
  await call(preview, { url: '/v1/admin/billing/promo-preview', token: owner, body: { code: 'NOSUCHCODE', planId: core.id }, example: 'Unknown code' }, 400);
  await call(quoteOp(), { url: '/v1/admin/billing/quote', token: owner, body: { planId: core.id, months: 3, promoCode: 'WELCOME20' }, example: '3 months with a promotion code' }, 200);
  await call(quoteOp(), { url: '/v1/admin/billing/quote', token: owner, body: { planId: core.id, months: 2 }, example: 'Period not offered' }, 400);
  const choose: OpMeta = { ...b, method: 'POST', route: '/v1/admin/billing/subscription', summary: 'Switch plan (or keep a plan you were cancelling)', description: `${flat} Applies at once; the new price starts with the next renewal (no part-period charges). Starting a plan goes through checkout.`, body: Sx.choosePlanSchema } as OpMeta;
  await call(choose, { url: '/v1/admin/billing/subscription', token: owner, body: { planId: core.id }, example: 'No plan yet: pay through checkout' }, 422);
  const co = await call(checkoutOp(), { url: '/v1/admin/billing/checkout', token: owner, body: { planId: core.id, months: 3, promoCode: 'WELCOME20', returnTo: 'billing' }, example: '3 months with a code' }, 201);
  await call(checkoutGetOp(), { url: `/v1/admin/billing/checkouts/${co.id}`, token: owner, example: 'Waiting for payment' }, 200);
  await raw('POST', `/v1/dev/sim/checkout/${String(co.checkoutUrl).split('/').pop()}/pay`);
  await call(checkoutGetOp(), { url: `/v1/admin/billing/checkouts/${co.id}`, token: owner, example: 'Paid' }, 200);
  await call(choose, { url: '/v1/admin/billing/subscription', token: owner, body: { planId: pro.id }, example: 'Switch plan' }, 200);
  await call(choose, { url: '/v1/admin/billing/subscription', token: owner, body: { planId: pro.id }, example: 'Already on this plan' }, 422);
  await call({ ...b, method: 'POST', route: '/v1/admin/billing/promo', summary: 'Add a promotion code to the current plan (each code once per business)', body: z.object({ code: z.string() }) } as OpMeta, { url: '/v1/admin/billing/promo', token: owner, body: { code: 'WELCOME20' }, example: 'Code already used' }, 400);
  await call({ ...b, method: 'POST', route: '/v1/admin/billing/cancel', summary: 'Cancel: the plan keeps working until the end of the paid period, then nothing more is charged' } as OpMeta, { url: '/v1/admin/billing/cancel', token: owner }, 200);
  await call({ ...b, method: 'POST', route: '/v1/admin/billing/resume', summary: 'Undo a cancellation before the period ends' } as OpMeta, { url: '/v1/admin/billing/resume', token: owner }, 200);
  const manager = (await raw('POST', '/v1/auth/login', undefined, { email: 'sushi.manager@demo.tanco', password: 'demo1234' })).accessToken as string;
  await call({ ...b, method: 'GET', route: '/v1/admin/billing', summary: 'Current plan, the plans this business can choose, and bills' } as OpMeta, { url: '/v1/admin/billing', token: manager, example: 'Managers are refused' }, 403);

  // Tanco staff: plans, prices, promotions (billing.manage).
  const t = { tag: 'Platform (Tanco operators)', roles: ['PLATFORM_ADMIN'] };
  const priv = 'Tanco staff with MFA and the `billing.manage` privilege. Every change is written to the platform activity log.';
  await call({ ...t, method: 'GET', route: '/v1/platform/billing', summary: 'Billing overview: monthly revenue, subscribers per plan, every plan and promotion', description: priv } as OpMeta, { url: '/v1/platform/billing', token: admin }, 200);
  await call({ ...t, method: 'GET', route: '/v1/platform/billing', summary: 'Billing overview: monthly revenue, subscribers per plan, every plan and promotion' } as OpMeta, { url: '/v1/platform/billing', token: support, example: 'Support level lacks billing.manage' }, 403);
  await call({ ...t, method: 'GET', route: '/v1/platform/billing/subscriptions', summary: 'Business subscriptions, soonest renewal first (filters: status, plan, business name; page-based)', description: `${priv} Returns page, pageSize and total.`, query: Sx.platformSubscriptionsQuerySchema } as OpMeta, { url: '/v1/platform/billing/subscriptions', token: admin, query: { status: 'ACTIVE', page: 1, pageSize: 25 } }, 200);
  const createPlan: OpMeta = { ...t, method: 'POST', route: '/v1/platform/billing/plans', summary: 'Add a plan, for every business type or for one (its own plans replace the defaults for that type)', description: priv, body: Sx.planCreateSchema } as OpMeta;
  const clinic = await call(createPlan, { url: '/v1/platform/billing/plans', token: admin, body: { name: 'Clinic', industry: 'medical', priceMinor: 7500, trialDays: 30, features: ['Online booking', 'Approvals', 'Reminders'], active: false } }, 201);
  await call({ ...t, method: 'PATCH', route: '/v1/platform/billing/plans/{id}', summary: 'Change a plan (price, trial, features, shown or hidden)', description: `${priv} Businesses already on the plan keep the price they chose it at.`, body: Sx.planUpdateSchema } as OpMeta, { url: `/v1/platform/billing/plans/${clinic.id}`, token: admin, body: { priceMinor: 6900 } }, 200);
  const del: OpMeta = { ...t, method: 'DELETE', route: '/v1/platform/billing/plans/{id}', summary: 'Delete a plan nobody has used (otherwise hide it)', description: priv } as OpMeta;
  await call(del, { url: `/v1/platform/billing/plans/${core.id}`, token: admin, example: 'Plan in use' }, 422);
  await call(del, { url: `/v1/platform/billing/plans/${clinic.id}`, token: admin }, 204);
  const termsOp: OpMeta = { ...t, method: 'PUT', route: '/v1/platform/billing/terms', summary: 'Billing periods on offer and their discounts (the full list)', description: `${priv} Current subscribers keep the period and discount they bought.`, body: Sx.billingTermsSchema } as OpMeta;
  await call(termsOp, { url: '/v1/platform/billing/terms', token: admin, body: { terms: [{ months: 1, discountPercent: 0, active: true }, { months: 3, discountPercent: 5, active: true }, { months: 6, discountPercent: 10, active: true }, { months: 12, discountPercent: 15, active: true }] } }, 200);
  await call(termsOp, { url: '/v1/platform/billing/terms', token: admin, body: { terms: [{ months: 1, discountPercent: 0, active: false }] }, example: 'At least one period must be offered' }, 400);
  const createPromo: OpMeta = { ...t, method: 'POST', route: '/v1/platform/billing/promotions', summary: 'Create a promotion code (percent or amount off the monthly price, for N bills or every bill)', description: priv, body: Sx.promotionCreateSchema } as OpMeta;
  const promo = await call(createPromo, { url: '/v1/platform/billing/promotions', token: admin, body: { code: 'SPRING10', kind: 'AMOUNT', value: 1000, durationMonths: 2, maxRedemptions: 100 } }, 201);
  await call(createPromo, { url: '/v1/platform/billing/promotions', token: admin, body: { code: 'SPRING10', kind: 'PERCENT', value: 10 }, example: 'Code already exists' }, 400);
  await call({ ...t, method: 'PATCH', route: '/v1/platform/billing/promotions/{id}', summary: 'Change a promotion (plans, dates, limit, on/off); code and discount are fixed', description: priv, body: Sx.promotionUpdateSchema } as OpMeta, { url: `/v1/platform/billing/promotions/${promo.id}`, token: admin, body: { active: false } }, 200);
}

/* ------------------------------ dev tools ------------------------------ */

async function dev() {
  const t = { tag: 'Dev tools (development/test only)', auth: 'none' as const, devOnly: true };
  await call({ ...t, method: 'GET', route: '/v1/dev/status', summary: 'Which integrations are simulated' }, { url: '/v1/dev/status' }, 200);
  await call({ ...t, method: 'GET', route: '/v1/dev/inbox', summary: 'Simulated emails, SMS and webhook deliveries (Dev Inbox)' }, { url: '/v1/dev/inbox', query: { limit: 2 } }, 200);
  const body = JSON.stringify({ id: 'evt_doc_sink', type: 'webhook.test.v1', occurred_at: new Date().toISOString(), tenant_id: 'demo', data: {} });
  await callAny({ ...t, method: 'POST', route: '/v1/dev/webhook-sink', summary: 'Local receiver for outbound webhooks (records into the Dev Inbox, checks the signature)' }, { url: '/v1/dev/webhook-sink', raw: true, body } as CallInput);
  await call({ ...t, method: 'DELETE', route: '/v1/dev/inbox', summary: 'Clear the Dev Inbox' }, { url: '/v1/dev/inbox' }, 200);
}
