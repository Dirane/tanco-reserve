import { describe, expect, it } from 'vitest';
import { clamp, durationOptions, splitDuration } from './duration';

describe('duration options', () => {
  it('lists multiples of the base up to the maximum', () => {
    expect(durationOptions(60, 240)).toEqual([60, 120, 180, 240]);
    expect(durationOptions(30, 100)).toEqual([30, 60, 90]);
  });
  it('falls back to the base when there is no (or a smaller) maximum', () => {
    expect(durationOptions(60, null)).toEqual([60]);
    expect(durationOptions(60, 30)).toEqual([60]);
    expect(durationOptions(0, 100)).toEqual([]);
  });
  it('caps very long lists', () => {
    expect(durationOptions(15, 43200)).toHaveLength(48);
  });
  it('splits minutes for labels', () => {
    expect(splitDuration(90)).toEqual({ days: 0, hours: 1, minutes: 30 });
    expect(splitDuration(2880)).toEqual({ days: 2, hours: 48, minutes: 0 });
    expect(clamp(9, 1, 4)).toBe(4);
    expect(clamp(0, 1, 4)).toBe(1);
  });
});
