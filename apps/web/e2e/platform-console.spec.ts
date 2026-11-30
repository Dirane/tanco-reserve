import { expect, test } from '@playwright/test';
import { API_URL, latestInbox } from './helpers';

/** Tanco operator console: MFA sign-in lands on /platform; suspend takes a business offline until reactivated. */
test('platform admin: sign in with MFA, find a business, suspend and reactivate it', async ({ page, request }) => {
  const email = 'admin@tanco.demo';
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('demo1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  const msg = await latestInbox(request, email);
  await page.getByLabel('6-digit code').fill(/\b(\d{6})\b/.exec(`${msg.subject ?? ''} ${msg.body ?? ''}`)![1]!);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();

  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Businesses' })).toBeVisible();
  await page.getByLabel('Search').fill('bike');
  await page.getByRole('button', { name: 'Search' }).click();
  const row = page.getByRole('row', { name: /City Bike Rentals/ });
  await expect(row).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2); // header + one business

  await row.getByRole('button', { name: /Suspend/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Suspend City Bike Rentals?' });
  await dialog.getByRole('button', { name: 'Suspend business' }).click();
  await expect(dialog.getByText('Give a reason of at least 5 characters.')).toBeVisible();
  await dialog.getByLabel('Reason').fill('E2E: card testing reported by the payment provider');
  await dialog.getByRole('button', { name: 'Suspend business' }).click();
  await expect(page.getByText('City Bike Rentals is suspended')).toBeVisible();
  await expect(row.getByText('Suspended')).toBeVisible();

  const off = await request.get(`${API_URL}/v1/public/tenants/city-bike-rentals/catalog`);
  expect(off.status()).toBe(403);
  expect((await off.json()).error.code).toBe('TENANT_DISABLED');

  // Customers see a calm, final message on the booking page.
  const customer = await page.context().newPage();
  await customer.goto('/city-bike-rentals');
  await expect(customer.getByRole('heading', { level: 1, name: "This business isn't taking online bookings" })).toBeVisible();
  await customer.close();

  await row.getByRole('button', { name: 'City Bike Rentals', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'City Bike Rentals' });
  await expect(drawer.getByText('E2E: card testing reported by the payment provider').first()).toBeVisible();
  await drawer.getByRole('button', { name: /Close/ }).click();

  await row.getByRole('button', { name: /Reactivate/ }).click();
  await page.getByRole('dialog', { name: 'Reactivate City Bike Rentals?' }).getByRole('button', { name: 'Reactivate' }).click();
  await expect(page.getByText('City Bike Rentals is reactivated')).toBeVisible();
  expect((await request.get(`${API_URL}/v1/public/tenants/city-bike-rentals/catalog`)).status()).toBe(200);
});

test('business staff cannot use the platform console', async ({ page, request }) => {
  const { staffLogin } = await import('./helpers');
  await staffLogin(page, request, 'manager@salon.demo.tanco');
  await page.goto('/platform');
  await expect(page.getByRole('heading', { level: 1, name: 'Platform access only' })).toBeVisible();
});
