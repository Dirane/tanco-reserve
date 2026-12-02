import { describe, expect, it } from 'vitest';
import { addMonth, billingTermsSchema, discountFor, offersOccasions, plansForIndustry, promotionCreateSchema, promotionProblem, quoteTerm, termEnd } from '../src';

describe('billing rules', () => {
  const plans = [
    { id: 'basic', industry: null, active: true },
    { id: 'old', industry: null, active: false },
    { id: 'clinic', industry: 'medical', active: true },
    { id: 'hidden-salon', industry: 'salon', active: false },
  ];

  it("a business type's own active plans replace the defaults; otherwise the defaults", () => {
    expect(plansForIndustry(plans, 'medical').map((p) => p.id)).toEqual(['clinic']);
    expect(plansForIndustry(plans, 'restaurant').map((p) => p.id)).toEqual(['basic']);
    // Only hidden own plans: falls back to the defaults.
    expect(plansForIndustry(plans, 'salon').map((p) => p.id)).toEqual(['basic']);
    expect(plansForIndustry(plans, null).map((p) => p.id)).toEqual(['basic']);
  });

  it('discounts never exceed the price', () => {
    expect(discountFor(5000, { kind: 'PERCENT', value: 20 })).toBe(1000);
    expect(discountFor(2500, { kind: 'AMOUNT', value: 1000 })).toBe(1000);
    expect(discountFor(2500, { kind: 'AMOUNT', value: 9999 })).toBe(2500);
    expect(discountFor(2500, null)).toBe(0);
  });

  it('promotion validity: on/off, dates, limit, plans', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    const base = { active: true, startsAt: null, endsAt: null, maxRedemptions: null, redemptionCount: 0, planIds: [] as string[] };
    expect(promotionProblem(base, 'p', now)).toBeNull();
    expect(promotionProblem({ ...base, active: false }, 'p', now)).toBe('inactive');
    expect(promotionProblem({ ...base, startsAt: '2026-07-01T00:00:00Z' }, 'p', now)).toBe('notStarted');
    expect(promotionProblem({ ...base, endsAt: '2026-06-01T00:00:00Z' }, 'p', now)).toBe('ended');
    expect(promotionProblem({ ...base, maxRedemptions: 2, redemptionCount: 2 }, 'p', now)).toBe('usedUp');
    expect(promotionProblem({ ...base, planIds: ['other'] }, 'p', now)).toBe('wrongPlan');
  });

  it('codes are upper-cased; a percentage is at most 100', () => {
    expect(promotionCreateSchema.parse({ code: 'spring-24', kind: 'PERCENT', value: 25 }).code).toBe('SPRING-24');
    expect(promotionCreateSchema.safeParse({ code: 'BIG', kind: 'PERCENT', value: 150 }).success).toBe(false);
    expect(promotionCreateSchema.safeParse({ code: 'no spaces', kind: 'AMOUNT', value: 100 }).success).toBe(false);
  });

  it('addMonth keeps the day, clamped to the end of shorter months', () => {
    expect(addMonth(new Date('2026-01-31T10:00:00Z')).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonth(new Date('2026-12-15T00:00:00Z')).toISOString()).toBe('2027-01-15T00:00:00.000Z');
    expect(addMonth(new Date('2026-03-15T00:00:00Z'), -1).toISOString()).toBe('2026-02-15T00:00:00.000Z');
  });

  it('occasions are offered where they fit (not for medical or government)', () => {
    expect(offersOccasions('restaurant')).toBe(true);
    expect(offersOccasions(null)).toBe(true);
    expect(offersOccasions('hotel')).toBe(true);
    expect(offersOccasions('medical')).toBe(false);
    expect(offersOccasions('government')).toBe(false);
  });

  it('billing periods: discount on the monthly price, a promotion per covered month, free days only on top', () => {
    expect(quoteTerm({ priceMinor: 5000, months: 12, termDiscountPercent: 15, bonusDays: 14 })).toMatchObject({
      subtotalMinor: 60000,
      termDiscountMinor: 9000,
      promoDiscountMinor: 0,
      totalMinor: 51000,
      perMonthMinor: 4250,
      bonusDays: 14,
    });
    // 20% code for 2 months on a 3-month period with 5% off: (5000 × 0.95) × 20% × 2.
    const q = quoteTerm({ priceMinor: 5000, months: 3, termDiscountPercent: 5, promo: { kind: 'PERCENT', value: 20, durationMonths: 2 } });
    expect(q).toMatchObject({ termDiscountMinor: 750, promoDiscountMinor: 1900, promoMonths: 2, totalMinor: 12350 });
    // A code "forever" covers every month; months left (renewals) cap it; totals never go below zero.
    expect(quoteTerm({ priceMinor: 2500, months: 6, termDiscountPercent: 0, promo: { kind: 'AMOUNT', value: 500, durationMonths: null } }).promoDiscountMinor).toBe(3000);
    expect(quoteTerm({ priceMinor: 2500, months: 6, termDiscountPercent: 0, promo: { kind: 'AMOUNT', value: 500, durationMonths: 3 }, promoMonthsLeft: 1 }).promoDiscountMinor).toBe(500);
    expect(quoteTerm({ priceMinor: 2500, months: 1, termDiscountPercent: 0, promo: { kind: 'PERCENT', value: 100, durationMonths: 1 } }).totalMinor).toBe(0);
  });

  it('a period ends N months on plus free days; the period list is validated', () => {
    expect(termEnd(new Date('2026-01-31T00:00:00Z'), 1, 14).toISOString()).toBe('2026-03-14T00:00:00.000Z');
    expect(billingTermsSchema.parse({ terms: [{ months: 12, discountPercent: 15, active: true }, { months: 1, discountPercent: 0, active: true }] }).terms.map((t) => t.months)).toEqual([1, 12]);
    expect(billingTermsSchema.safeParse({ terms: [{ months: 1, discountPercent: 0, active: false }] }).success).toBe(false);
    expect(billingTermsSchema.safeParse({ terms: [{ months: 3, discountPercent: 5, active: true }, { months: 3, discountPercent: 0, active: true }] }).success).toBe(false);
    expect(billingTermsSchema.safeParse({ terms: [{ months: 1, discountPercent: 51, active: true }] }).success).toBe(false);
  });
});
