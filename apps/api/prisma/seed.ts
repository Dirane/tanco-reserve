/**
 * Demo data (idempotent: wipes and recreates every demo tenant on each run).
 *  - Bella Trattoria (LIVE tenant, Chicago, 14 tables, lunch + dinner, bookings tomorrow evening)
 *  - Sushi Kaze (DRAFT tenant)
 *  - Six LIVE service businesses built from the industry templates (packages/shared/src/templates/industries.ts),
 *    one per booking model, each with a few bookings so dashboards are not empty.
 * Logins (password demo1234): owner@demo.tanco (MFA on; OWNER of every demo business except Sushi Kaze), manager@demo.tanco,
 * host@demo.tanco (Bella), sushi.*@demo.tanco (Sushi Kaze), manager@<short>.demo.tanco per service business (MFA off),
 * Tanco staff (platform console only, MFA on): admin@tanco.demo (all privileges), support@tanco.demo (view businesses).
 * Billing: the Basic/Core/Pro plans ($25/$50/$100, kept if already edited), promotion code WELCOME20, and demo subscriptions
 * (Bella: Core, paying; Luxe: Basic, free trial; Bright Smile: Pro with WELCOME20; Peak Fitness: Core, cancelling; others: no plan).
 * Run: pnpm db:seed
 */
import { Prisma, PrismaClient, type BookingSource, type ReservationStatus, type Service } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { DateTime } from 'luxon';
import { addMonth, DEFAULT_BILLING_TERMS, DEFAULT_PLANS, discountFor, generateTables, industryTemplate, quoteFor, restaurantTemplateV1, turnMinutesFor, type Industry, PLATFORM_ACCESS_LEVELS } from '@tanco/shared';
import { AllocationService } from '../src/core/allocation.service';
import { applyIndustryTemplate } from '../src/platform/template-setup';

const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
const token = () => randomBytes(24).toString('base64url');
const ZONE = 'America/Chicago';
const ORIGINS = ['http://localhost:3000', 'http://localhost:5500', 'http://localhost:5555'];
type Tx = Prisma.TransactionClient;

interface BookingSpec {
  service: string;
  /** Days from today (first open business day on or after it for slot/window models). */
  day: number;
  time?: string;
  /** CAPACITY_SESSION: index into the service's upcoming sessions. */
  session?: number;
  quantity?: number;
  durationMinutes?: number;
  nights?: number;
  status?: ReservationStatus;
  source?: BookingSource;
  guest: [name: string, email: string];
  customFields?: Record<string, string | number | boolean>;
  note?: string;
}

interface ServiceTenantDef {
  slug: string;
  name: string;
  industry: Industry;
  short: string;
  zone: string;
  accent: string;
  description: string;
  address: string;
  phone: string;
  bookings: BookingSpec[];
}

