import { describe, expect, it } from 'vitest';
import { contrastRatio, ensureContrastOnWhite, isHexColor } from './color';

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
});
