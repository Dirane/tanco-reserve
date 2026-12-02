import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { latestInbox, uniqueEmail } from './helpers';

/** Tanco staff management: an admin adds a support member, who signs in, sets a password and sees only what they may. */
async function signInWithCode(page: Page, request: APIRequestContext, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  let code = '';
  for (let i = 0; i < 30 && !code; i++) {
    const msg = await latestInbox(request, email);
    code = /\b(\d{6})\b/.exec(`${msg?.subject ?? ''} ${msg?.body ?? ''}`)?.[1] ?? '';
    if (!code) await page.waitForTimeout(300);
  }
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
}

test('admin adds a support member; they set a password and only see businesses, without suspend', async ({ page, request, browser }) => {
  const email = uniqueEmail('sam.support');
  await signInWithCode(page, request, 'admin@tanco.demo', 'demo1234');
  await expect(page).toHaveURL(/\/platform$/);
  const tabs = page.getByRole('navigation', { name: 'Platform console' });
  await expect(tabs.getByRole('link')).toHaveText(['Overview', 'Businesses', 'Subscriptions', 'Plans & pricing', 'Reports', 'Staff', 'Activity']);

  await tabs.getByRole('link', { name: 'Staff' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tanco staff' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Tanco Platform Admin/ }).getByText('Another admin manages your access')).toBeVisible();
  await page.getByRole('button', { name: 'Add staff member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a staff member' });
  await dialog.getByLabel('Full name').fill('Sam Support');
  await dialog.getByLabel('Work email').fill(email);
  await expect(dialog.getByRole('radio', { name: /^Support/ })).toBeChecked();
  // Ticking "Suspend businesses" makes the level Custom; unticking it brings Support back.
  await dialog.getByLabel('Suspend businesses').check();
  await expect(dialog.getByRole('radio', { name: /^Custom/ })).toBeChecked();
  await dialog.getByLabel('Suspend businesses').uncheck();
  await expect(dialog.getByRole('radio', { name: /^Support/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Add and send invitation' }).click();
  await expect(page.getByText('Sam Support added. Invitation sent.')).toBeVisible();
  const row = page.getByRole('row', { name: /Sam Support/ });
  await expect(row.getByText('Waiting for first sign-in')).toBeVisible();
  await expect(row.getByText('View businesses')).toBeVisible();

  const invite = await latestInbox(request, email);
  const temp = /Temporary password: (\S+)/.exec(invite.body ?? '')![1]!;

  // The new person, in their own browser session.
  const ctx = await browser.newContext();
  const sam = await ctx.newPage();
  await signInWithCode(sam, request, email, temp);
  await expect(sam).toHaveURL(/\/platform$/);
  await expect(sam.getByRole('heading', { level: 1, name: 'Choose your password' })).toBeVisible();
  await sam.getByLabel('Temporary password').fill(temp);
  await sam.getByLabel('New password', { exact: true }).fill('river lamp orange cloud');
  await sam.getByLabel('Confirm new password').fill('river lamp orange cloud');
  await sam.getByRole('button', { name: 'Save and continue' }).click();
  await expect(sam.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  const samTabs = sam.getByRole('navigation', { name: 'Platform console' });
  await expect(samTabs.getByRole('link')).toHaveText(['Overview', 'Businesses']);
  // Support can open a business and help its admins, but not suspend it.
  await samTabs.getByRole('link', { name: 'Businesses' }).click();
  await sam.getByLabel('Search').fill('bike');
  await sam.getByRole('button', { name: 'Search' }).click();
  await sam.getByRole('link', { name: /City Bike Rentals/ }).click();
  await expect(sam.getByRole('heading', { level: 1, name: 'City Bike Rentals' })).toBeVisible();
  await expect(sam.getByRole('button', { name: /^Suspend/ })).toHaveCount(0);
  await sam.getByRole('tab', { name: 'Team' }).click();
  await expect(sam.getByRole('button', { name: /^Reset password/ }).first()).toBeVisible();
  // A page outside Sam's privileges says so.
  await sam.goto('/platform/staff');
  await expect(sam.getByRole('heading', { level: 1, name: 'Not part of your access' })).toBeVisible();
  await sam.goBack();
  // Everyone can open their own account, whatever their privileges.
  await sam.goto('/platform/account');
  await expect(sam.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible();
  await expect(samTabs.locator('[aria-current="page"]')).toHaveCount(0);
  await sam.goBack();
  await expect(sam.getByRole('heading', { level: 1, name: 'City Bike Rentals' })).toBeVisible();

  // The admin promotes Sam to Operations: after a reload Sam sees the activity log and suspend buttons.
  await page.getByRole('row', { name: /Sam Support/ }).getByRole('button', { name: /Edit/ }).click();
  const edit = page.getByRole('dialog', { name: 'Edit Sam Support' });
  await edit.getByRole('radio', { name: /^Operations/ }).check();
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText("Sam Support's access updated")).toBeVisible();
  await sam.reload();
  await expect(samTabs.getByRole('link')).toHaveText(['Overview', 'Businesses', 'Reports', 'Activity']);
  await expect(sam.getByRole('button', { name: /^Suspend/ }).first()).toBeVisible();

  // The admin's activity log tells the story (newest first; earlier runs may have left the same lines further down).
  await tabs.getByRole('link', { name: 'Activity' }).click();
  await expect(page.getByText('Tanco Platform Admin changed Sam Support\'s access from Support to Operations').first()).toBeVisible();
  await expect(page.getByText('Tanco Platform Admin gave Sam Support platform access (Support)').first()).toBeVisible();

  // Clean up: remove Sam's access.
  await tabs.getByRole('link', { name: 'Staff' }).click();
  await page.getByRole('row', { name: /Sam Support/ }).getByRole('button', { name: /Remove/ }).click();
  await page.getByRole('dialog', { name: "Remove Sam Support's platform access?" }).getByRole('button', { name: 'Remove access' }).click();
  await expect(page.getByText('Sam Support no longer has platform access')).toBeVisible();
  await ctx.close();
});
