import { expect, test, type Page } from '@playwright/test';
import { API_URL, staffLogin } from './helpers';
import { findSlotDate, getCatalog } from './universal-helpers';

/**
 * Creating a service works for every kind of business: the guided flow, the requirement step and the
 * result customers see (public catalog + availability). One case per booking model, in the business
 * that naturally uses it.
 */
const CASES = [
  { slug: 'luxe-hair-studio', manager: 'manager@salon.demo.tanco', model: /Appointments/, requirement: /Stylist|Staff member/, bookable: 'slots' },
  { slug: 'city-bike-rentals', manager: 'manager@bikes.demo.tanco', model: /Rentals/, requirement: /Rental unit/, bookable: 'slots' },
  { slug: 'harbor-view-inn', manager: 'manager@hotel.demo.tanco', model: /Overnight stays/, requirement: /Room/, bookable: 'stay' },
  { slug: 'peak-fitness', manager: 'manager@fitness.demo.tanco', model: /Classes/, requirement: null, bookable: 'sessions' },
] as const;

async function walk(page: Page, name: string, requirement: RegExp | null) {
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Continue to Availability' }).click();
  await page.getByRole('button', { name: 'Continue to Pricing' }).click();
  await page.getByLabel('Price', { exact: true }).fill('42');
  await page.getByRole('button', { name: 'Continue to Resources' }).click();
  await expect(page.getByRole('heading', { name: 'What each booking needs' })).toBeVisible();
  // No database keys on screen: requirements read like "Staff member", "Rental unit", "Room".
  await expect(page.getByText(/Role:/)).toHaveCount(0);
  if (requirement) {
    const group = page.getByRole('group', { name: requirement }).first();
    await expect(group).toBeVisible();
    await group.getByRole('checkbox').first().check();
    await expect(group.getByText('1 ticked')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Continue to Forms' }).click();
  await page.getByRole('button', { name: 'Continue to Policies' }).click();
  await page.getByRole('button', { name: 'Create service' }).click();
  await expect(page.getByText(`${name} created`)).toBeVisible();
}

for (const c of CASES) {
  test(`create a ${c.bookable === 'sessions' ? 'class' : c.slug} service customers can book`, async ({ page, request }) => {
    await staffLogin(page, request, c.manager);
    await page.goto('/dashboard/services/new');
    await page.getByRole('button', { name: c.model }).click();
    const name = `E2E ${c.slug.split('-')[0]} ${Date.now() % 100000}`;
    await walk(page, name, c.requirement);

    const catalog = await getCatalog(request, c.slug);
    const svc = catalog.services.find((s) => s.name === name);
    if (c.bookable === 'sessions') {
      // A class only appears to customers once it has an upcoming session; the notice says so and links there.
      expect(svc, 'class without sessions stays off the booking page').toBeUndefined();
      await expect(page.getByText('One more step before customers can book it: schedule its sessions')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Schedule sessions' })).toHaveAttribute('href', '/dashboard/sessions');
      return;
    }
    expect(svc, 'new service is on the public booking page').toBeTruthy();
    expect(svc!.price.amount_minor).toBe(4200);

    if (c.bookable === 'slots') {
      await expect(page.getByText(/One more step/)).toHaveCount(0);
      const params: Record<string, number> = svc!.model === 'RESOURCE_WINDOW' ? { duration_minutes: svc!.duration_minutes, quantity: 1 } : {};
      const { slot } = await findSlotDate(request, c.slug, svc!.id, params);
      expect(slot.start).toBeTruthy();
    } else {
      const res = await request.get(`${API_URL}/v1/public/services/${svc!.id}/stay-calendar`, { params: { tenant: c.slug, from: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), days: 30 } });
      expect(res.ok()).toBeTruthy();
      const body = (await res.json()) as { days: { rooms_left: number; arrival_allowed: boolean; price_minor: number }[] };
      expect(body.days.some((x) => x.arrival_allowed && x.rooms_left > 0 && x.price_minor === 4200)).toBe(true);
    }
  });
}

test('adding a staff resource: not a sign-in, linked to services from the same form', async ({ page, request }) => {
  await staffLogin(page, request, 'manager@salon.demo.tanco');
  await page.goto('/dashboard/resources');
  await page.getByRole('button', { name: 'New resource' }).click();
  const dialog = page.getByRole('dialog', { name: 'New resource' });
  await expect(dialog.getByText('This adds a bookable person, not a dashboard sign-in.')).toBeVisible();
  await expect(dialog.getByLabel('Capacity')).toHaveCount(0);
  const name = `E2E Stylist ${Date.now() % 100000}`;
  await dialog.getByLabel('Name customers see').fill(name);
  await expect(dialog.getByText("Not linked to any service, so customers can't book it yet.")).toBeVisible();
  await dialog.getByRole('checkbox', { name: "Men's cut", exact: true }).check();
  await expect(dialog.getByText(/Adds a new requirement/)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`${name} saved · bookable for 1 service`)).toBeVisible();

  // Joined the existing stylist requirement of that service, so customers can now pick them.
  const { services } = await getCatalog(request, 'luxe-hair-studio');
  expect(services.find((s) => s.name === "Men's cut")!.staff.map((s) => s.name)).toContain(name);

  // A room type that's new to a service is called out as an extra requirement before saving.
  await page.getByRole('button', { name: 'New resource' }).click();
  await dialog.getByLabel('Type').selectOption('ROOM');
  await dialog.getByLabel('Name', { exact: true }).fill(`E2E Room ${Date.now() % 100000}`);
  await dialog.getByRole('checkbox', { name: "Men's cut", exact: true }).check();
  await expect(dialog.getByText('Adds a new requirement: every booking of this service will also need a free room.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});
