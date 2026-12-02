import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { latestInbox, uniqueEmail } from './helpers';

const SHOTS = process.env.E2E_SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

/** Pricing on the website → signup with a plan → Plan & billing: switch plan with a promotion code, cancel, keep. */
test('a new business picks a plan on the website, then switches plan with a code and cancels', async ({ page }) => {
  await page.goto('/#pricing');
  const pricing = page.getByRole('region', { name: 'One flat monthly price' });
  await expect(pricing.getByRole('heading', { level: 3, name: 'Basic' })).toBeVisible();
  for (const price of ['$25', '$50', '$100']) await expect(pricing.getByText(price, { exact: true })).toBeVisible();
  await expect(pricing.getByText('No booking fees. No per-guest fees. Nothing added on top.').first()).toBeVisible();
  // Comparison table: ticks per plan, and every fee besides the monthly price is "None".
  const compare = page.getByRole('table', { name: 'Compare plans' });
  await expect(compare.getByRole('row', { name: /Webhooks and API access/ }).getByRole('cell')).toHaveText(['Not included', 'Not included', 'Included']);
  await expect(compare.getByRole('row', { name: /Booking or per-guest fees/ }).getByRole('cell')).toHaveText(['None', 'None', 'None']);
  await shot(page, 'pricing');

  await pricing.getByRole('article', { name: 'Core' }).getByRole('link', { name: 'Start free' }).click();
  await expect(page).toHaveURL(/\/signup\?plan=plan_core/);
  await page.getByLabel('Business name').fill(`E2E Bistro ${Date.now() % 1_000_000}`);
  await page.getByText('Restaurant / café').click();
  await page.getByLabel('Your name').fill('Bea Owner');
  await page.getByLabel('Work email').fill(uniqueEmail('e2e.billing'));
  await page.getByLabel('Password', { exact: true }).fill('a-long-passphrase-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard\/setup/);

  await page.goto('/dashboard/settings/billing');
  await expect(page.getByRole('heading', { level: 1, name: 'Plan & billing' })).toBeVisible();
  await expect(page.getByText('Free trial', { exact: true })).toBeVisible();
  await expect(page.getByText(/Free until .+\. Then \$50\.00 a month\./)).toBeVisible();
  await expect(page.getByRole('article', { name: 'Core' }).getByRole('button', { name: 'Your plan' })).toBeDisabled();

  await page.getByRole('button', { name: 'Switch to Pro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Switch to Pro' });
  await expect(dialog.getByText("That's the whole price: no booking fees and no extra charges.")).toBeVisible();
  await dialog.getByRole('textbox', { name: /Promotion code/ }).fill('nope123');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.getByText('This code is not valid')).toBeVisible();
  await dialog.getByRole('textbox', { name: /Promotion code/ }).fill('welcome20');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.getByText(/WELCOME20: 20% off for 3 months\. You pay \$80\.00 a month while it lasts\./)).toBeVisible();
  await shot(page, 'billing-dialog');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText("You're now on Pro")).toBeVisible();
  await expect(page.getByRole('article', { name: 'Pro' }).getByRole('button', { name: 'Your plan' })).toBeVisible();
  await expect(page.getByText(/Code WELCOME20: 20% off/)).toBeVisible();

  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await page.getByRole('dialog', { name: 'Cancel your plan?' }).getByRole('button', { name: 'Cancel plan' }).click();
  await expect(page.getByText(/Your plan ends on .+\. Nothing more will be charged\./)).toBeVisible();
  await page.getByRole('button', { name: 'Keep my plan' }).click();
  await expect(page.getByText('Your plan continues')).toBeVisible();
  await shot(page, 'billing');
});

async function platformSignIn(page: Page, request: APIRequestContext, email: string) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('demo1234');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('6-digit code')).toBeVisible();
  let code = '';
  for (let i = 0; i < 30 && !code; i++) {
    const msg = await latestInbox(request, email);
    code = /\b(\d{6})\b/.exec(`${msg?.subject ?? ''} ${msg?.body ?? ''}`)?.[1] ?? '';
    if (!code) await page.waitForTimeout(300);
  }
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/platform/);
}

test('Tanco admin sees revenue, gives a business type its own plan and creates a promotion code', async ({ page, request }) => {
  await platformSignIn(page, request, 'admin@tanco.demo');
  await page.getByRole('navigation', { name: 'Platform console sections' }).getByRole('button', { name: 'Billing' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plans & billing' })).toBeVisible();
  await expect(page.getByText('Monthly revenue')).toBeVisible();
  const plans = page.getByRole('table', { name: 'Subscription plans' });
  await expect(plans.getByRole('row', { name: /Core/ }).first()).toContainText('$50');
  await shot(page, 'platform-billing');

  // A plan of its own for auto services (hidden right away so the demo is unchanged for other tests).
  const name = `Garage ${Date.now() % 100_000}`;
  await page.getByRole('button', { name: 'Add plan' }).click();
  const planDialog = page.getByRole('dialog', { name: 'Add a plan' });
  await planDialog.getByLabel('Plan name').fill(name);
  await planDialog.getByLabel('Offered to').selectOption('auto');
  await planDialog.getByLabel('Monthly price (USD)').fill('35');
  await planDialog.getByLabel('Highlights').fill('Online booking\nReminders');
  await planDialog.getByLabel('Text message reminders').check();
  await planDialog.getByLabel('Shown to businesses').uncheck();
  await planDialog.getByRole('button', { name: 'Add plan' }).click();
  await expect(page.getByText(`${name} added`)).toBeVisible();
  const row = plans.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText('Auto services');
  await expect(row).toContainText('$35');
  await expect(row).toContainText('Hidden');
  await row.getByRole('button', { name: `Delete ${name}` }).click();
  await page.getByRole('dialog', { name: `Delete ${name}?` }).getByRole('button', { name: 'Delete plan' }).click();
  await expect(row).toHaveCount(0);

  const code = `E2E${Date.now() % 1_000_000}`;
  await page.getByRole('button', { name: 'New promotion' }).click();
  const promo = page.getByRole('dialog', { name: 'New promotion' });
  await promo.getByRole('textbox', { name: 'Code' }).fill(code);
  await promo.getByLabel('Amount off (USD)').check();
  await promo.getByLabel('Value').fill('10');
  await promo.getByLabel('Number of bills').fill('2');
  await promo.getByRole('button', { name: 'New promotion' }).click();
  await expect(page.getByText(`${code} created`)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Promotion codes' }).getByRole('row', { name: new RegExp(code) })).toContainText('$10 off');
});
