import { test, expect } from '@playwright/test';
import { axe } from './universal-helpers';

/** Public entry pages: landing, sign-in, get started. Layout, menu bar, responsiveness and accessibility. */
const WIDTHS = [320, 390, 768, 1024, 1440];

for (const path of ['/', '/get-started', '/login', '/signup']) {
  test(`${path} has no horizontal scroll from 320 to 1440 px and passes axe`, async ({ page }) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
    await axe(page);
  });
}

test('landing: desktop menu bar links to sections, sign-in and get started', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' }).first();
  await expect(nav.getByRole('link', { name: 'Features' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeHidden();
  await nav.getByRole('link', { name: 'Live demos' }).click();
  await expect(page.getByRole('heading', { name: 'Try it as a customer' })).toBeInViewport();
  await page.getByRole('link', { name: 'Book at Luxe Hair Studio' }).click();
  await expect(page).toHaveURL(/\/luxe-hair-studio$/);
  await page.goto('/');
  await page.getByRole('banner').getByRole('link', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/get-started$/);
});

test('landing: phone menu opens, closes with Escape and navigates', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Open menu' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const menu = page.locator('#site-menu');
  await expect(menu).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await menu.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('sign in: demo account fills the form and the password can be shown', async ({ page }) => {
  await page.goto('/login');
  await page.getByText('Use a demo account').click();
  await page.getByRole('button', { name: /manager@salon\.demo\.tanco/ }).click();
  await expect(page.getByLabel('Work email')).toHaveValue('manager@salon.demo.tanco');
  const pwd = page.getByLabel('Password', { exact: true });
  await expect(pwd).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(pwd).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test('get started: empty submit shows field errors', async ({ page }) => {
  await page.goto('/signup');
  const submit = page.getByRole('button', { name: 'Create account' });
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText(/^To continue, add your business name, choose the kind of business/)).toBeVisible();
  await submit.click({ force: true });
  await expect(page.getByText('Please check the highlighted fields.')).toBeVisible();
  await expect(page.getByText('Choose the kind of business.')).toBeVisible();
  await expect(page.getByLabel('Business name')).toHaveAttribute('aria-invalid', 'true');
});

test('pricing FAQ: answers are collapsed until a question is opened (keyboard too)', async ({ page }) => {
  await page.goto('/#pricing');
  const q = page.getByText('Can I pay for several months at once?');
  const a = page.getByText('Yes. Pay for 3, 6 or 12 months and save up to 15%.');
  await expect(a).toBeHidden();
  await q.click();
  await expect(a).toBeVisible();
  await q.focus();
  await page.keyboard.press('Enter');
  await expect(a).toBeHidden();
});

test('landing menu marks the section being read as current', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' }).first();
  const current = nav.locator('[aria-current="location"]');
  await expect(current).toHaveCount(0); // hero: no section yet

  await nav.getByRole('link', { name: 'Features' }).click();
  await expect(current).toHaveText('Features');

  await page.evaluate(() => window.scrollTo(0, document.getElementById('how')!.offsetTop - 40));
  await expect(current).toHaveText('How it works');

  await page.evaluate(() => window.scrollTo(0, document.getElementById('demos')!.offsetTop - 40));
  await expect(current).toHaveText('Live demos');

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(current).toHaveText('Pricing');

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(current).toHaveCount(0);
});