const SERVICE_TENANTS: ServiceTenantDef[] = [
  {
    slug: 'luxe-hair-studio',
    name: 'Luxe Hair Studio',
    industry: 'salon',
    short: 'salon',
    zone: 'America/New_York',
    accent: '#9D174D',
    description: 'Cuts, colour and styling in the heart of the West Village.',
    address: '84 Bedford St, New York, NY 10014',
    phone: '+1 212 555 0188',
    bookings: [
      { service: "Women's cut & style", day: 1, time: '10:00', guest: ['Emma Thompson', 'emma@example.com'] },
      { service: 'Colour & highlights', day: 1, time: '13:00', guest: ['Olivia Martin', 'olivia@example.com'], customFields: { patch_test: true } },
      { service: "Men's cut", day: 1, time: '15:30', source: 'PHONE', guest: ['Noah Williams', 'noah@example.com'] },
      { service: 'Blow-dry', day: 2, time: '11:00', guest: ['Ava Johnson', 'ava@example.com'] },
      { service: "Women's cut & style", day: 3, time: '16:00', status: 'CANCELLED', guest: ['Mia Brown', 'mia@example.com'] },
    ],
  },
  {
    slug: 'bright-smile-clinic',
    name: 'Bright Smile Clinic',
    industry: 'medical',
    short: 'clinic',
    zone: 'America/Chicago',
    accent: '#0369A1',
    description: 'Family medicine and check-ups. New patients welcome.',
    address: '600 N Michigan Ave, Chicago, IL 60611',
    phone: '+1 312 555 0123',
    bookings: [
      { service: 'General check-up', day: 1, time: '09:00', guest: ['Liam Garcia', 'liam@example.com'], customFields: { new_patient: 'No' } },
      { service: 'General check-up', day: 1, time: '09:00', guest: ['Sophia Lee', 'sophia@example.com'], customFields: { new_patient: 'No' } },
      { service: 'New patient exam', day: 2, time: '10:00', status: 'PENDING_APPROVAL', guest: ['Lucas Davis', 'lucas@example.com'] },
      { service: 'Emergency visit', day: 1, time: '14:00', source: 'PHONE', guest: ['Isabella Wilson', 'isabella@example.com'] },
    ],
  },
  {
    slug: 'peak-fitness',
    name: 'Peak Fitness',
    industry: 'fitness',
    short: 'fitness',
    zone: 'America/Denver',
    accent: '#EA580C',
    description: 'Yoga, HIIT and spin classes plus personal training.',
    address: '1550 Wewatta St, Denver, CO 80202',
    phone: '+1 303 555 0144',
    bookings: [
      { service: 'Vinyasa yoga', day: 0, session: 0, quantity: 2, guest: ['Charlotte Moore', 'charlotte@example.com'] },
      { service: 'Vinyasa yoga', day: 0, session: 0, guest: ['Amelia Taylor', 'amelia@example.com'] },
      { service: 'HIIT bootcamp', day: 0, session: 0, guest: ['James Anderson', 'james.a@example.com'] },
      { service: 'Spin class', day: 0, session: 1, guest: ['Benjamin Thomas', 'ben@example.com'] },
      { service: 'Personal training', day: 1, time: '12:00', guest: ['Harper Jackson', 'harper@example.com'] },
    ],
  },
  {
    slug: 'harbor-view-inn',
    name: 'Harbor View Inn',
    industry: 'hotel',
    short: 'hotel',
    zone: 'America/Los_Angeles',
    accent: '#1D4ED8',
    description: 'A 7-room boutique inn on the waterfront with harbour views.',
    address: '1 Harbor Dr, Sausalito, CA 94965',
    phone: '+1 415 555 0177',
    bookings: [
      { service: 'Deluxe King', day: 2, nights: 2, guest: ['Elijah White', 'elijah@example.com'] },
      { service: 'Deluxe King', day: 5, nights: 3, quantity: 2, guest: ['Evelyn Harris', 'evelyn@example.com'] },
      { service: 'Family Suite', day: 3, nights: 2, guest: ['Henry Martin', 'henry@example.com'] },
    ],
  },
  {
    slug: 'city-bike-rentals',
    name: 'City Bike Rentals',
    industry: 'rental',
    short: 'bikes',
    zone: 'America/Chicago',
    accent: '#15803D',
    description: 'City bikes and e-bikes by the hour along the lakefront trail.',
    address: '239 E Randolph St, Chicago, IL 60601',
    phone: '+1 312 555 0166',
    bookings: [
      { service: 'City bike rental', day: 1, time: '09:00', durationMinutes: 180, quantity: 2, guest: ['Alexander Clark', 'alex@example.com'], customFields: { helmets: 2 } },
      { service: 'E-bike rental', day: 1, time: '10:00', durationMinutes: 240, guest: ['Abigail Lewis', 'abigail@example.com'] },
      { service: 'City bike rental', day: 2, time: '14:00', durationMinutes: 120, quantity: 4, guest: ['Daniel Walker', 'daniel@example.com'] },
    ],
  },
  {
    slug: 'sparkle-auto-spa',
    name: 'Sparkle Auto Spa',
    industry: 'auto',
    short: 'auto',
    zone: 'America/Phoenix',
    accent: '#0E7490',
    description: 'Hand wash, detailing and quick oil changes.',
    address: '2201 E Camelback Rd, Phoenix, AZ 85016',
    phone: '+1 602 555 0155',
    bookings: [
      { service: 'Express exterior wash', day: 1, time: '08:30', guest: ['Michael Young', 'michael@example.com'], customFields: { vehicle_plate: 'AZ 4KL 921', vehicle_model: 'Toyota RAV4' } },
      { service: 'Full detail', day: 1, time: '10:00', guest: ['Emily King', 'emily@example.com'], customFields: { vehicle_plate: 'AZ 7PT 302', vehicle_model: 'Tesla Model 3' } },
      { service: 'Oil change', day: 2, time: '09:00', source: 'PHONE', guest: ['David Wright', 'david@example.com'], customFields: { vehicle_plate: 'AZ 1QX 558' } },
    ],
  },
];

