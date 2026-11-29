import { test, expect } from '@playwright/test';
import { latestInbox } from './helpers';
import { axe } from './universal-helpers';

/** Business quick links under the booking page header, and "Find my booking". */
test('restaurant page: menu, directions, call, hours, website and Instagram links', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/bella-trattoria');
  const links = page.getByRole('navigation', { name: 'Quick links' });
  const menu = links.getByRole('link', { name: /^Menu/ });
  await expect(menu).toHaveAttribute('href', 'https://bella-trattoria.example/menu');
  await expect(menu).toHaveAttribute('target', '_blank');
  await expect(menu).toHaveAttribute('rel', /noopener/);
  await expect(links.getByRole('link', { name: /^Directions/ })).toHaveAttribute('href', /google\.com\/maps\/search\/\?api=1&query=1450/);
  await expect(links.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+13125550142');
  await expect(links.getByRole('link', { name: /^Instagram/ })).toHaveAttribute('href', 'https://www.instagram.com/bellatrattoria/');

  const hours = links.getByRole('button', { name: 'Hours' });
  await expect(hours).toHaveAttribute('aria-expanded', 'false');
  await hours.click();
  await expect(hours).toHaveAttribute('aria-expanded', 'true');
  const panel = page.getByRole('region', { name: 'Booking hours' });
  await expect(panel.locator('dt')).toHaveCount(7);
  await expect(panel.getByText('Monday')).toBeVisible();
  await axe(page);
  await hours.click();
  await expect(panel).toBeHidden();
});

test('service business: industry wording ("Price list") and links on a phone without page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/luxe-hair-studio');
  const links = page.getByRole('navigation', { name: 'Quick links' });
  await expect(links.getByRole('link', { name: /^Price list/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.goto('/harbor-view-inn');
  await expect(page.getByRole('navigation', { name: 'Quick links' }).getByRole('link', { name: /^Rates/ })).toBeVisible();
});

test('embedded widget shows only "Find my booking"', async ({ page }) => {
  await page.goto('/luxe-hair-studio?embed=1');
  const links = page.getByRole('navigation', { name: 'Quick links' });
  await expect(links.getByRole('link', { name: 'Find my booking' })).toHaveAttribute('href', /\/luxe-hair-studio\/find\?embed=1/);
  await expect(links.getByRole('link')).toHaveCount(1);
});

test('find my booking: validates the email, emails the manage link, reveals nothing about unknown emails', async ({ page, request }) => {
  await page.goto('/bella-trattoria');
  await page.getByRole('navigation', { name: 'Quick links' }).getByRole('link', { name: 'Find my booking' }).click();
  await expect(page).toHaveURL(/\/bella-trattoria\/find$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Find your booking' })).toBeVisible();
  await axe(page);

  const email = page.getByLabel('Email');
  await email.fill('not-an-email');
  await page.getByRole('button', { name: 'Email my booking links' }).click();
  await expect(page.getByText('Enter a valid email address, like name@example.com.')).toBeVisible();
  await expect(email).toBeFocused();

  await email.fill('maria@example.com');
  await page.getByRole('button', { name: 'Email my booking links' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(/If maria@example\.com has upcoming bookings at Bella Trattoria/)).toBeVisible();
  const msg = await latestInbox(request, 'maria@example.com');
  expect(msg.subject).toContain('Your booking at Bella Trattoria');
  expect(msg.body).toMatch(/\/manage\/[A-Za-z0-9_-]{20,}/);

  // Unknown email: the same confirmation, so nobody can probe who has booked.
  await page.getByRole('button', { name: 'Use a different email' }).click();
  await page.getByLabel('Email').fill('nobody-here@example.com');
  await page.getByRole('button', { name: 'Email my booking links' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
});

test('settings: manager edits booking page links with validation', async ({ page, request }) => {
  const { staffLogin } = await import('./helpers');
  await staffLogin(page, request, 'manager@salon.demo.tanco');
  await page.goto('/dashboard/settings/restaurant');
  const ig = page.getByLabel(/^Instagram username/);
  await expect(ig).toHaveValue('@luxehairstudio');
  const site = page.getByLabel(/^Website/);
  await site.fill('javascript:alert(1)');
  await page.getByRole('button', { name: 'Save changes' }).first().click();
  await expect(page.getByText('Enter a full web address starting with https://')).toBeVisible();
  await site.fill('https://luxe-hair-studio.example');
  await page.getByRole('button', { name: 'Save changes' }).first().click();
  await expect(page.getByText('Enter a full web address starting with https://')).toBeHidden();
});
