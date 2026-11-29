import { test, expect } from '@playwright/test';
import { axe, continueButton, fillDetails, findService, findSlotDate, noHorizontalScroll, paySimulated } from './universal-helpers';

test.describe('TIME_SLOT services', () => {
  test('salon catalog: grouped service cards with price units and deposit badge (320 px)', async ({ page, request }) => {
    const { catalog } = await findService(request, 'luxe-hair-studio', (s) => s.model === 'TIME_SLOT', 'is a time slot');
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/luxe-hair-studio');
    await expect(page.getByRole('heading', { level: 1, name: catalog.restaurant.name })).toBeVisible();
    await expect(page.getByText(/All times in .+ time \(/)).toBeVisible();
    await expect(page.getByText(/deposit$/).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /^Book / }).first()).toBeVisible();
    await noHorizontalScroll(page);
    await axe(page);
  });

  test('salon colour with deposit: staff preference → slot → hold → pay deposit → confirmed', async ({ page, request }) => {
    const { service } = await findService(request, 'luxe-hair-studio', (s) => s.model === 'TIME_SLOT' && s.payment_mode === 'DEPOSIT', 'takes a deposit');
    const { date } = await findSlotDate(request, 'luxe-hair-studio', service.id);
    await page.goto(`/luxe-hair-studio/s/${service.id}`);
    await expect(page.getByRole('heading', { level: 2, name: service.name })).toBeVisible();
    if (service.staff.length) await expect(page.getByRole('button', { name: 'Any available' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Another date').fill(date);
    const slot = page.getByRole('group', { name: 'Times' }).getByRole('button').first();
    await slot.click();
    await expect(slot).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Due now').first()).toBeVisible();
    await continueButton(page).click();

    await expect(page.getByRole('timer')).toBeVisible();
    await expect(page.getByText(/Pay \$[\d.,]+ now, \$[\d.,]+ on arrival\./)).toBeVisible();
    await fillDetails(page, service, 'deposit');
    await page.getByRole('button', { name: /Continue to payment/ }).click();
    await paySimulated(page);
    await expect(page.getByRole('heading', { name: 'Manage booking' })).toBeVisible();
    await expect(page.getByText(service.name).first()).toBeVisible();
  });

  test('dental new-patient exam needs approval → request received', async ({ page, request }) => {
    const { service } = await findService(request, 'bright-smile-dental', (s) => s.model === 'TIME_SLOT' && s.requires_approval, 'requires approval');
    const { date } = await findSlotDate(request, 'bright-smile-dental', service.id);
    await page.goto(`/bright-smile-dental/s/${service.id}`);
    await page.getByLabel('Another date').fill(date);
    await page.getByRole('group', { name: 'Times' }).getByRole('button').first().click();
    await continueButton(page).click();
    await expect(page.getByText('The business will confirm your request.')).toBeVisible();
    await fillDetails(page, service, 'approval');
    await page.getByRole('button', { name: /Send request|Continue to payment/ }).click();
    if (/sim\/checkout/.test(page.url())) await paySimulated(page);
    await expect(page.getByRole('heading', { name: /Request received|Manage booking/ })).toBeVisible();
    await expect(page.getByText('Awaiting approval').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Status' })).toBeVisible();
  });

  test('car wash intake field: required licence plate is validated client-side', async ({ page, request }) => {
    const { service } = await findService(request, 'sparkle-auto-spa', (s) => s.model === 'TIME_SLOT' && s.intake_fields.some((f) => f.required && f.type === 'text') && s.payment_mode !== 'DEPOSIT', 'has a required text intake field');
    const plate = service.intake_fields.find((f) => f.required && f.type === 'text')!;
    const { date } = await findSlotDate(request, 'sparkle-auto-spa', service.id);
    await page.goto(`/sparkle-auto-spa/s/${service.id}`);
    await page.getByLabel('Another date').fill(date);
    await page.getByRole('group', { name: 'Times' }).getByRole('button').first().click();
    await continueButton(page).click();
    await fillDetails(page, service, 'intake', { skipIntake: true });
    // The submit is muted (aria-disabled) until the question is answered; clicking it still explains why.
    await page.getByRole('button', { name: /Confirm booking|Continue to payment|Send request/ }).click({ force: true });
    await expect(page.getByText(`${plate.label} is required.`)).toBeVisible();
    await expect(page.getByLabel(new RegExp(`^${plate.label}`))).toBeFocused();
    await axe(page);
    await page.getByLabel(new RegExp(`^${plate.label}`)).fill('E2E 123');
    await page.getByRole('button', { name: /Confirm booking|Continue to payment|Send request/ }).click();
    if (/sim\/checkout/.test(page.url())) await paySimulated(page);
    await expect(page.getByRole('heading', { name: /You're booked!|Manage booking|Request received/ })).toBeVisible();
  });
});
