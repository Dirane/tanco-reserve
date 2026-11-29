import { describe, expect, it } from 'vitest';
import { clampDate, dateStrip, daysBetween, groupByLocalDate, isNightInRange, monthGrid, moveDate, pickRangeDate, plusDays, weekStart, weekWindow } from './dates';

describe('date strip and week windows', () => {
  it('limits the strip to the booking window', () => {
    expect(dateStrip('2027-06-10', 90)).toHaveLength(14);
    expect(dateStrip('2027-06-10', 3)).toEqual(['2027-06-10', '2027-06-11', '2027-06-12', '2027-06-13']);
    expect(dateStrip('2027-06-10', 0)).toEqual(['2027-06-10']);
  });

  it('crosses month and year ends', () => {
    expect(plusDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(plusDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2); // across a DST change (dates are zone-free)
  });

  it('starts weeks on Monday and clips the window to today and the last bookable day', () => {
    expect(weekStart('2027-06-10')).toBe('2027-06-07'); // Thursday -> Monday
    expect(weekStart('2027-06-13')).toBe('2027-06-07'); // Sunday -> same Monday
    expect(weekWindow('2027-06-10', '2027-06-10', 90)).toEqual({ from: '2027-06-10', to: '2027-06-13', weekOf: '2027-06-07' });
    expect(weekWindow('2027-06-14', '2027-06-10', 90)).toEqual({ from: '2027-06-14', to: '2027-06-20', weekOf: '2027-06-14' });
    expect(weekWindow('2027-06-14', '2027-06-10', 5)).toEqual({ from: '2027-06-14', to: '2027-06-15', weekOf: '2027-06-14' });
  });
});

describe('month grid', () => {
  it('is Monday-first with null padding', () => {
    const g = monthGrid('2027-06'); // 1 June 2027 is a Tuesday
    expect(g[0]).toEqual([null, '2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05', '2027-06-06']);
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g.flat().filter(Boolean)).toHaveLength(30);
  });

  it('handles leap February', () => {
    expect(monthGrid('2028-02').flat().filter(Boolean)).toHaveLength(29);
  });
});

describe('range picking', () => {
  const opts = { minNights: 2, maxNights: 5, arrivalAllowed: (d: string) => d !== '2027-06-12' };

  it('first pick is the arrival, second the departure', () => {
    const a = pickRangeDate({ checkIn: null, checkOut: null }, '2027-06-10', opts);
    expect(a).toEqual({ range: { checkIn: '2027-06-10', checkOut: null }, issue: null });
    const b = pickRangeDate(a.range, '2027-06-13', opts);
    expect(b).toEqual({ range: { checkIn: '2027-06-10', checkOut: '2027-06-13' }, issue: null });
  });

  it('enforces min and max nights', () => {
    const r = { checkIn: '2027-06-10', checkOut: null };
    expect(pickRangeDate(r, '2027-06-11', opts).issue).toBe('minNights');
    expect(pickRangeDate(r, '2027-06-16', opts).issue).toBe('maxNights');
    expect(pickRangeDate(r, '2027-06-15', opts).issue).toBeNull();
  });

  it('departure may fall on a no-arrival day; arrival may not', () => {
    expect(pickRangeDate({ checkIn: null, checkOut: null }, '2027-06-12', opts).issue).toBe('arrivalNotAllowed');
    expect(pickRangeDate({ checkIn: '2027-06-10', checkOut: null }, '2027-06-12', opts).range.checkOut).toBe('2027-06-12');
  });

  it('picking on/before the arrival or after a full range starts over', () => {
    expect(pickRangeDate({ checkIn: '2027-06-10', checkOut: null }, '2027-06-08', opts).range).toEqual({ checkIn: '2027-06-08', checkOut: null });
    expect(pickRangeDate({ checkIn: '2027-06-10', checkOut: '2027-06-13' }, '2027-06-20', opts).range).toEqual({ checkIn: '2027-06-20', checkOut: null });
  });

  it('rejects ranges with a sold-out night', () => {
    const res = pickRangeDate({ checkIn: '2027-06-10', checkOut: null }, '2027-06-14', { ...opts, nightAvailable: (d) => d !== '2027-06-12' });
    expect(res.issue).toBe('unavailable');
    expect(res.range.checkOut).toBeNull();
  });

  it('counts nights arrival-inclusive, departure-exclusive', () => {
    const r = { checkIn: '2027-06-10', checkOut: '2027-06-12' };
    expect(isNightInRange('2027-06-10', r)).toBe(true);
    expect(isNightInRange('2027-06-11', r)).toBe(true);
    expect(isNightInRange('2027-06-12', r)).toBe(false);
  });
});

describe('keyboard movement', () => {
  it('follows the WAI-ARIA date grid keys', () => {
    expect(moveDate('2027-06-10', 'ArrowLeft')).toBe('2027-06-09');
    expect(moveDate('2027-06-10', 'ArrowDown')).toBe('2027-06-17');
    expect(moveDate('2027-06-10', 'Home')).toBe('2027-06-07');
    expect(moveDate('2027-06-10', 'End')).toBe('2027-06-13');
    expect(moveDate('2027-01-31', 'PageDown')).toBe('2027-02-28');
    expect(moveDate('2027-06-10', 'Tab')).toBeNull();
    expect(clampDate('2027-06-01', '2027-06-10', '2027-07-10')).toBe('2027-06-10');
  });
});

describe('grouping by local date', () => {
  it('uses the business time zone, not UTC', () => {
    const groups = groupByLocalDate(
      [{ start: '2027-06-11T03:00:00.000Z' }, { start: '2027-06-11T15:00:00.000Z' }],
      'America/Chicago',
    );
    expect(groups.map((g) => [g.date, g.items.length])).toEqual([
      ['2027-06-10', 1],
      ['2027-06-11', 1],
    ]);
  });
});
