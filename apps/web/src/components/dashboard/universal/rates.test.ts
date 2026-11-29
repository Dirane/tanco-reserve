import { describe, expect, it } from 'vitest';
import { applyClick, dateRange, effectivePrices, isWeekendNight, monthGrid, ratesPayload, shiftMonth, weekendsInMonth } from './rates';

describe('rate calendar helpers', () => {
  it('builds a Monday-first 6-week grid', () => {
    const g = monthGrid('2027-02');
    expect(g).toHaveLength(42);
    expect(g[0]!.weekday).toBe(1);
    expect(g.filter((c) => c.inMonth)).toHaveLength(28);
    expect(g.find((c) => c.inMonth)!.date).toBe('2027-02-01');
  });

  it('selects inclusive ranges in either direction', () => {
    expect(dateRange('2027-03-30', '2027-04-02')).toEqual(['2027-03-30', '2027-03-31', '2027-04-01', '2027-04-02']);
    expect(dateRange('2027-04-02', '2027-03-31')).toEqual(['2027-03-31', '2027-04-01', '2027-04-02']);
  });

  it('weekend nights are Friday and Saturday', () => {
    expect(isWeekendNight('2027-06-04')).toBe(true); // Fri
    expect(isWeekendNight('2027-06-05')).toBe(true); // Sat
    expect(isWeekendNight('2027-06-06')).toBe(false); // Sun
    expect(weekendsInMonth('2027-06')).toEqual(['2027-06-04', '2027-06-05', '2027-06-11', '2027-06-12', '2027-06-18', '2027-06-19', '2027-06-25', '2027-06-26']);
  });

  it('click toggles, shift-click adds a range from the anchor', () => {
    let s = applyClick([], null, '2027-06-10', false);
    expect(s).toEqual({ selected: ['2027-06-10'], anchor: '2027-06-10' });
    s = applyClick(s.selected, s.anchor, '2027-06-13', true);
    expect(s.selected).toEqual(['2027-06-10', '2027-06-11', '2027-06-12', '2027-06-13']);
    s = applyClick(s.selected, s.anchor, '2027-06-11', false);
    expect(s.selected).toEqual(['2027-06-10', '2027-06-12', '2027-06-13']);
  });

  it('payload sets or clears (null) sorted unique dates; effective prices fall back to base', () => {
    expect(ratesPayload(['2027-06-05', '2027-06-04', '2027-06-05'], 18000)).toEqual({ rates: [{ date: '2027-06-04', priceMinor: 18000 }, { date: '2027-06-05', priceMinor: 18000 }] });
    expect(ratesPayload(['2027-06-04'], null).rates[0]!.priceMinor).toBeNull();
    const p = effectivePrices(['2027-06-04', '2027-06-06'], 15000, new Map([['2027-06-04', 18000]]));
    expect(p.get('2027-06-04')).toEqual({ price: 18000, overridden: true });
    expect(p.get('2027-06-06')).toEqual({ price: 15000, overridden: false });
    expect(shiftMonth('2027-12', 1)).toBe('2028-01');
  });
});
