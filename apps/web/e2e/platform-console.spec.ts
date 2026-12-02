import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { API_URL, latestInbox, uniqueEmail } from './helpers';

async function adminSignIn(page: Page, request: APIRequestContext) {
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
}

async function noSeriousAxe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([]);
}

/** Tanco operator console: overview, find a business, suspend it (public pages go offline) and reactivate it. */
test('platform admin: overview, find a business, suspend and reactivate it', async ({ page, request }) => {
  await adminSignIn(page, request);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByText('Monthly revenue')).toBeVisible();
  await expect(page.getByRole('figure', { name: 'Revenue collected per month' })).toBeVisible();
  await noSeriousAxe(page);

  const nav = page.getByRole('navigation', { name: 'Platform console' });
  await nav.getByRole('link', { name: 'Businesses' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Businesses' })).toBeVisible();
  await page.getByLabel('Search').fill('bike');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\?q=bike/);
  const rows = page.getByRole('table', { name: 'Businesses on the platform' }).getByRole('row');
  await expect(rows).toHaveCount(2); // header + one business
  await noSeriousAxe(page);
  await page.getByRole('link', { name: /City Bike Rentals/ }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'City Bike Rentals' })).toBeVisible();
  await page.getByRole('button', { name: 'Suspend' }).click();
  const dialog = page.getByRole('dialog', { name: 'Suspend City Bike Rentals?' });
  await dialog.getByRole('button', { name: 'Suspend business' }).click();
  await expect(dialog.getByText('Give a reason of at least 5 characters.')).toBeVisible();
  await dialog.getByLabel('Reason').fill('E2E: card testing reported by the payment provider');
  await dialog.getByRole('button', { name: 'Suspend business' }).click();
  await expect(page.getByText('City Bike Rentals is suspended')).toBeVisible();
  await expect(page.getByText('E2E: card testing reported by the payment provider').first()).toBeVisible();

  const off = await request.get(`${API_URL}/v1/public/tenants/city-bike-rentals/catalog`);
  expect(off.status()).toBe(403);
  expect((await off.json()).error.code).toBe('TENANT_DISABLED');
  const customer = await page.context().newPage();
  await customer.goto('/city-bike-rentals');
  await expect(customer.getByRole('heading', { level: 1, name: "This business isn't taking online bookings" })).toBeVisible();
  await customer.close();

  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByText('Suspended', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Reactivate' }).click();
  await page.getByRole('dialog', { name: 'Reactivate City Bike Rentals?' }).getByRole('button', { name: 'Reactivate' }).click();
  await expect(page.getByText('City Bike Rentals is reactivated')).toBeVisible();
  expect((await request.get(`${API_URL}/v1/public/tenants/city-bike-rentals/catalog`)).status()).toBe(200);
});

/** Helping a business: reset an owner's password, a note, a payment reminder, and the CSV export. */
test("platform admin: reset a business owner's password, add a note, send a payment reminder, export", async ({ page, request }) => {
  // A fresh business (never a demo login other tests use).
  const ownerEmail = uniqueEmail('e2e.owner');
  const name = `E2E Help ${Date.now() % 1_000_000}`;
  const signup = await request.post(`${API_URL}/v1/auth/signup`, {
    data: { businessName: name, industry: 'salon', timeZone: 'America/Chicago', currency: 'USD', ownerName: 'Olive Owner', email: ownerEmail, password: 'a-long-passphrase-123' },
  });
  expect(signup.status()).toBe(201);

  await adminSignIn(page, request);
  await page.goto('/platform/businesses?plan=none');
  await page.getByLabel('Search').fill(name);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByLabel(`Select ${name}`).check();
  await page.getByRole('button', { name: 'Send payment reminders' }).click();
  // The message is shown, editable, with a live preview for this business.
  const rem = page.getByRole('dialog', { name: 'Send payment reminders' });
  await expect(rem.getByRole('heading', { name: /Finish paying to go live · 1 business/ })).toBeVisible();
  await expect(rem.getByLabel('Subject')).toHaveValue('Finish setting up {business}: choose your plan');
  await rem.getByLabel('Subject').fill('Last step for {business}');
  await rem.getByLabel('Message').fill('Hi from Tanco! Pick your plan today. Your {plan} is ready.');
  await expect(rem.getByText(/Unknown placeholder \{plan\}/)).toBeVisible();
  await expect(rem.getByRole('button', { name: 'Send reminders' })).toBeDisabled();
  await rem.getByLabel('Message').fill('Hi from Tanco! Pick your plan today and go live.');
  await expect(rem.getByText(`Last step for ${name}`)).toBeVisible();
  await expect(rem.getByText('Edited')).toBeVisible();
  await noSeriousAxe(page);
  await rem.getByRole('button', { name: 'Send reminders' }).click();
  await expect(page.getByText('1 reminder sent')).toBeVisible();
  const reminder = await latestInbox(request, ownerEmail);
  expect(reminder.subject).toBe(`Last step for ${name}`);
  expect(reminder.body).toContain('Hi from Tanco! Pick your plan today and go live.');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^tanco-businesses-\d{4}-\d{2}-\d{2}\.csv$/);

  await page.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await page.getByRole('tab', { name: 'Team' }).click();
  await page.getByRole('button', { name: /^Reset password/ }).click();
  const reset = page.getByRole('dialog', { name: "Reset Olive Owner's password?" });
  await expect(reset.getByText(/you won’t see it/)).toBeVisible();
  await reset.getByRole('button', { name: 'Reset and email' }).click();
  await expect(page.getByText(`Temporary password emailed to ${ownerEmail}`)).toBeVisible();
  await expect(page.getByText('Must set a new password')).toBeVisible();
  const mail = await latestInbox(request, ownerEmail);
  expect(mail.subject).toBe('Your Tanco Reserve password was reset');
  const temp = /Temporary password: (\S+)/.exec(mail.body ?? '')![1]!;
  const login = await request.post(`${API_URL}/v1/auth/login`, { data: { email: ownerEmail, password: temp } });
  expect(login.status()).toBe(200);

  await page.getByRole('tab', { name: 'Notes' }).click();
  await page.getByLabel('Add note').fill('Owner called: locked out, verified by phone, password reset.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Owner called: locked out, verified by phone, password reset.')).toBeVisible();
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByText('Finish paying to go live')).toBeVisible();
  await expect(page.getByText(/Password reset/).first()).toBeVisible();
  await noSeriousAxe(page);
});

