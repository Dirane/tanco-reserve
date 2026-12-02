import './env';
import { DateTime } from 'luxon';
import bcrypt from 'bcryptjs';
import { generateTables, restaurantTemplateV1 } from '@tanco/shared';
import { ownerDb } from './db';

/**
 * Creates a LIVE restaurant tenant with the v1 template (areas, tables, dinner + lunch, rules)
 * plus owner / manager / host users (password: "password123"). Uses the owner connection
 * with RLS bypassed via set_config per row-insert transaction.
 */
export async function createRestaurantTenant(opts: { slug?: string; tableCount?: number; timeZone?: string; status?: 'DRAFT' | 'LIVE'; deposit?: number | null } = {}) {
  const slug = opts.slug ?? `r-${Math.random().toString(36).slice(2, 8)}`;
  const tenant = await ownerDb.tenant.create({
    data: {
      slug,
      name: `Test ${slug}`,
      address: '1 Main St, Chicago, IL',
      phone: '+1 312 555 0100',
      email: `${slug}@example.com`,
      timeZone: opts.timeZone ?? 'America/Chicago',
      status: opts.status ?? 'LIVE',
      templateVersion: 'v1',
      publicKey: `pk_test_${slug}`,
      allowedOrigins: ['http://localhost:5555'],
    },
  });
  const rid = tenant.id;
  const hash = await bcrypt.hash('password123', 4);
  const users = await ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${rid}, true)`;
    const areas: Record<string, string> = {};
    for (const [i, name] of restaurantTemplateV1.areas.entries()) {
      areas[name] = (await tx.area.create({ data: { tenantId: rid, name, sortOrder: i } })).id;
    }
    for (const t of generateTables(opts.tableCount ?? 14)) {
      await tx.diningTable.create({
        data: { tenantId: rid, areaId: areas[t.area]!, name: t.name, minSeats: t.minSeats, maxSeats: t.maxSeats },
      });
    }
    for (const p of restaurantTemplateV1.servicePeriods)
      for (const weekday of p.weekdays)
        await tx.servicePeriod.create({ data: { tenantId: rid, name: p.name, weekday, startTime: p.start, endTime: p.end } });
    const r = restaurantTemplateV1.rules;
    await tx.bookingRules.create({
      data: {
        tenantId: rid,
        slotMinutes: r.slotMinutes,
        maxDaysAhead: r.maxDaysAhead,
        minNoticeMinutes: r.minNoticeMinutes,
        minParty: r.minParty,
        maxParty: r.maxParty,
        cancelCutoffMinutes: r.cancelCutoffMinutes,
        depositFromPartySize: opts.deposit === undefined ? r.depositFromPartySize : opts.deposit,
        depositPerGuestMinor: r.depositPerGuestMinor,
        currency: r.currency,
        turnTimes: r.turnTimes,
      },
    });
    const out: Record<'OWNER' | 'MANAGER' | 'HOST', { id: string; email: string }> = {} as never;
    for (const role of ['OWNER', 'MANAGER', 'HOST'] as const) {
      const email = `${role.toLowerCase()}@${slug}.test`;
      const u = await tx.user.create({ data: { email, name: `${role} ${slug}`, passwordHash: hash } });
      await tx.membership.create({ data: { tenantId: rid, userId: u.id, role } });
      out[role] = { id: u.id, email };
    }
    return out;
  });
  return { tenant, users };
}

/** A date N days from today in the tenant's zone (YYYY-MM-DD). */
export const localDate = (days: number, zone = 'America/Chicago') => DateTime.now().setZone(zone).plus({ days }).toISODate()!;

export const localInstant = (date: string, hhmm: string, zone = 'America/Chicago') =>
  DateTime.fromISO(`${date}T${hhmm}`, { zone }).toUTC().toISO()!;

/** A paid plan for a business (going live needs one). Creates the test plan once. */
export async function givePlan(tenantId: string, opts: { months?: number } = {}) {
  const plan = await ownerDb.subscriptionPlan.upsert({ where: { id: 'plan_test' }, update: {}, create: { id: 'plan_test', name: 'Test', priceMinor: 5000 } });
  const now = new Date();
  const end = new Date(now);
  end.setUTCMonth(end.getUTCMonth() + (opts.months ?? 1));
  return ownerDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return tx.subscription.create({
      data: { tenantId, planId: plan.id, status: 'ACTIVE', priceMinor: plan.priceMinor, termMonths: opts.months ?? 1, trialUsed: true, currentPeriodStart: now, currentPeriodEnd: end },
    });
  });
}