// bright-smile-dental: the clinic's old slug, removed on reseed.
const ALL_SLUGS = ['bella-trattoria', 'sushi-kaze', 'bright-smile-dental', ...SERVICE_TENANTS.map((t) => t.slug)];

async function asTenant<T>(rid: string, fn: (tx: Tx) => Promise<T>) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
      return fn(tx);
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
}

/** Remove demo tenants and the rows that only reference them by id (no FK cascade). */
async function wipe() {
  const old = await db.tenant.findMany({ where: { slug: { in: ALL_SLUGS } }, select: { id: true } });
  for (const { id } of old) {
    await asTenant(id, async (tx) => {
      await tx.webhookEndpoint.deleteMany({});
      await tx.waitlistEntry.deleteMany({});
      await tx.blackout.deleteMany({});
      await tx.notification.deleteMany({});
      await tx.outboxEvent.deleteMany({});
      await tx.auditLog.deleteMany({});
      await tx.idempotencyKey.deleteMany({});
      await tx.calendarEventLink.deleteMany({});
      await tx.calendarConnection.deleteMany({});
    });
    await db.simMessage.deleteMany({ where: { tenantId: id } });
  }
  await db.tenant.deleteMany({ where: { slug: { in: ALL_SLUGS } } });
}

async function upsertUser(email: string, name: string, hash: string, mfaEnabled: boolean) {
  return db.user.upsert({
    where: { email },
    update: { name, passwordHash: hash, mfaEnabled, mustChangePassword: false, failedLogins: 0, lockedUntil: null },
    create: { email, name, passwordHash: hash, mfaEnabled },
  });
}

