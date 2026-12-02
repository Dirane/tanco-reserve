import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { latestInbox, staffLogin, uniqueEmail } from './helpers';

/**
 * Universal staff dashboard (docs/modules/14-dashboard-universal.md) against the seeded demo tenants
 * (apps/api/prisma/seed.ts): manager@<short>.demo.tanco per service business (no MFA, password demo1234),
 * owner@demo.tanco owns every demo business (MFA code via Dev Inbox).
 */

const MANAGERS = {
  salon: 'manager@salon.demo.tanco',
  clinic: 'manager@clinic.demo.tanco',
  fitness: 'manager@fitness.demo.tanco',
  hotel: 'manager@hotel.demo.tanco',
  bikes: 'manager@bikes.demo.tanco',
  auto: 'manager@auto.demo.tanco',
} as const;

const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Owner login: MFA + business picker, then lands on Today of the chosen business. */
async function ownerLogin(page: Page, request: APIRequestContext, business = 'Bella Trattoria') {
  const email = 'owner@demo.tanco';
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('demo1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  const msg = await latestInbox(request, email);
  const code = /\b(\d{6})\b/.exec(`${msg.subject ?? ''} ${msg.body ?? ''}`)?.[1];
  expect(code, 'MFA code in dev inbox').toBeTruthy();
  await page.getByLabel('6-digit code').fill(code!);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a business' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(business) }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Today|Agenda/ })).toBeVisible();
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Dashboard' }).first();

test('restaurant navigation is unchanged; service businesses get the universal menu', async ({ page, request }) => {
  await staffLogin(page, request, 'manager@demo.tanco');
  await expect(nav(page).getByRole('link', { name: 'Timeline' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Services' })).toHaveCount(0);

  await page.evaluate(() => window.sessionStorage.clear());

  await staffLogin(page, request, MANAGERS.fitness);
  await expect(nav(page).getByRole('link', { name: 'Calendar' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Services' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Sessions' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Rates' })).toHaveCount(0);
  await expect(nav(page).getByRole('link', { name: 'Tables & areas' })).toHaveCount(0);
});

test('create a service step by step, then edit with save-and-continue', async ({ page, request }) => {
  await staffLogin(page, request, MANAGERS.salon);
  await page.goto('/dashboard/services/new');
  await page.getByRole('button', { name: /Appointments/ }).click();
  const steps = page.getByRole('navigation', { name: 'New service steps' });
  await expect(steps.getByText('Step 1 of 6')).toBeVisible();
  await expect(steps.getByText('Next: Availability')).toBeVisible();

  // A step can't be left with problems in it.
  await page.getByRole('button', { name: 'Continue to Availability' }).click();
  await expect(page.getByText('Fix the highlighted fields to continue.')).toBeVisible();
  await expect(steps.getByText('Step 1 of 6')).toBeVisible();

  const name = `Express blow-dry ${Date.now() % 100000}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Continue to Availability' }).click();
  await expect(steps.getByText('Step 2 of 6')).toBeVisible();
  await expect(steps.getByText('1 of 6 complete')).toBeVisible();
  await expect(steps.getByRole('button', { name: /General \(completed\)/ })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to Pricing' }).click();
  await expect(page.getByRole('heading', { name: 'Price preview' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to Resources' }).click();
  await page.getByRole('button', { name: 'Continue to Forms' }).click();
  await page.getByRole('button', { name: 'Add question' }).click();
  // The new question is focused with its placeholder selected, so typing replaces it.
  await expect(page.getByLabel('Question', { exact: true })).toBeFocused();
  await page.keyboard.type('Hair length');
  await expect(page.getByLabel('Question', { exact: true })).toHaveValue('Hair length');
  await expect(page.getByLabel('Field key')).toHaveValue('hair_length');
  await page.getByRole('button', { name: 'Continue to Policies' }).click();
  await expect(steps.getByText('This is the last step.')).toBeVisible();
  await page.getByRole('button', { name: 'Create service' }).click();
  await expect(page.getByText(`${name} created`)).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/services\/[^/]+$/);
  await expect(page.getByText(`${name} is created`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add another service' })).toBeVisible();
  // No staff linked yet, so the notice points at the one thing still needed.
  await expect(page.getByText('One more step before customers can book it')).toBeVisible();
  await page.getByRole('button', { name: 'Choose staff or resources' }).click();
  await expect(page.getByRole('tab', { name: 'Resources' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'General' }).click();

  // Editing: clear saved/unsaved status, and "Save and go to" moves on after saving.
  await expect(page.getByText('All changes saved')).toBeVisible();
  await page.getByLabel('Category').fill('Styling');
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await page.getByRole('button', { name: 'Save and go to Availability' }).click();
  await expect(page.getByText(`${name} saved`)).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Availability' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('All changes saved')).toBeVisible();

  await page.goto('/dashboard/services');
  await expect(page.getByRole('link', { name })).toBeVisible();
});

test('resource weekly hours and time off with affected bookings review', async ({ page, request }) => {
  await staffLogin(page, request, MANAGERS.salon);
  await page.goto('/dashboard/resources');
  await page.getByRole('button', { name: /^Weekly hours for/ }).first().click();
  const follows = page.getByLabel('Follows business hours');
  if (await follows.isChecked()) await follows.uncheck();
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText(/Hours saved for/)).toBeVisible();

  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add time off' });
  await dialog.getByLabel('Applies to').selectOption({ index: 1 });
  await dialog.getByLabel('From').fill(plusDays(1));
  await dialog.getByLabel('Until (inclusive)').fill(plusDays(1));
  await dialog.getByLabel('Reason').fill('E2E annual leave');
  await dialog.getByRole('button', { name: 'Add time off' }).click();
  await expect(page.getByText('Time off added').first()).toBeVisible();
  const review = page.getByRole('dialog', { name: /bookings? (is|are) affected/ });
  if (await review.isVisible()) await review.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('E2E annual leave').first()).toBeVisible();
});

test('bulk-create a weekly class schedule', async ({ page, request }) => {
  await staffLogin(page, request, MANAGERS.fitness);
  await page.goto('/dashboard/sessions');
  await page.getByRole('button', { name: 'Weekly schedule' }).click();
  const dialog = page.getByRole('dialog', { name: 'Weekly schedule' });
  await dialog.getByLabel('Start time').fill('06:15');
  // Without a capacity (and no room linked) the server's field error is shown next to the field.
  await dialog.getByRole('button', { name: 'Create sessions' }).click();
  await expect(dialog.getByText(/capacity is required/i)).toBeVisible();
  await dialog.getByLabel(/^Capacity/).fill('12');
  await dialog.getByLabel('From').fill(plusDays(120));
  await dialog.getByLabel('Until').fill(plusDays(140));
  await dialog.getByRole('button', { name: 'Create sessions' }).click();
  await expect(page.getByText(/sessions? created|dates? (was|were) skipped/).first()).toBeVisible();
});

test('approve a pending request from Today', async ({ page, request }) => {
  await staffLogin(page, request, MANAGERS.clinic);
  const approve = page.getByRole('button', { name: /^Approve – / }).first();
  await expect(approve).toBeVisible();
  const label = (await approve.getAttribute('aria-label')) ?? '';
  const name = label.replace(/^Approve – /, '');
  await approve.click();
  await expect(page.getByText(`${name}'s request was approved`)).toBeVisible();
});

test('set a weekend nightly rate', async ({ page, request }) => {
  await staffLogin(page, request, MANAGERS.hotel);
  await page.goto('/dashboard/rates');
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('button', { name: 'Select Fri & Sat nights' }).click();
  await expect(page.getByText(/dates selected/)).toBeVisible();
  await page.getByLabel(/Price per night/).fill('219');
  await page.getByRole('button', { name: 'Set price' }).click();
  await expect(page.getByText(/\$219\.00 set for \d+ dates/)).toBeVisible();
  await expect(page.getByRole('button', { name: /\$219\.00, custom price/ }).first()).toBeVisible();
});

test('owner creates a webhook, sees the secret once and a test delivery; changes a role; switches business', async ({ page, request }) => {
  await ownerLogin(page, request);

  // Webhook endpoint
  await page.goto('/dashboard/settings/developers');
  await page.getByRole('button', { name: 'Add endpoint' }).click();
  const form = page.getByRole('dialog', { name: 'New webhook endpoint' });
  await form.getByLabel('Endpoint URL').fill(`https://example.com/hooks/e2e-${Date.now()}`);
  await form.getByRole('button', { name: 'Create endpoint' }).click();
  const secret = page.getByRole('dialog', { name: 'Signing secret' });
  await expect(secret.getByText('Copy it now — it is shown only once')).toBeVisible();
  await expect(secret.getByTestId('copy-box')).not.toBeEmpty();
  await secret.getByRole('button', { name: "I've stored it" }).click();
  await page.getByRole('button', { name: 'Send test' }).last().click();
  await expect(page.getByText('webhook.test.v1').first()).toBeVisible({ timeout: 20_000 });

  // Team role change on a freshly invited member
  await page.goto('/dashboard/settings/team');
  const email = uniqueEmail('e2e.role');
  await page.getByLabel('Name').fill('Role Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText(`Invite sent to ${email}`)).toBeVisible();
  await page.getByLabel('Role for Role Tester').first().selectOption('MANAGER');
  await expect(page.getByText('Role Tester is now Manager')).toBeVisible();
  await expect(page.getByText("You can't change your own role.")).toBeVisible();

  // Tenant switch
  await page.getByTestId('tenant-switcher').selectOption({ label: 'Luxe Hair Studio · Salon / spa' });
  await expect(nav(page).getByRole('link', { name: 'Services' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /Today|Agenda/ })).toBeVisible();
});

test('signup → industry template → go live', async ({ page }) => {
  const email = uniqueEmail('e2e.signup');
  await page.goto('/signup');
  await page.getByLabel('Business name').fill(`E2E Studio ${Date.now() % 1_000_000}`);
  await page.getByText('Salon / spa').click();
  await page.getByLabel('Your name').fill('Sam Owner');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('a-long-passphrase-123');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/dashboard\/setup/);
  await expect(page.getByRole('heading', { name: 'Start from a template' })).toBeVisible();
  await page.getByRole('button', { name: 'Apply template' }).click();
  await expect(page.getByText(/Template applied/)).toBeVisible({ timeout: 30_000 });
  const steps = page.getByRole('navigation', { name: 'Setup steps' });
  await expect(steps.getByText('Step 2 of 5')).toBeVisible();
  await expect(steps.getByText('2 of 5 complete')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Finish setup, 2 of 5 steps complete' })).toBeVisible();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByText('Check what was created')).toBeVisible();
  await page.getByRole('button', { name: 'Looks good, continue' }).click();
  // Plan & payment: monthly Core, paid on the (simulated) hosted page, then back to go live.
  await expect(page.getByRole('radio', { name: /Core/ })).toBeChecked();
  await page.getByRole('button', { name: 'Pay $50.00 securely' }).click();
  await page.getByRole('button', { name: 'Pay $50.00' }).click();
  await expect(page.getByText('Payment received')).toBeVisible();
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect(page.getByText("You're live! Customers can now book.")).toBeVisible();
});
