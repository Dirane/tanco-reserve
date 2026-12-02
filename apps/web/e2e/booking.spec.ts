import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { SLUG, chooseSearch, findBookableDate, latestInbox, uniqueEmail } from './helpers';

test.describe('diner booking', () => {
  test('books a table on a 390px phone and lands on the confirmation', async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const date = await findBookableDate(request, 2);
    const email = uniqueEmail('mobile');

    await page.goto(`/${SLUG}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Bella Trattoria' })).toBeVisible();
    await expect(page.getByText(/Times shown in Chicago time/)).toBeVisible();
    await chooseSearch(page, 2, date);

    const firstSlot = page.locator('[role="group"] button[aria-pressed]').filter({ hasText: /\d:\d\d (AM|PM)/ }).first();
    await firstSlot.click();

    await expect(page.getByRole('timer')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Mobile Tester');
    await page.getByLabel('Email', { exact: true }).fill(email);
    // Special occasion: one tap, no typing.
    await page.getByRole('group', { name: /Special occasion/ }).getByText('Birthday').click();
    await expect(page.getByRole('radio', { name: 'Birthday' })).toBeChecked();
    await page.getByLabel(/I agree to the booking and cancellation policy/).check();
    await page.getByRole('button', { name: 'Confirm booking' }).click();

    await expect(page).toHaveURL(/\/bella-trattoria\/confirmed\?token=/);
    await expect(page.getByRole('heading', { name: "You're booked!" })).toBeVisible();
    await expect(page.getByText('Birthday', { exact: true })).toBeVisible();
    await expect(page.getByText(/^TR-[A-Z0-9]{6}$/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add to calendar' })).toHaveAttribute('href', /\/ics$/);

    // No horizontal scrolling at 390px.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Dev inbox received the confirmation email.
    const msg = await latestInbox(request, email);
    expect(`${msg.subject} ${msg.body}`).toMatch(/Bella Trattoria|confirm/i);
  });

  test('keyboard-only booking with no serious axe violations', async ({ page, request }) => {
    const date = await findBookableDate(request, 2);
    await page.goto(`/${SLUG}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Bella Trattoria' })).toBeVisible();

    const axe = async () => {
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious, JSON.stringify(serious.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })), null, 2)).toEqual([]);
    };
    await axe();

    // Party size via keyboard.
    await page.getByRole('button', { name: '2 guests' }).focus();
    await page.keyboard.press('Enter');
    await page.getByLabel('Another date').focus();
    await page.getByLabel('Another date').fill(date);

    // Tab to the first time slot and press Enter.
    const slot = page.locator('[role="group"] button[aria-pressed]').filter({ hasText: /\d:\d\d (AM|PM)/ }).first();
    await expect(slot).toBeVisible();
    await slot.focus();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('timer')).toBeVisible();
    await axe();

    await page.getByLabel('Name', { exact: true }).focus();
    await page.keyboard.type('Keyboard Tester');
    await page.keyboard.press('Tab');
    await page.keyboard.type(uniqueEmail('kbd'));
    // Submit without accepting the policy -> inline error, focus moves to the checkbox.
    await page.getByRole('button', { name: 'Confirm booking' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Please accept the booking policy to continue.')).toBeVisible();
    await expect(page.getByLabel(/I agree to the booking/)).toBeFocused();
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Confirm booking' }).focus();
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', { name: "You're booked!" })).toBeVisible();
    await axe();
  });

  test('restaurant in draft shows a friendly message', async ({ page }) => {
    await page.goto('/sushi-kaze');
    await expect(page.getByText('Not taking online bookings yet')).toBeVisible();
  });
});