async function seedTenants(hash: string) {
  for (const def of [
    { slug: 'bella-trattoria', name: 'Bella Trattoria', tables: 14, status: 'LIVE' as const, prefix: '' },
    { slug: 'sushi-kaze', name: 'Sushi Kaze', tables: 10, status: 'DRAFT' as const, prefix: 'sushi.' },
  ]) {
    const r = await db.tenant.create({
      data: {
        slug: def.slug,
        name: def.name,
        description: def.slug === 'bella-trattoria' ? 'Neighbourhood Italian: fresh pasta, wood-fired pizza and a long wine list.' : 'Omakase and small plates.',
        address: def.slug === 'bella-trattoria' ? '1450 W Randolph St, Chicago, IL 60607' : '220 N Halsted St, Chicago, IL 60661',
        phone: '+1 312 555 0142',
        email: `hello@${def.slug}.example`,
        timeZone: ZONE,
        status: def.status,
        templateVersion: 'v1',
        industry: 'restaurant',
        publicKey: `pk_demo_${def.slug.replace(/-/g, '_')}`,
        allowedOrigins: ORIGINS,
        accentColor: def.slug === 'bella-trattoria' ? '#B4532A' : '#1E3A5F',
        // Demo booking-page links (reserved .example domain).
        menuUrl: `https://${def.slug}.example/menu`,
        websiteUrl: `https://${def.slug}.example`,
        instagram: def.slug.replace(/-/g, ''),
      },
    });

    const users: { role: 'OWNER' | 'MANAGER' | 'HOST'; user: { id: string } }[] = [];
    for (const role of ['OWNER', 'MANAGER', 'HOST'] as const) {
      const email = `${def.prefix}${role.toLowerCase()}@demo.tanco`;
      users.push({ role, user: await upsertUser(email, `${role[0]}${role.slice(1).toLowerCase()} ${def.name.split(' ')[0]}`, hash, role === 'OWNER') });
    }

    await asTenant(r.id, async (tx) => {
      const areas: Record<string, string> = {};
      for (const [i, name] of restaurantTemplateV1.areas.entries()) areas[name] = (await tx.area.create({ data: { tenantId: r.id, name, sortOrder: i } })).id;
      const tables = [];
      for (const t of generateTables(def.tables))
        tables.push(await tx.diningTable.create({ data: { tenantId: r.id, areaId: areas[t.area]!, name: t.name, minSeats: t.minSeats, maxSeats: t.maxSeats } }));
      for (const p of restaurantTemplateV1.servicePeriods)
        for (const weekday of p.weekdays) await tx.servicePeriod.create({ data: { tenantId: r.id, name: p.name, weekday, startTime: p.start, endTime: p.end } });
      const rules = restaurantTemplateV1.rules;
      await tx.bookingRules.create({
        data: {
          tenantId: r.id,
          slotMinutes: rules.slotMinutes,
          maxDaysAhead: rules.maxDaysAhead,
          minNoticeMinutes: 60,
          minParty: rules.minParty,
          maxParty: rules.maxParty,
          cancelCutoffMinutes: rules.cancelCutoffMinutes,
          depositFromPartySize: rules.depositFromPartySize,
          depositPerGuestMinor: rules.depositPerGuestMinor,
          currency: rules.currency,
          turnTimes: rules.turnTimes,
        },
      });
      for (const { role, user } of users) await tx.membership.create({ data: { tenantId: r.id, userId: user.id, role } });

      if (def.slug !== 'bella-trattoria') return;
      // Sample bookings tomorrow evening (apps/web/e2e/staff.spec.ts expects James Chen tomorrow).
      const day = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate()!;
      const sample = [
        { name: 'Maria Rossi', email: 'maria@example.com', party: 2, time: '18:30', status: 'CONFIRMED' as const },
        { name: 'James Chen', email: 'james@example.com', party: 4, time: '19:00', status: 'CONFIRMED' as const, occasion: 'birthday' },
        { name: 'Aisha Bello', email: 'aisha@example.com', party: 3, time: '19:30', status: 'CONFIRMED' as const },
        { name: 'Tom Walker', email: 'tom@example.com', party: 6, time: '20:00', status: 'CONFIRMED' as const },
        { name: 'Sofia Garcia', email: 'sofia@example.com', party: 2, time: '20:15', status: 'CANCELLED' as const },
      ] as { name: string; email: string; party: number; time: string; status: 'CONFIRMED' | 'CANCELLED'; occasion?: string }[];
      const used = new Set<string>();
      for (const s of sample) {
        const guest = await tx.guest.create({ data: { tenantId: r.id, name: s.name, email: s.email, visitCount: Math.floor(Math.random() * 5) } });
        const start = DateTime.fromISO(`${day}T${s.time}`, { zone: ZONE });
        const end = start.plus({ minutes: turnMinutesFor(s.party, rules.turnTimes) });
        const table = tables.filter((t) => t.minSeats <= s.party && s.party <= t.maxSeats && !used.has(t.id)).sort((a, b) => a.maxSeats - b.maxSeats)[0]!;
        const res = await tx.reservation.create({
          data: {
            tenantId: r.id, guestId: guest.id, tableId: table.id, areaId: table.areaId, partySize: s.party,
            startAt: start.toJSDate(), endAt: end.toJSDate(), status: s.status, source: 'WIDGET',
            manageToken: token(), consentVersion: '2026-11-v1', occasion: s.occasion ?? null,
            cancelledAt: s.status === 'CANCELLED' ? new Date() : null,
          },
        });
        if (s.status !== 'CANCELLED') {
          used.add(table.id);
          await new AllocationService().allocate(tx, r.id, res.id, table.id, start.toJSDate(), end.toJSDate());
        }
      }
    });
    console.log(`Seeded ${def.name} (${def.status})`);
  }
}

/** Busy intervals per resource for the seeded bookings (so demo bookings never collide). */
class Busy {
  private m = new Map<string, [number, number][]>();
  free(id: string, a: number, b: number) {
    return !(this.m.get(id) ?? []).some(([x, y]) => a < y && x < b);
  }
  take(id: string, a: number, b: number) {
    this.m.set(id, [...(this.m.get(id) ?? []), [a, b]]);
  }
}

