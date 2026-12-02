import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { latestInbox, uniqueEmail } from './helpers';

const SHOTS = process.env.E2E_SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

/** Get started: plan → account → set up → pay for a period on the hosted page → back in setup with the plan active. */
test('a new business chooses a plan, signs up, pays for 12 months, then manages the plan', async ({ page }) => {
  await page.goto('/#pricing');
  const pricing = page.getByRole('region', { name: 'One flat monthly price' });
  for (const price of ['$25', '$50', '$100']) await expect(pricing.getByText(price, { exact: true })).toBeVisible();
  // The full comparison is one click away (collapsed under the plan cards).
  await pricing.locator('summary', { hasText: 'Compare plans' }).click();
  const compare = page.getByRole('table', { name: 'Compare plans' });
  await expect(compare.getByRole('row', { name: /Webhooks and API access/ }).getByRole('cell')).toHaveText(['Not included', 'Not included', 'Included']);
  await expect(compare.getByRole('row', { name: /Booking or per-guest fees/ }).getByRole('cell')).toHaveText(['None', 'None', 'None']);
  await shot(page, 'pricing');

  // Step 1: Get started → business type → plan.
  await page.getByRole('banner').getByRole('link', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/get-started$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Choose your plan' })).toBeVisible();
  const steps = page.getByRole('navigation', { name: 'Getting started' });
  await expect(steps.locator('[aria-current="step"]')).toContainText('Plan');
  await page.getByText('Restaurant / café').click();
  await expect(page.getByRole('heading', { name: 'Plans for Restaurant / café' })).toBeVisible();
  await shot(page, 'get-started');
  const gs = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(gs.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: 'Continue with Core' }).click();

  // Step 2: account (the plan is shown, the business type isn't asked again).
  await expect(page).toHaveURL(/\/signup\?industry=restaurant&plan=plan_core/);
  await expect(steps.locator('[aria-current="step"]')).toContainText('Account');
  await expect(page.getByText('Restaurant / café · Core · $50/month')).toBeVisible();
  await page.getByLabel('Business name').fill(`E2E Bistro ${Date.now() % 1_000_000}`);
  await page.getByLabel('Your name').fill('Bea Owner');
  await page.getByLabel('Work email').fill(uniqueEmail('e2e.billing'));
  await page.getByLabel('Password', { exact: true }).fill('a-long-passphrase-123');
  await page.getByRole('button', { name: 'Create account' }).click();

  // Step 3/4: setup, then Plan & payment (12 months, 15% off, 14 free days on top).
  await expect(page).toHaveURL(/\/dashboard\/setup/);
  await page.getByRole('button', { name: /Plan & payment/ }).click();
  await expect(page.getByRole('radio', { name: /Core/ })).toBeChecked();
  await page.getByText('12 months', { exact: true }).click();
  const summary = page.getByRole('complementary', { name: 'Order summary' });
  await expect(summary).toContainText('Core · $50/month × 12 months');
  await expect(summary).toContainText('15% off for 12 months');
  await expect(summary).toContainText('+14 days');
  await expect(summary.getByText('$510.00', { exact: true })).toBeVisible();
  await expect(summary).toContainText('No booking fees, no per-guest fees, nothing added on top.');
  await shot(page, 'payment-step');
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  const serious = scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious, JSON.stringify(serious.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })))).toEqual([]);
  await page.getByRole('button', { name: 'Pay $510.00 securely' }).click();

  // The payment provider's hosted page (simulated here).
  await expect(page).toHaveURL(/\/sim\/checkout\/cs_sim_/);
  await expect(page.getByText(/Core plan, 12 months/)).toBeVisible();
  await page.getByRole('button', { name: 'Pay $510.00' }).click();

  // Back in setup: confirmed by the provider's webhook, next step is going live.
  await expect(page).toHaveURL(/\/dashboard\/setup/);
  await expect(page.getByText('Payment received')).toBeVisible();
  await expect(page.getByText('Plan paid')).toBeVisible();

  await page.goto('/dashboard/settings/billing');
  await expect(page.getByRole('heading', { level: 1, name: 'Plan & billing' })).toBeVisible();
  await expect(page.getByText('Billed every 12 months')).toBeVisible();
  await expect(page.getByText(/Next renewal: \$510\.00 on /)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Your monthly bills' }).getByRole('row')).toHaveCount(2);
  await expect(page.getByRole('article', { name: 'Core' }).getByRole('button', { name: 'Your plan' })).toBeDisabled();

  await page.getByRole('button', { name: 'Switch to Pro' }).click();
  const dialog = page.getByRole('dialog', { name: 'Switch to Pro' });
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText("You're now on Pro")).toBeVisible();

  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await page.getByRole('dialog', { name: 'Cancel your plan?' }).getByRole('button', { name: 'Cancel plan' }).click();
  await expect(page.getByText(/Your plan ends on .+\. Nothing more will be charged\./)).toBeVisible();
  await page.getByRole('button', { name: 'Keep my plan' }).click();
  await expect(page.getByText('Your plan continues')).toBeVisible();
  await shot(page, 'billing');
});

test('cancelling on the payment page charges nothing and starts no plan', async ({ page }) => {
  await page.goto('/get-started?plan=plan_basic');
  await page.getByText('Salon / spa').click();
  await page.getByRole('button', { name: 'Continue with Basic' }).click();
  await page.getByLabel('Business name').fill(`E2E Salon ${Date.now() % 1_000_000}`);
  await page.getByLabel('Your name').fill('Sal Owner');
  await page.getByLabel('Work email').fill(uniqueEmail('e2e.cancelpay'));
  await page.getByLabel('Password', { exact: true }).fill('a-long-passphrase-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard\/setup/);
  await page.getByRole('button', { name: /Plan & payment/ }).click();
  await expect(page.getByRole('radio', { name: /Basic/ })).toBeChecked();
  await page.getByRole('button', { name: /^Pay \$25\.00 securely$/ }).click();
  await page.getByRole('button', { name: 'Decline payment' }).click();
  await expect(page.getByText("Payment didn't go through").or(page.getByText('Payment not completed'))).toBeVisible();
  await page.goto('/dashboard/settings/billing');
  await expect(page.getByText('Choose a plan', { exact: true })).toBeVisible();
  await expect(page.getByText('No bills yet.')).toBeVisible();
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
  await page.getByRole('navigation', { name: 'Platform console' }).getByRole('link', { name: 'Plans & pricing' }).click();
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
