import { describe, expect, it } from 'vitest';
import { createServiceSchema } from '@tanco/shared';
import { defaultDraft, draftFieldFor, draftToPayload, errorTabs, issuesToErrors, majorToMinor, previewQuote, tabErrors, validateDraft } from './service-form';

describe('service editor model', () => {
  it('defaults per booking model are valid for the shared schema', () => {
    for (const m of ['TIME_SLOT', 'CAPACITY_SESSION', 'RESOURCE_WINDOW', 'NIGHTLY_STAY'] as const) {
      const d = { ...defaultDraft(m, 'EUR'), name: 'Test' };
      expect(createServiceSchema.safeParse(draftToPayload(d, 'create')).success, m).toBe(true);
      expect(validateDraft(d, 'create')).toEqual({});
    }
    expect(defaultDraft('NIGHTLY_STAY').priceUnit).toBe('PER_NIGHT');
    expect(defaultDraft('RESOURCE_WINDOW').maxDurationMinutes).toBe(480);
  });

  it('parses money strictly', () => {
    expect(majorToMinor('45')).toBe(4500);
    expect(majorToMinor('45.5')).toBe(4550);
    expect(majorToMinor('1,200.99')).toBe(120099);
    expect(Number.isNaN(majorToMinor('4.555'))).toBe(true);
    expect(Number.isNaN(majorToMinor('abc'))).toBe(true);
  });

  it('validates and maps errors to fields and tabs', () => {
    const d = { ...defaultDraft('TIME_SLOT'), name: '', price: 'x' };
    expect(validateDraft(d, 'create').price).toBeTruthy();
    const e = validateDraft({ ...d, price: '10' }, 'create');
    expect(e.name).toBeTruthy();
    expect([...errorTabs(e)]).toEqual(['general']);
    const stay = { ...defaultDraft('NIGHTLY_STAY'), name: 'Room', minNights: 5, maxNights: 2 };
    expect(validateDraft(stay, 'create').maxNights).toBeTruthy();
    expect(validateDraft({ ...defaultDraft('TIME_SLOT'), name: 'x', paymentMode: 'DEPOSIT', deposit: '' }, 'create').deposit).toBeTruthy();
  });

  it('reports every tab with problems, and errors per tab for step-by-step creation', () => {
    const d = { ...defaultDraft('TIME_SLOT'), name: '', price: 'x' };
    const e = validateDraft(d, 'create');
    expect(e.price).toBe('Enter an amount like 25 or 25.50');
    expect(e.name).toBeTruthy();
    expect(errorTabs(e)).toEqual(new Set(['general', 'pricing']));
    expect(Object.keys(tabErrors(e, 'general'))).toEqual(['name']);
    expect(Object.keys(tabErrors(e, 'pricing'))).toEqual(['price']);
    expect(tabErrors(e, 'availability')).toEqual({});
  });

  it('maps API VALIDATION_ERROR paths to draft fields', () => {
    expect(draftFieldFor('priceMinor')).toBe('price');
    expect(draftFieldFor('depositPercent')).toBe('deposit');
    expect(draftFieldFor('intakeFields.2.key')).toBe('intakeFields');
    const errs = issuesToErrors([{ path: ['taxRateBps'], message: 'bad' }, { path: 'links', message: 'dup' }]);
    expect(errs).toEqual({ taxPercent: 'bad', links: 'dup' });
    expect(errorTabs(errs)).toEqual(new Set(['pricing', 'resources']));
  });

  it('live quote preview follows the shared quoteFor rules', () => {
    const slot = { ...defaultDraft('TIME_SLOT'), price: '50', taxPercent: '10' };
    const q1 = previewQuote(slot, { quantity: 1 })!;
    expect(q1.total_minor).toBe(5500);
    expect(q1.due_now_minor).toBe(0);
    const rental = { ...defaultDraft('RESOURCE_WINDOW'), price: '12', durationMinutes: 60, paymentMode: 'FULL_PREPAY' as const };
    const q2 = previewQuote(rental, { quantity: 2, durationMinutes: 150 })!;
    expect(q2.subtotal_minor).toBe(12 * 100 * 3 * 2);
    expect(q2.due_now_minor).toBe(q2.total_minor);
    const stay = { ...defaultDraft('NIGHTLY_STAY'), price: '150', deposit: '20' };
    const q3 = previewQuote(stay, { quantity: 1, nights: 3 })!;
    expect(q3.total_minor).toBe(45000);
    expect(q3.due_now_minor).toBe(9000);
    const fixed = { ...defaultDraft('TIME_SLOT'), price: '30', paymentMode: 'DEPOSIT' as const, depositKind: 'fixed' as const, deposit: '50' };
    expect(previewQuote(fixed, { quantity: 1 })!.due_now_minor).toBe(3000);
    expect(previewQuote({ ...slot, price: 'oops' }, { quantity: 1 })).toBeNull();
  });
});