async function seedServiceTenant(def: ServiceTenantDef, owner: { id: string }, hash: string) {
  const tpl = industryTemplate(def.industry);
  const r = await db.tenant.create({
    data: {
      slug: def.slug,
      name: def.name,
      description: def.description,
      address: def.address,
      phone: def.phone,
      email: `hello@${def.slug}.example`,
      timeZone: def.zone,
      status: 'DRAFT',
      industry: def.industry,
      publicKey: `pk_demo_${def.slug.replace(/-/g, '_')}`,
      allowedOrigins: ORIGINS,
      accentColor: def.accent,
      menuUrl: `https://${def.slug}.example/${['hotel', 'rental'].includes(def.industry) ? 'rates' : 'prices'}`,
      websiteUrl: `https://${def.slug}.example`,
      instagram: def.slug.replace(/-/g, ''),
    },
  });
  const manager = await upsertUser(`manager@${def.short}.demo.tanco`, `Manager ${def.name.split(' ')[0]}`, hash, false);
  const allocations = new AllocationService();
  const openDays = new Set(tpl.businessHours.flatMap((h) => h.weekdays));

  const counts = await asTenant(r.id, async (tx) => {
    await tx.membership.create({ data: { tenantId: r.id, userId: owner.id, role: 'OWNER' } });
    await tx.membership.create({ data: { tenantId: r.id, userId: manager.id, role: 'MANAGER' } });
    await tx.bookingRules.create({ data: { tenantId: r.id, currency: 'USD', turnTimes: restaurantTemplateV1.rules.turnTimes } });
    const setup = await applyIndustryTemplate(tx, allocations, { tenantId: r.id, timeZone: def.zone, currency: 'USD', template: tpl });
    await tx.tenant.update({ where: { id: r.id }, data: { status: 'LIVE' } });

    const services = new Map((await tx.service.findMany({ include: { links: { include: { resource: true } } } })).map((s) => [s.name, s]));
    const busy = new Busy();
    let bookings = 0;
    for (const b of def.bookings) {
      const svc = services.get(b.service);
      if (!svc) throw new Error(`${def.slug}: unknown service ${b.service}`);
      const qty = b.quantity ?? 1;
      const status = b.status ?? 'CONFIRMED';
      let start: DateTime;
      let end: DateTime;
      let sessionId: string | null = null;
      let checkIn: string | null = null;
      let checkOut: string | null = null;
      let duration = b.durationMinutes ?? svc.durationMinutes;
      let nightly: { date: string; priceMinor: number }[] | undefined;
      let resourceIds: string[] = [];

      if (svc.model === 'CAPACITY_SESSION') {
        const sessions = await tx.session.findMany({ where: { serviceId: svc.id }, orderBy: { startAt: 'asc' } });
        const s = sessions[b.session ?? 0]!;
        sessionId = s.id;
        start = DateTime.fromJSDate(s.startAt);
        end = DateTime.fromJSDate(s.endAt);
      } else if (svc.model === 'NIGHTLY_STAY') {
        const ci = DateTime.now().setZone(def.zone).startOf('day').plus({ days: b.day });
        const nights = b.nights ?? 1;
        checkIn = ci.toISODate()!;
        checkOut = ci.plus({ days: nights }).toISODate()!;
        start = DateTime.fromISO(`${checkIn}T${svc.checkInTime}`, { zone: def.zone });
        end = DateTime.fromISO(`${checkOut}T${svc.checkOutTime}`, { zone: def.zone });
        const rates = new Map((await tx.rateOverride.findMany({ where: { serviceId: svc.id } })).map((x) => [x.date, x.priceMinor]));
        nightly = Array.from({ length: nights }, (_, i) => {
          const date = ci.plus({ days: i }).toISODate()!;
          return { date, priceMinor: rates.get(date) ?? svc.priceMinor };
        });
        duration = nights * 1440;
        resourceIds = pick(svc, busy, start.toMillis(), end.toMillis(), qty);
      } else {
        let day = DateTime.now().setZone(def.zone).startOf('day').plus({ days: b.day });
        while (!openDays.has(day.weekday)) day = day.plus({ days: 1 });
        start = DateTime.fromISO(`${day.toISODate()}T${b.time ?? '10:00'}`, { zone: def.zone });
        end = start.plus({ minutes: duration });
        const from = start.minus({ minutes: svc.bufferBeforeMinutes }).toMillis();
        const to = end.plus({ minutes: svc.bufferAfterMinutes }).toMillis();
        resourceIds = pick(svc, busy, from, to, svc.model === 'RESOURCE_WINDOW' ? qty : 1);
      }

      const quote = quoteFor(svc, { quantity: qty, durationMinutes: duration, nightly });
      const guest = await tx.guest.upsert({
        where: { tenantId_email: { tenantId: r.id, email: b.guest[1] } },
        update: {},
        create: { tenantId: r.id, name: b.guest[0], email: b.guest[1], visitCount: Math.floor(Math.random() * 4) },
      });
      const createdAt = DateTime.now().minus({ hours: 6 + bookings * 13 }).toJSDate();
      const res = await tx.reservation.create({
        data: {
          tenantId: r.id,
          guestId: guest.id,
          partySize: qty,
          startAt: start.toJSDate(),
          endAt: end.toJSDate(),
          status,
          source: b.source ?? 'WIDGET',
          manageToken: token(),
          consentVersion: '2026-11-v1',
          model: svc.model,
          serviceId: svc.id,
          sessionId,
          durationMinutes: svc.model === 'NIGHTLY_STAY' ? null : duration,
          checkIn,
          checkOut,
          priceMinor: quote.total_minor,
          currency: quote.currency,
          quote: quote as unknown as Prisma.InputJsonValue,
          customFields: b.customFields ?? Prisma.DbNull,
          note: b.note,
          approvalExpiresAt: status === 'PENDING_APPROVAL' ? new Date(Date.now() + 48 * 3600_000) : null,
          cancelledAt: status === 'CANCELLED' ? new Date() : null,
          cancelReason: status === 'CANCELLED' ? 'Change of plans' : null,
          createdAt,
        },
      });
      const active = !['CANCELLED', 'REJECTED', 'EXPIRED', 'NO_SHOW', 'COMPLETED'].includes(status);
      if (active && resourceIds.length) {
        const from = svc.model === 'NIGHTLY_STAY' ? start : start.minus({ minutes: svc.bufferBeforeMinutes });
        const to = svc.model === 'NIGHTLY_STAY' ? end : end.plus({ minutes: svc.bufferAfterMinutes });
        await allocations.allocateResources(tx, r.id, { reservationId: res.id }, resourceIds, from.toJSDate(), to.toJSDate());
        for (const id of resourceIds) busy.take(id, from.toMillis(), to.toMillis());
      }
      if (quote.due_now_minor > 0 && status !== 'CANCELLED') {
        await tx.payment.create({
          data: { tenantId: r.id, reservationId: res.id, provider: 'simulated', sessionId: `cs_sim_seed_${res.id}`, amountMinor: quote.due_now_minor, currency: quote.currency, status: 'SUCCEEDED' },
        });
      }
      bookings++;
    }
    return { ...setup, bookings };
  });
  return { def, manager: manager.email, counts };
}

