/** Colour helpers for restaurant accent theming with WCAG contrast guarantees. */

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return 1;
  const la = luminance(ra);
  const lb = luminance(rb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function isHexColor(v: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(v);
}

function mix(hex: string, target: [number, number, number], amount: number): string {
  const rgb = hexToRgb(hex) ?? [0, 0, 0];
  return rgbToHex([0, 1, 2].map((i) => rgb[i]! + (target[i]! - rgb[i]!) * amount) as [number, number, number]);
}

/** Darken until the colour reaches `min` contrast against white (for text/buttons). */
export function ensureContrastOnWhite(hex: string, min = 4.5): string {
  let c = hex;
  for (let i = 0; i < 20 && contrastRatio(c, '#ffffff') < min; i++) c = mix(c, [0, 0, 0], 0.08);
  return c;
}

/** Page background (globals.css --canvas); accent text also sits on it, not only on white. */
export const CANVAS = '#faf7f2';

/**
 * Darken until the accent reaches `min` contrast as text on every surface it is used on:
 * white cards, the cream canvas and its own soft tint (badges, selected chips).
 */
export function ensureAccentContrast(hex: string, min = 4.5): string {
  let c = hex;
  const ok = (x: string) => ['#ffffff', CANVAS, mix(x, [255, 255, 255], 0.88)].every((bg) => contrastRatio(x, bg) >= min);
  for (let i = 0; i < 30 && !ok(c); i++) c = mix(c, [0, 0, 0], 0.05);
  return c;
}

/** CSS variables for a business accent colour. Falls back to the Tanco brand. */
export function accentVars(accent: string | null | undefined): Record<string, string> {
  if (!accent || !isHexColor(accent)) return {};
  const base = ensureAccentContrast(accent, 4.5);
  const ink = contrastRatio(base, '#ffffff') >= 4.5 ? '#ffffff' : '#1f1a17';
  return {
    '--accent': base,
    '--accent-hover': mix(base, [0, 0, 0], 0.12),
    '--accent-ink': ink,
    '--accent-soft': mix(base, [255, 255, 255], 0.88),
    '--focus': base,
  };
}
