import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3001';
export const SLUG = 'bella-trattoria';

export const uniqueEmail = (prefix: string) => `${prefix}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.com`;

/** Find the first date (from tomorrow) with at least one online slot for the party size. */
export async function findBookableDate(request: APIRequestContext, partySize = 2): Promise<string> {
  for (let i = 1; i <= 14; i++) {
    const d = new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
    const res = await request.get(`${API_URL}/v1/public/availability`, { params: { tenant: SLUG, date: d, party_size: partySize } });
    if (res.ok()) {
      const body = await res.json();
      if (body.slots?.length) return d;
    }
  }
  throw new Error('No bookable date in the next 14 days — is the demo seeded?');
}

/** Select party size + date on the booking page (date via the "Another date" input). */
export async function chooseSearch(page: Page, partySize: number, date: string) {
  await page.getByRole('button', { name: new RegExp(`^${partySize} guests?$`) }).click();
  await page.getByLabel('Another date').fill(date);
}

/** Read the newest simulated message for a recipient from the dev inbox API. */
export async function latestInbox(request: APIRequestContext, to: string, channel = 'email') {
  let item: { subject?: string; body?: string } | undefined;
  await expect
    .poll(
      async () => {
        const res = await request.get(`${API_URL}/v1/dev/inbox`, { params: { to, channel, limit: 5 } });
        item = res.ok() ? (await res.json()).items?.[0] : undefined;
        return !!item;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return item!;
}

/** Log in through the UI; handles the MFA step by reading the code from the dev inbox. */
export async function staffLogin(page: Page, request: APIRequestContext, email: string, password = 'demo1234') {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const mfa = page.getByLabel('6-digit code');
  const today = page.getByRole('heading', { level: 1, name: /Today|Bookings/ });
  await expect(mfa.or(today)).toBeVisible();
  if (await mfa.isVisible()) {
    const msg = await latestInbox(request, email);
    const code = /\b(\d{6})\b/.exec(`${msg.subject ?? ''} ${msg.body ?? ''}`)?.[1];
    expect(code, 'MFA code in dev inbox').toBeTruthy();
    await mfa.fill(code!);
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
  }
  await expect(today).toBeVisible();
}