/** One free resource per role (or `units` of the primary role) for [from, to). */
function pick(svc: Service & { links: { role: string; resourceId: string; resource: { active: boolean } }[] }, busy: Busy, from: number, to: number, units: number) {
  const roles = [...new Set(svc.links.map((l) => l.role))];
  const out: string[] = [];
  for (const role of roles) {
    const want = svc.model === 'RESOURCE_WINDOW' || svc.model === 'NIGHTLY_STAY' ? units : 1;
    const free = svc.links.filter((l) => l.role === role && l.resource.active && busy.free(l.resourceId, from, to) && !out.includes(l.resourceId));
    if (free.length < want) throw new Error(`${svc.name}: not enough free ${role} resources for the seed booking`);
    out.push(...free.slice(0, want).map((l) => l.resourceId));
  }
  return out;
}

const DAY_MS = 86_400_000;

/** Default plans (created once; prices edited in the platform console are kept), a demo code and demo subscriptions. */
async function seedBilling() {
  for (const t of DEFAULT_BILLING_TERMS) await db.billingTerm.upsert({ where: { months: t.months }, update: {}, create: t });
  for (const [i, p] of DEFAULT_PLANS.entries()) {
    await db.subscriptionPlan.upsert({
      where: { id: `plan_${p.key}` },
      update: {},
      create: { id: `plan_${p.key}`, name: p.name, description: p.description, priceMinor: p.priceMinor, trialDays: 14, features: [...p.features], includes: [...p.includes], highlighted: 'highlighted' in p && p.highlighted, sortOrder: i },
    });
  }
  const welcome = await db.promotion.upsert({
    where: { code: 'WELCOME20' },
    update: {},
    create: { code: 'WELCOME20', description: '20% off your first 3 months', kind: 'PERCENT', value: 20, durationMonths: 3, redemptionCount: 1 },
  });
  const now = new Date();
  const demo: { slug: string; plan: string; status: 'ACTIVE' | 'TRIALING'; bills: number; promo?: boolean; canceling?: boolean }[] = [
    { slug: 'bella-trattoria', plan: 'plan_core', status: 'ACTIVE', bills: 3 },
    { slug: 'luxe-hair-studio', plan: 'plan_basic', status: 'TRIALING', bills: 0 },
    { slug: 'bright-smile-clinic', plan: 'plan_pro', status: 'ACTIVE', bills: 1, promo: true },
    { slug: 'peak-fitness', plan: 'plan_core', status: 'ACTIVE', bills: 2, canceling: true },
  ];
  for (const d of demo) {
    const tenant = await db.tenant.findUnique({ where: { slug: d.slug } });
    const plan = await db.subscriptionPlan.findUniqueOrThrow({ where: { id: d.plan } });
    if (!tenant) continue;
    await asTenant(tenant.id, async (tx) => {
      // Current period started 10 days ago (trial: 5 days ago, 14-day trial).
      const start = new Date(now.getTime() - (d.status === 'TRIALING' ? 5 : 10) * DAY_MS);
      const end = d.status === 'TRIALING' ? new Date(start.getTime() + 14 * DAY_MS) : addMonth(start);
      const discountLeft = d.promo ? (welcome.durationMonths ?? 0) - d.bills : null;
      const sub = await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          status: d.status,
          priceMinor: plan.priceMinor,
          promotionId: d.promo ? welcome.id : null,
          discountBillsLeft: discountLeft,
          usedPromotionIds: d.promo ? [welcome.id] : [],
          trialUsed: true,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          cancelAtPeriodEnd: !!d.canceling,
        },
      });
      for (let i = d.bills - 1; i >= 0; i--) {
        const periodStart = addMonth(start, -i);
        const discountMinor = d.promo ? discountFor(plan.priceMinor, welcome) : 0;
        await tx.subscriptionInvoice.create({
          data: {
            tenantId: tenant.id,
            subscriptionId: sub.id,
            planName: plan.name,
            periodStart,
            periodEnd: addMonth(periodStart),
            amountMinor: plan.priceMinor,
            discountMinor,
            totalMinor: plan.priceMinor - discountMinor,
            promotionCode: d.promo ? welcome.code : null,
            paidAt: periodStart,
          },
        });
      }
    });
  }
}