test('business staff cannot use the platform console', async ({ page, request }) => {
  const { staffLogin } = await import('./helpers');
  await staffLogin(page, request, 'manager@salon.demo.tanco');
  await page.goto('/platform');
  await expect(page.getByRole('heading', { level: 1, name: 'Platform access only' })).toBeVisible();
});

test('platform console works on a phone: menu drawer, no sideways scrolling', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await adminSignIn(page, request);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toHaveCount(0);
});

test('platform lists are paginated; reports can be filtered', async ({ page, request }) => {
  await adminSignIn(page, request);
  await page.goto('/platform/businesses?size=10');
  const pager = page.getByRole('navigation', { name: 'Pages' });
  await expect(page.getByText(/^1–10 of \d+$/)).toBeVisible();
  await pager.getByRole('button', { name: 'Page 2' }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText(/^11–\d+ of \d+$/)).toBeVisible();
  await expect(pager.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');
  await noSeriousAxe(page);

  await page.goto('/platform/subscriptions');
  await page.getByLabel('Search businesses').fill('Bella');
  await page.getByRole('button', { name: 'Search businesses' }).click();
  await expect(page.getByRole('table', { name: 'Business subscriptions' }).getByRole('row')).toHaveCount(2);

  await page.goto('/platform/reports');
  await expect(page.getByText('Revenue collected')).toBeVisible();
  await page.getByLabel('Business type').selectOption('restaurant');
  await expect(page.getByText('Filtered: Restaurant / café')).toBeVisible();
  const byType = page.getByRole('table', { name: 'Revenue by business type' });
  await expect(byType.getByRole('row')).not.toContainText(['Salon / spa']);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText(/^Filtered:/)).toHaveCount(0);
});

test('everyone manages their own account: Tanco admin from the console, business staff from the dashboard', async ({ page, request }) => {
  await adminSignIn(page, request);
  await page.getByRole('link', { name: /Your account/ }).first().click();
  await expect(page).toHaveURL(/\/platform\/account$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible();
  await expect(page.getByText('Required for your role.')).toBeVisible();
  await expect(page.getByText('Tanco platform console')).toBeVisible();
  await noSeriousAxe(page);

  const { staffLogin } = await import('./helpers');
  const ctx = await page.context().browser()!.newContext();
  const host = await ctx.newPage();
  await staffLogin(host, request, 'host@demo.tanco');
  await host.getByRole('button', { name: /Account menu|User menu/ }).click();
  await host.getByRole('link', { name: 'Your account' }).click();
  await expect(host.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible();
  const original = await host.getByLabel('Name', { exact: true }).inputValue();
  await host.getByLabel('Name', { exact: true }).fill('Host Bella E2E');
  await host.getByRole('button', { name: 'Save' }).click();
  await expect(host.getByText('Name saved')).toBeVisible();
  await host.getByLabel('Name', { exact: true }).fill(original);
  await host.getByRole('button', { name: 'Save' }).click();
  await host.getByRole('button', { name: 'Sign out everywhere else' }).click();
  await expect(host.getByText('Signed out on every other device')).toBeVisible();
  await host.reload();
  await expect(host.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible();
  await ctx.close();
});
