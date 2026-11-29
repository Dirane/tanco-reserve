import { describe, expect, it } from 'vitest';
import { accentVars, CANVAS, contrastRatio, ensureContrastOnWhite, isHexColor } from './color';

describe('accent colour accessibility', () => {
  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });
  it('validates hex colours', () => {
    expect(isHexColor('#B4532A')).toBe(true);
    expect(isHexColor('red')).toBe(false);
  });
  it('darkens a too-light accent until it meets AA (4.5:1) on white', () => {
    const fixed = ensureContrastOnWhite('#FFD966');
    expect(contrastRatio(fixed, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
  it('keeps an accent that already passes', () => {
    expect(ensureContrastOnWhite('#0F766E').toLowerCase()).toBe('#0f766e');
  });
  it('accent text meets AA on white, the cream canvas and its own soft tint (regression: #c64b0a was 4.45:1 on canvas)', () => {
    for (const brand of ['#c64b0a', '#F56B16', '#087E89', '#ffcc00', '#0F766E']) {
      const v = accentVars(brand);
      for (const bg of ['#ffffff', CANVAS, v['--accent-soft']!]) expect(contrastRatio(v['--accent']!, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
