import { test, expect } from '@playwright/test';
import { staffLogin, uniqueEmail } from './helpers';

test('manager logs in and sees the Today list', async ({ page, request }) => {
  await staffLogin(page, request, 'manager@demo.tanco');
  await expect(page.getByText('Bella Trattoria').first()).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await expect(page.getByText('Covers', { exact: true })).toBeVisible();

  // Seeded bookings are for tomorrow.
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByText('James Chen')).toBeVisible();
  await expect(page.getByRole('button', { name: /Seat – James Chen/ })).toBeVisible();
});

test('host only sees host navigation', async ({ page, request }) => {
  await staffLogin(page, request, 'host@demo.tanco');
  const nav = page.getByRole('navigation', { name: 'Dashboard' }).first();
  await expect(nav.getByRole('link', { name: 'Today' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Guests' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Reports' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Team' })).toHaveCount(0);
});

test('unauthenticated dashboard visit redirects to login', async ({ page }) => {
  await page.goto('/dashboard/guests');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fguests/);
});

test('number fields: clearing and retyping gives the typed value (no "03")', async ({ page, request }) => {
  await staffLogin(page, request, 'manager@demo.tanco');
  await page.goto('/dashboard/new');
  const party = page.getByLabel('Party size');
  await party.click();
  await party.press('Backspace');
  await expect(party).toHaveValue('');
  await party.pressSequentially('3');
  await expect(party).toHaveValue('3');
  await party.blur();
  await expect(party).toHaveValue('3');
});

test('manager manages the team: adds a host, but cannot add or change owners', async ({ page, request }) => {
  await staffLogin(page, request, 'manager@demo.tanco');
  const nav = page.getByRole('navigation', { name: 'Dashboard' }).first();
  await nav.getByRole('link', { name: 'Team' }).click();
  await expect(page).toHaveURL(/\/dashboard\/settings\/team$/);

  // Owners are shown, but a manager can't change or remove them.
  const ownerRow = page.getByRole('listitem').filter({ hasText: 'owner@demo.tanco' });
  await expect(ownerRow.getByText('Only an owner can change an owner.')).toBeVisible();
  await expect(ownerRow.getByRole('button', { name: /Remove/ })).toHaveCount(0);

  // The role list offers Host and Manager only.
  const role = page.getByLabel('Role', { exact: true });
  await expect(role.locator('option')).toHaveText(['Host', 'Manager']);
  const email = uniqueEmail('new.host');
  await page.getByLabel('Name', { exact: true }).fill('New Host');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText(`Invite sent to ${email}`)).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: email });
  await expect(row).toBeVisible();

  // Clean up: the manager removes the person they added.
  await row.getByRole('button', { name: 'Remove New Host' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Member removed')).toBeVisible();
});
