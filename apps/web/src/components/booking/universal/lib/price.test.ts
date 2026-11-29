import { describe, expect, it } from 'vitest';
import type { PublicService } from '@/lib/types-public';
import { paymentTerms, previewQuote, priceLabel, requiresPrepayment } from './price';

const base: PublicService = {
  id: 's1', name: 'Colour', description: null, category: null, model: 'TIME_SLOT', duration_minutes: 60, max_duration_minutes: null,
  price: { amount_minor: 12000, currency: 'USD', unit: 'FLAT' }, tax_rate_bps: 0, payment_mode: 'DEPOSIT', deposit_minor: 3000, deposit_percent: null,
  requires_approval: false, max_quantity: 1, min_nights: 1, max_nights: 30, check_in_time: '15:00', check_out_time: '11:00', fulfillment: 'IN_PERSON',
  cancel_cutoff_minutes: 1440, max_days_ahead: 90, intake_fields: [], staff: [],
};

describe('price labels', () => {
  it('reads by unit', () => {
    expect(priceLabel(base)).toEqual({ kind: 'flat', amount: 12000, currency: 'USD' });
    expect(priceLabel({ ...base, price: { ...base.price, unit: 'PER_UNIT_TIME' } }).kind).toBe('perHour');
    expect(priceLabel({ ...base, duration_minutes: 30, price: { ...base.price, unit: 'PER_UNIT_TIME' } })).toMatchObject({ kind: 'perMinutes', minutes: 30 });
    expect(priceLabel({ ...base, duration_minutes: 1440, price: { ...base.price, unit: 'PER_UNIT_TIME' } }).kind).toBe('perDay');
    expect(priceLabel({ ...base, price: { ...base.price, unit: 'PER_NIGHT' } })).toMatchObject({ kind: 'perNight', from: true });
    expect(priceLabel({ ...base, price: { ...base.price, amount_minor: 0 } }).kind).toBe('free');
  });
});

describe('quote preview and payment terms', () => {
  it('fixed deposit: pay now and balance on arrival', () => {
    const q = previewQuote(base, { quantity: 1 });
    expect(q.total_minor).toBe(12000);
    expect(paymentTerms(q)).toEqual({ kind: 'deposit', now: 3000, later: 9000 });
  });
  it('percentage deposit on nightly stays with tax', () => {
    const stay = { ...base, model: 'NIGHTLY_STAY' as const, price: { amount_minor: 20000, currency: 'USD', unit: 'PER_NIGHT' as const }, tax_rate_bps: 1000, deposit_minor: null, deposit_percent: 20 };
    const q = previewQuote(stay, { quantity: 1, nightly: [{ date: '2027-06-10', priceMinor: 20000 }, { date: '2027-06-11', priceMinor: 25000 }] });
    expect(q.subtotal_minor).toBe(45000);
    expect(q.tax_minor).toBe(4500);
    expect(q.total_minor).toBe(49500);
    expect(paymentTerms(q)).toEqual({ kind: 'deposit', now: 9900, later: 39600 });
  });
  it('hourly rentals multiply units by quantity', () => {
    const bike = { ...base, model: 'RESOURCE_WINDOW' as const, price: { amount_minor: 1500, currency: 'USD', unit: 'PER_UNIT_TIME' as const }, payment_mode: 'PAY_ON_ARRIVAL' as const };
    const q = previewQuote(bike, { quantity: 2, durationMinutes: 180 });
    expect(q.total_minor).toBe(9000);
    expect(paymentTerms(q)).toEqual({ kind: 'payLater', total: 9000 });
    expect(requiresPrepayment(bike)).toBe(false);
  });
  it('full prepay and free', () => {
    const pre = previewQuote({ ...base, payment_mode: 'FULL_PREPAY' }, { quantity: 1 });
    expect(paymentTerms(pre)).toEqual({ kind: 'full', now: 12000 });
    expect(paymentTerms(previewQuote({ ...base, payment_mode: 'FREE', price: { ...base.price, amount_minor: 0 } }, { quantity: 1 }))).toEqual({ kind: 'free' });
    expect(requiresPrepayment(base)).toBe(true);
  });
});
