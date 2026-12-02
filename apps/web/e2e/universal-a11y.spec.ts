import { test, expect } from '@playwright/test';
import { axe, findService, findSlotDate } from './universal-helpers';
import { uniqueEmail } from './helpers';

test('keyboard-only TIME_SLOT booking with axe scans at each step', async ({ page, request }) => {
  const { service } = await findService(request, 'luxe-hair-studio', (s) => s.model === 'TIME_SLOT' && s.payment_mode !== 'DEPOSIT' && s.payment_mode !== 'FULL_PREPAY' && !s.requires_approval && !s.intake_fields.some((f) => f.required), 'is a simple pay-on-arrival service');
  const { date } = await findSlotDate(request, 'luxe-hair-studio', service.id);

  await page.goto('/luxe-hair-studio');
  await axe(page);
  // Open the service from the catalog with the keyboard.
  await page.getByRole('link', { name: `Book ${service.name}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: service.name })).toBeVisible();
  await axe(page);

  await page.getByLabel('Another date').focus();
  await page.getByLabel('Another date').fill(date);
  const slot = page.getByRole('group', { name: 'Times' }).getByRole('button').first();
  await slot.focus();
  await page.keyboard.press('Enter');
  await expect(slot).toHaveAttribute('aria-pressed', 'true');
  // The selection and total are announced politely.
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: /^Selected .+Total \$/ })).toHaveCount(1);
  await page.getByRole('button', { name: /^Continue$/ }).locator('visible=true').first().focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Almost done' })).toBeFocused();
  await axe(page);
  await page.getByLabel('Name', { exact: true }).focus();
  await page.keyboard.type('Keyboard Tester');
  await page.keyboard.press('Tab');
  await page.keyboard.type(uniqueEmail('kbd-svc'));
  await page.getByRole('button', { name: 'Confirm booking' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel(/I agree to the booking/)).toBeFocused();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Confirm booking' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: "You're booked!" })).toBeVisible();
  await axe(page);
});

test('embed mode: no site chrome and a frame-ancestors allowlist', async ({ page, request }) => {
  const res = await request.get('/luxe-hair-studio?embed=1');
  expect(res.headers()['content-security-policy']).toMatch(/^frame-ancestors 'self'( https?:\/\/\S+)*$/);
  const plain = await request.get('/luxe-hair-studio');
  expect(plain.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
  await page.goto('/luxe-hair-studio?embed=1');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toHaveCount(0);
  const first = page.getByRole('link', { name: /^Book / }).first();
  await expect(first).toHaveAttribute('href', /embed=1/);
});

test('200% zoom (640 px CSS viewport) keeps the service flow usable without horizontal scroll', async ({ page, request }) => {
  const { service } = await findService(request, 'city-bike-rentals', (s) => s.model === 'RESOURCE_WINDOW', 'is a rental');
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto(`/city-bike-rentals/s/${service.id}`);
  await expect(page.getByRole('heading', { level: 2, name: service.name })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
