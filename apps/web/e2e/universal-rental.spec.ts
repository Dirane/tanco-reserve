import { test, expect } from '@playwright/test';
import { continueButton, fillDetails, findService, findSlotDate, noHorizontalScroll } from './universal-helpers';

test('RESOURCE_WINDOW: duration + quantity steppers → start time with "N left" → book on a phone', async ({ page, request }) => {
  const { service } = await findService(request, 'city-bike-rentals', (s) => s.model === 'RESOURCE_WINDOW' && s.payment_mode !== 'DEPOSIT' && s.payment_mode !== 'FULL_PREPAY', 'is an hourly rental paid on arrival');
  const longer = (service.max_duration_minutes ?? service.duration_minutes) > service.duration_minutes;
  const qty = service.max_quantity > 1 ? 2 : 1;
  const { date } = await findSlotDate(request, 'city-bike-rentals', service.id, { quantity: qty, duration_minutes: service.duration_minutes * (longer ? 2 : 1) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/city-bike-rentals/s/${service.id}`);
  if (longer) await page.getByRole('button', { name: 'Increase How long?' }).click();
  if (qty > 1) await page.getByRole('button', { name: 'Increase How many?' }).click();
  await page.getByLabel('Another date').fill(date);
  const slot = page.getByRole('group', { name: 'Times' }).getByRole('button').filter({ hasText: /left/ }).first();
  await slot.click();
  await expect(slot).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/^Total \$/).first()).toBeVisible();
  await noHorizontalScroll(page);
  await continueButton(page).click();
  await fillDetails(page, service, 'rental');
  await page.getByRole('button', { name: /Confirm booking|Send request/ }).click();
  await expect(page.getByRole('heading', { name: /You're booked!|Request received/ })).toBeVisible();
  await expect(page.getByText(qty > 1 ? '2 items' : '1 item')).toBeVisible();
});
