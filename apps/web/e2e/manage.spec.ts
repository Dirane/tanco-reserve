import { test, expect } from '@playwright/test';
import { API_URL, SLUG, findBookableDate, uniqueEmail } from './helpers';

test('guest cancels a booking from the manage page', async ({ page, request }) => {
  const date = await findBookableDate(request, 2);
  const avail = await (await request.get(`${API_URL}/v1/public/availability`, { params: { tenant: SLUG, date, party_size: 2 } })).json();
  const slot = avail.slots.at(-1);
  const hold = await (await request.post(`${API_URL}/v1/public/booking-holds`, { data: { tenant: SLUG, start: slot.start, party_size: 2 } })).json();
  const booking = await (
    await request.post(`${API_URL}/v1/public/bookings`, {
      data: {
        hold_token: hold.hold_token,
        guest: { name: 'Cancel Tester', email: uniqueEmail('cancel') },
        policy_accepted: true,
        consent_version: '2026-11-v1',
      },
    })
  ).json();

  await page.goto(`/manage/${booking.manage_token}`);
  await expect(page.getByRole('heading', { name: 'Manage booking' })).toBeVisible();
  await expect(page.getByText('Confirmed')).toBeVisible();

  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByRole('heading', { name: 'Cancel this booking?' })).toBeVisible();
  await page.getByLabel(/Reason/).fill('Plans changed');
  await page.getByRole('button', { name: 'Yes, cancel booking' }).click();

  await expect(page.getByText('Your booking has been cancelled.')).toBeVisible();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Make a new booking' })).toBeVisible();
});
