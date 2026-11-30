import { test, expect } from '@playwright/test';
import { API_URL, SLUG, findBookableDate, uniqueEmail } from './helpers';

test('dev inbox shows the booking confirmation email', async ({ page, request }) => {
  const email = uniqueEmail('inbox');
  const date = await findBookableDate(request, 2);
  const avail = await (await request.get(`${API_URL}/v1/public/availability`, { params: { tenant: SLUG, date, party_size: 2 } })).json();
  const hold = await (await request.post(`${API_URL}/v1/public/booking-holds`, { data: { tenant: SLUG, start: avail.slots[0].start, party_size: 2 } })).json();
  await request.post(`${API_URL}/v1/public/bookings`, {
    data: { hold_token: hold.hold_token, guest: { name: 'Inbox Tester', email }, policy_accepted: true, consent_version: '2026-11-v1' },
  });

  await page.goto('/dev/inbox?channel=email');
  await expect(page.getByText('Simulated').first()).toBeVisible();
  await page.getByPlaceholder('Filter by recipient').fill(email);
  const row = page.getByRole('button', { name: new RegExp(email.replace(/[.+]/g, '\\$&')) });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const frame = page.locator('iframe[sandbox=""]');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('srcdoc', /Bella Trattoria/);

  // The calendar invite (.ics) is attached, as with a real email provider, and can be downloaded.
  const attachments = page.getByRole('group', { name: 'Attachments' });
  await expect(attachments).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), attachments.getByRole('button', { name: /^Download .+\.ics$/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.ics$/);
});
