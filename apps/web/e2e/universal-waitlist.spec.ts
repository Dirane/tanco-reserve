import { test, expect } from '@playwright/test';
import { API_URL, uniqueEmail } from './helpers';
import { axe, findService } from './universal-helpers';

test('join the waitlist from a fully booked day, see the status page and leave', async ({ page, request }) => {
  const { service } = await findService(request, 'luxe-hair-studio', (s) => s.model === 'TIME_SLOT', 'is a time slot');
  // Make the next day look fully booked (availability is the only mocked call; the waitlist API is real).
  await page.route(/\/v1\/public\/services\/[^/]+\/availability/, (route) =>
    route.fulfill({ json: { service_id: service.id, date: new URL(route.request().url()).searchParams.get('date'), time_zone: 'UTC', duration_minutes: 60, reason: null, slots: [] } }),
  );
  await page.goto(`/luxe-hair-studio/s/${service.id}`);
  await expect(page.getByText('No times left', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Join the waitlist' }).click();
  const form = page.getByRole('region', { name: 'Join the waitlist' });
  await expect(form.getByRole('heading', { name: 'Join the waitlist' })).toBeFocused();
  await form.getByRole('button', { name: 'Join the waitlist' }).click();
  await expect(form.getByText('Please enter your name.')).toBeVisible();
  await form.getByLabel('Name', { exact: true }).fill('Waitlist Tester');
  await form.getByLabel('Email', { exact: true }).fill(uniqueEmail('waitlist'));
  await form.getByRole('button', { name: 'Join the waitlist' }).click();
  await expect(page.getByText("You're on the waitlist")).toBeVisible();
  await axe(page);

  await page.getByRole('link', { name: 'View your waitlist spot' }).click();
  await expect(page.getByRole('heading', { name: 'Your waitlist spot' })).toBeVisible();
  await expect(page.getByText('Waiting', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Leave the waitlist' }).click();
  await page.getByRole('button', { name: 'Yes, leave the waitlist' }).click();
  await expect(page.getByText("You've left the waitlist.")).toBeVisible();
});

test('waitlist status from the API and an expired claim link', async ({ page, request }) => {
  const { service } = await findService(request, 'peak-fitness', (s) => s.model === 'CAPACITY_SESSION', 'is a class');
  const date = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const res = await request.post(`${API_URL}/v1/public/waitlist`, {
    data: { tenant: 'peak-fitness', service_id: service.id, date, party_size: 1, guest: { name: 'API Waiter', email: uniqueEmail('wl-api') } },
  });
  expect(res.status()).toBe(201);
  const { token } = await res.json();
  await page.goto(`/peak-fitness/waitlist/${token}`);
  await expect(page.getByRole('heading', { name: 'Your waitlist spot' })).toBeVisible();
  await expect(page.getByText(service.name)).toBeVisible();
  await axe(page);

  await page.goto('/peak-fitness/claim/not-a-real-hold-token');
  await expect(page.getByText('This offer has ended')).toBeVisible();
});
