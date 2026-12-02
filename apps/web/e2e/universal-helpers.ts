import { expect, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { API_URL, uniqueEmail } from './helpers';

/**
 * Helpers for the universal (non-restaurant) booking specs. They target the demo tenants seeded by
 * `pnpm db:seed`: luxe-hair-studio, bright-smile-clinic, peak-fitness, harbor-view-inn,
 * city-bike-rentals, sparkle-auto-spa. Services are found by model/properties, not hard-coded ids.
 */

export interface E2EService {
  id: string;
  name: string;
  model: string;
  duration_minutes: number;
  max_duration_minutes: number | null;
  payment_mode: string;
  requires_approval: boolean;
  max_quantity: number;
  min_nights: number;
  max_nights: number;
  max_days_ahead: number;
  intake_fields: { key: string; label: string; type: string; required: boolean; options?: string[] }[];
  staff: { id: string; name: string }[];
  price: { amount_minor: number; currency: string; unit: string };
}

export async function getCatalog(request: APIRequestContext, slug: string) {
  const res = await request.get(`${API_URL}/v1/public/tenants/${slug}/catalog`);
  expect(res.ok(), `catalog for ${slug} — is the demo seeded?`).toBeTruthy();
  return (await res.json()) as { tenant: { name: string; time_zone: string }; booking_model: string; services: E2EService[] };
}

export async function findService(request: APIRequestContext, slug: string, pick: (s: E2EService) => boolean, what: string) {
  const c = await getCatalog(request, slug);
  // Seeded demo services only: other tests create services named "E2E …" (often without any schedule).
  const s = c.services.find((x) => !/^E2E /.test(x.name) && pick(x));
  expect(s, `${slug}: no service that ${what}`).toBeTruthy();
  return { catalog: c, service: s! };
}

const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** First date (from tomorrow) with an online slot for the service. */
export async function findSlotDate(request: APIRequestContext, slug: string, serviceId: string, params: Record<string, string | number> = {}) {
  for (let i = 1; i <= 21; i++) {
    const date = isoDay(i);
    const res = await request.get(`${API_URL}/v1/public/services/${serviceId}/availability`, { params: { tenant: slug, date, ...params } });
    if (res.ok()) {
      const body = await res.json();
      const slot = body.slots?.find((s: { remaining: number }) => s.remaining > 0);
      if (!body.reason && slot) return { date, slot: slot as { start: string; label_local: string } };
    }
  }
  throw new Error(`No bookable date for ${slug}/${serviceId} in the next 21 days`);
}

/** First arrival date with `nights` consecutive available nights (from the stay calendar). */
export async function findStayDates(request: APIRequestContext, slug: string, serviceId: string, nights: number) {
  const res = await request.get(`${API_URL}/v1/public/services/${serviceId}/stay-calendar`, { params: { tenant: slug, from: isoDay(1), days: 45 } });
  expect(res.ok()).toBeTruthy();
  const days = (await res.json()).days as { date: string; rooms_left: number; arrival_allowed: boolean }[];
  for (let i = 0; i + nights < days.length; i++) {
    if (!days[i]!.arrival_allowed) continue;
    if (days.slice(i, i + nights).every((d) => d.rooms_left > 0)) return { checkIn: days[i]!.date, checkOut: days[i + nights]!.date };
  }
  throw new Error(`No ${nights}-night stay available for ${slug}`);
}

/** "Friday, December 4" — the start of a calendar cell's accessible name. */
export function longDate(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
}

export async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious, JSON.stringify(serious.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })), null, 2)).toEqual([]);
}

/** The "Continue" button of the booking summary (side panel on desktop, bottom bar on phones). */
export function continueButton(page: Page) {
  return page.getByRole('button', { name: /^Continue$/ }).locator('visible=true').first();
}

/** Fill name + email, any required intake fields with plausible values, and accept the terms. */
export async function fillDetails(page: Page, service: E2EService, prefix: string, opts: { skipIntake?: boolean } = {}) {
  const email = uniqueEmail(prefix);
  await page.getByLabel('Name', { exact: true }).fill(`${prefix} Tester`);
  await page.getByLabel('Email', { exact: true }).fill(email);
  if (!opts.skipIntake) {
    for (const f of service.intake_fields.filter((x) => x.required)) {
      const field = page.getByLabel(new RegExp(`^${f.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      if (f.type === 'select') await field.selectOption(f.options![0]!);
      else if (f.type === 'checkbox') await field.check();
      else if (f.type === 'number') await field.fill('2');
      else if (f.type === 'date') await field.fill(isoDay(-3650));
      else await field.fill('E2E 123');
    }
  }
  await page.getByLabel(/I agree to the booking, cancellation and payment terms/).check();
  return email;
}

/** Pay on the simulated checkout page and land on the manage page. */
export async function paySimulated(page: Page) {
  await expect(page).toHaveURL(/\/sim\/checkout\//);
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page).toHaveURL(/\/manage\/.+paid=1/);
}

export const noHorizontalScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
