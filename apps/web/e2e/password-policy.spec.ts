import { expect, test } from '@playwright/test';

/** Password policy feedback (NIST SP 800-63B-4): live checklist and strength meter on sign-up. */
test('sign-up shows the password checklist and strength as you type', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Sam Owner');
  await page.getByLabel('Work email').fill('sam@studio.test');
  const pw = page.getByLabel('Password', { exact: true });
  const feedback = page.locator('[id$="-feedback"]');

  await expect(feedback.getByText('Strength: —')).toBeVisible();
  await expect(feedback.getByText(/At least 15 characters/)).toBeVisible();
  await expect(feedback.getByText(/No symbols, numbers or capitals are required/)).toBeVisible();

  await pw.fill('password1234567');
  await expect(feedback.getByText('Strength: Weak')).toBeVisible();
  await expect(feedback.getByText(/Too common/)).toBeVisible();

  await pw.fill('samowner2026!!!');
  await expect(feedback.getByRole('listitem').filter({ hasText: "Doesn't use your name, email or business name" })).toContainText('not yet');

  await pw.fill('mango tree by the old well');
  await expect(feedback.getByText('Strength: Very strong')).toBeVisible();
  for (const item of await feedback.getByRole('listitem').all()) await expect(item).toContainText('done');
  await expect(pw).toHaveAttribute('aria-describedby', /-feedback/);
});

test('sign-up refuses a weak password before sending it', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Business name').fill('Policy Check Studio');
  await page.getByText('Salon / spa').click();
  await page.getByLabel('Your name').fill('Sam Owner');
  await page.getByLabel('Work email').fill('policy.check@studio.test');
  const pw = page.getByLabel('Password', { exact: true });
  await pw.fill('qwertyuiop12345');
  // The button stays inactive and says what's missing; pressing Enter still runs validation, which names the field.
  await expect(page.getByText('To continue, choose a password that passes every check.')).toBeVisible();
  await pw.press('Enter');
  await expect(page.getByText("Your password doesn't pass every check under the field yet.")).toBeVisible();
  await expect(page).toHaveURL(/\/signup/);
});
