/**
 * Auto-populate template v1. Applied by POST /v1/admin/setup/auto-populate.
 * Versioned so a restaurant records which template created its defaults.
 */
export const RESTAURANT_STYLES = ['casual', 'fine_dining', 'cafe'] as const;
export type RestaurantStyle = (typeof RESTAURANT_STYLES)[number];

export interface TemplateTableMixEntry {
  minSeats: number;
  maxSeats: number;
  share: number;
}

export const restaurantTemplateV1 = {
  version: 'v1',
  areas: ['Main room', 'Bar', 'Patio'],
  tableMix: {
    small: { minSeats: 1, maxSeats: 2, share: 0.4 },
    medium: { minSeats: 3, maxSeats: 4, share: 0.45 },
    large: { minSeats: 5, maxSeats: 6, share: 0.15 },
  } satisfies Record<string, TemplateTableMixEntry>,
  servicePeriods: [
    { name: 'Lunch', start: '12:00', end: '14:30', weekdays: [1, 2, 3, 4, 5, 6, 7] },
    { name: 'Dinner', start: '18:00', end: '22:30', weekdays: [1, 2, 3, 4, 5, 6, 7] },
  ],
  rules: {
    slotMinutes: 15,
    maxDaysAhead: 60,
    minNoticeMinutes: 120,
    minParty: 1,
    maxParty: 6,
    cancelCutoffMinutes: 120,
    depositFromPartySize: 6,
    depositPerGuestMinor: 1000,
    currency: 'USD',
    turnTimes: { '1-2': 75, '3-4': 90, '5-6': 120, '7-20': 150 } as Record<string, number>,
  },
  styleOverrides: {
    casual: {},
    fine_dining: { turnTimes: { '1-2': 105, '3-4': 120, '5-6': 150, '7-20': 180 } },
    cafe: { turnTimes: { '1-2': 45, '3-4': 60, '5-6': 75, '7-20': 90 } },
  } as Record<RestaurantStyle, { turnTimes?: Record<string, number> }>,
} as const;

export interface GeneratedTable {
  name: string;
  minSeats: number;
  maxSeats: number;
  area: string;
}

/** Deterministically generate tables T1..Tn from the template mix. */
export function generateTables(tableCount: number): GeneratedTable[] {
  const mix = Object.values(restaurantTemplateV1.tableMix);
  const counts = mix.map((m) => Math.floor(m.share * tableCount));
  let remaining = tableCount - counts.reduce((a, b) => a + b, 0);
  for (let i = 1; remaining > 0; i = (i + 1) % mix.length, remaining--) counts[i]!++;
  const areas = restaurantTemplateV1.areas;
  const out: GeneratedTable[] = [];
  let n = 1;
  mix.forEach((m, idx) => {
    for (let k = 0; k < counts[idx]!; k++) {
      // Small tables lean to the bar, large to the main room, the rest spread out.
      const area = idx === 0 && k % 3 === 2 ? areas[1] : idx === 1 && k % 4 === 3 ? areas[2] : areas[0];
      out.push({ name: `T${n++}`, minSeats: m.minSeats, maxSeats: m.maxSeats, area });
    }
  });
  return out;
}

export function turnTimesFor(style: RestaurantStyle): Record<string, number> {
  return { ...restaurantTemplateV1.rules.turnTimes, ...(restaurantTemplateV1.styleOverrides[style].turnTimes ?? {}) };
}