async function main() {
  await wipe();
  const hash = await bcrypt.hash('demo1234', 10);
  await seedTenants(hash);
  const owner = await db.user.findUniqueOrThrow({ where: { email: 'owner@demo.tanco' } });
  // Tanco staff for the platform console (/platform): no business membership, MFA required.
  const admin = await upsertUser('admin@tanco.demo', 'Tanco Platform Admin', hash, true);
  await db.user.update({ where: { id: admin.id }, data: { isPlatformAdmin: true, platformPermissions: [...PLATFORM_ACCESS_LEVELS.admin] } });
  const support = await upsertUser('support@tanco.demo', 'Tanco Support', hash, true);
  await db.user.update({ where: { id: support.id }, data: { isPlatformAdmin: true, platformPermissions: [...PLATFORM_ACCESS_LEVELS.support] } });
  const results = [];
  for (const def of SERVICE_TENANTS) results.push(await seedServiceTenant(def, owner, hash));
  await seedBilling();

  const rows = [
    { business: 'Bella Trattoria', slug: 'bella-trattoria', industry: 'restaurant', model: 'TABLE_PARTY', status: 'LIVE', manager: 'manager@demo.tanco', services: '-', resources: '14 tables', bookings: 5 },
    { business: 'Sushi Kaze', slug: 'sushi-kaze', industry: 'restaurant', model: 'TABLE_PARTY', status: 'DRAFT', manager: 'sushi.manager@demo.tanco', services: '-', resources: '10 tables', bookings: 0 },
    ...results.map((x) => ({
      business: x.def.name,
      slug: x.def.slug,
      industry: x.def.industry,
      model: [...new Set(x.counts.services.map((s) => s.model))].join('+'),
      status: 'LIVE',
      manager: x.manager,
      services: String(x.counts.services.length),
      resources: `${x.counts.resources.length}${x.counts.sessions ? ` (+${x.counts.sessions} sessions)` : ''}`,
      bookings: x.counts.bookings,
    })),
  ];
  console.table(rows);
  console.log('Booking pages: http://localhost:3000/<slug>   Dashboard: http://localhost:3000/login');
  console.log('Password for every demo login: demo1234. owner@demo.tanco (MFA code in the Dev Inbox) owns every demo business except Sushi Kaze (sushi.owner@demo.tanco).');
  console.log('Platform console → http://localhost:3000/platform (MFA code in the Dev Inbox): admin@tanco.demo (Admin: everything) · support@tanco.demo (Support: view businesses)');
  console.log('Plans: Basic $25, Core $50, Pro $100 a month (edit in the platform console → Billing). Demo promotion code: WELCOME20.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
