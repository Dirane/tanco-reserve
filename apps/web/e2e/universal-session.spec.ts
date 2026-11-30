import { test, expect } from '@playwright/test';
import { axe, continueButton, fillDetails, findService } from './universal-helpers';

test('CAPACITY_SESSION: week view with seats meter → book 2 spots → manage → cancel', async ({ page, request }) => {
  const { service } = await findService(request, 'peak-fitness', (s) => s.model === 'CAPACITY_SESSION' && s.payment_mode !== 'FULL_PREPAY' && s.payment_mode !== 'DEPOSIT', 'is a class paid on arrival');
  await page.goto(`/peak-fitness/s/${service.id}`);
  await expect(page.getByRole('heading', { level: 2, name: service.name })).toBeVisible();
  if (service.max_quantity > 1) await page.getByRole('button', { name: 'Increase How many spots?' }).click();

  // Book next week or later: a class later today can be inside the online-cancellation cutoff, which would
  // (correctly) disable "Cancel booking" and make this test depend on the time of day. Sundays skip two weeks.
  for (let i = 0; i < (new Date().getDay() === 0 ? 2 : 1); i++) {
    await page.getByRole('button', { name: 'Next week' }).first().click();
    await page.waitForLoadState('networkidle');
  }
  // Page forward until a week has a bookable class.
  const select = page.getByRole('button', { name: /^Select / }).and(page.locator(':not([disabled])'));
  for (let i = 0; i < 4 && !(await select.first().isVisible().catch(() => false)); i++) {
    await page.getByRole('button', { name: 'Next week' }).first().click();
    await page.waitForLoadState('networkidle');
  }
  await expect(page.getByRole('meter').first()).toBeVisible();
  await axe(page);
  await select.first().click();
  await expect(page.getByRole('button', { name: /^Selected / })).toHaveAttribute('aria-pressed', 'true');
  await continueButton(page).click();

  await expect(page.getByRole('timer')).toBeVisible();
  await fillDetails(page, service, 'class');
  await page.getByRole('button', { name: /Confirm booking|Send request/ }).click();
  await expect(page.getByRole('heading', { name: /You're booked!|Request received/ })).toBeVisible();
  await expect(page.getByText(service.max_quantity > 1 ? '2 seats' : '1 seat')).toBeVisible();

  await page.getByRole('link', { name: 'Change or cancel' }).click();
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('button', { name: 'Yes, cancel booking' }).click();
  await expect(page.getByText('Your booking has been cancelled.')).toBeVisible();
});
