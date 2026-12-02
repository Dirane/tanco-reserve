import { test, expect, type Page } from '@playwright/test';
import { uniqueEmail } from './helpers';
import { continueButton, findService, findSlotDate } from './universal-helpers';

/** The booking submit stays muted until the booking can go through, and always says what is missing. */
async function toDetails(page: Page, slug: string, serviceId: string, date: string) {
  await page.goto(`/${slug}/s/${serviceId}`);
  await expect(page.getByText('Choose a time to continue.')).toBeVisible();
  await page.getByLabel('Another date').fill(date);
  await page.getByRole('group', { name: 'Times' }).getByRole('button').first().click();
  await expect(page.getByText('Choose a time to continue.')).toBeHidden();
  await continueButton(page).click();
  await expect(page.getByRole('timer')).toBeVisible();
}

test('submit is muted until details, required questions and terms are complete', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { service } = await findService(request, 'sparkle-auto-spa', (s) => s.model === 'TIME_SLOT' && s.intake_fields.some((f) => f.required), 'has a required question');
  const { date } = await findSlotDate(request, 'sparkle-auto-spa', service.id);
  await toDetails(page, 'sparkle-auto-spa', service.id, date);

  const submit = page.locator('form[aria-labelledby="svc-details-heading"] button[type="submit"]');
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('To continue, add your name, add an email or phone number, answer the required questions, and accept the booking terms.')).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill('Constraint Tester');
  await page.getByLabel('Email', { exact: true }).fill(uniqueEmail('constraints'));
  const plate = service.intake_fields.find((f) => f.required)!;
  await page.getByLabel(new RegExp(`^${plate.label}`)).fill('AB12 CDE');
  await expect(page.getByText('To continue, accept the booking terms.')).toBeVisible();
  await expect(submit).toHaveAttribute('aria-disabled', 'true');

  // Clicking the muted button explains and moves focus to the unticked terms box (no silent dead button).
  await submit.click({ force: true }); // Playwright skips aria-disabled buttons; people can still click them
  const terms = page.getByLabel(/I agree to the booking, cancellation and payment terms/);
  await expect(terms).toBeFocused();
  await expect(page.getByRole('alert').filter({ hasText: /terms|policy/i }).first()).toBeVisible();

  await terms.check();
  await expect(submit).not.toHaveAttribute('aria-disabled');
  await expect(page.getByText("Everything's ready. Check your details, then confirm.")).toBeVisible();

  await terms.uncheck();
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
});

test('dropdowns use the theme, not the system highlight, and focus rings follow the accent', async ({ page }) => {
  await page.goto('/signup');
  const select = page.getByLabel('Currency');
  const appearance = await select.evaluate((el) => getComputedStyle(el).appearance);
  expect(appearance).toBe('base-select');
  // Focus ring colour comes from --focus, which follows the brand (or the business accent on booking pages).
  const focus = await select.evaluate((el) => getComputedStyle(el).getPropertyValue('--focus').trim());
  expect(focus).toBe('#a3402a');
});
