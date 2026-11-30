import { test, expect } from '@playwright/test';
import { axe, continueButton, fillDetails, findService, findStayDates, longDate, paySimulated } from './universal-helpers';

test('NIGHTLY_STAY: keyboard date-range picker → rooms → 20% deposit → paid', async ({ page, request }) => {
  const { service } = await findService(request, 'harbor-view-inn', (s) => s.model === 'NIGHTLY_STAY', 'is a room type');
  const nights = Math.max(2, service.min_nights);
  const { checkIn, checkOut } = await findStayDates(request, 'harbor-view-inn', service.id, nights);
  await page.goto(`/harbor-view-inn/s/${service.id}`);
  await expect(page.getByText(/Check-in from/)).toBeVisible();
  const grid = page.getByRole('grid');
  await expect(grid).toBeVisible();
  // The summary says what to do next in the stay's own words.
  await expect(page.getByText('Choose your dates to continue.').first()).toBeVisible();

  // Navigate to the arrival month with the keyboard (PageDown) and pick both dates with Enter.
  const cell = (iso: string) => grid.getByRole('button', { name: new RegExp(`^${longDate(iso)},`) });
  await grid.locator('button[tabindex="0"]').focus();
  for (let i = 0; i < 3 && !(await cell(checkIn).isVisible()); i++) await page.keyboard.press('PageDown');
  await cell(checkIn).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Now pick your departure date')).toBeVisible();
  for (let i = 0; i < nights; i++) await page.keyboard.press('ArrowRight');
  await expect(cell(checkOut)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText(`${nights} nights`).first()).toBeVisible();
  await expect(page.getByText(/^Available — /)).toBeVisible();
  await axe(page);

  await continueButton(page).click();
  await expect(page.getByText(/Pay \$[\d.,]+ now, \$[\d.,]+ on arrival\./)).toBeVisible();
  await fillDetails(page, service, 'stay');
  await page.getByRole('button', { name: /Continue to payment/ }).click();
  await paySimulated(page);
  await expect(page.getByText('Check-in', { exact: true })).toBeVisible();
  await expect(page.getByText('Check-out', { exact: true })).toBeVisible();
});

test('NIGHTLY_STAY: minimum stay message', async ({ page, request }) => {
  const { service } = await findService(request, 'harbor-view-inn', (s) => s.model === 'NIGHTLY_STAY' && s.min_nights > 1, 'has a minimum stay');
  const { checkIn } = await findStayDates(request, 'harbor-view-inn', service.id, service.min_nights);
  const calendarLoaded = page.waitForResponse((r) => r.url().includes('/stay-calendar') && r.ok());
  await page.goto(`/harbor-view-inn/s/${service.id}`);
  await calendarLoaded;
  const grid = page.getByRole('grid');
  await expect(grid).toBeVisible();
  const cell = (iso: string) => grid.getByRole('button', { name: new RegExp(`^${longDate(iso)},`) });
  await expect(grid.getByRole('button').first()).toBeVisible();
  for (let i = 0; i < 3 && !(await cell(checkIn).isVisible()); i++) await page.getByRole('button', { name: 'Next month' }).click();
  await cell(checkIn).click();
  const next = new Date(Date.parse(`${checkIn}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  if (!(await cell(next).isVisible())) await page.getByRole('button', { name: 'Next month' }).click();
  await cell(next).click();
  await expect(page.getByText(new RegExp(`Stays need at least ${service.min_nights} nights`))).toBeVisible();
});
