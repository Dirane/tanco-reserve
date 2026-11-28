import { DateTime, Interval } from 'luxon';

/**
 * Availability engine (pure, no I/O). The API loads the data, this decides.
 * All instants are UTC; wall-clock times are interpreted in the restaurant's IANA zone.
 */

export interface EnginePeriod {
  name?: string;
  weekday: number; // ISO weekday, 1 = Monday ... 7 = Sunday
  startTime: string; // HH:mm, first seating
  endTime: string; // HH:mm, last seating
}

export interface EngineTable {
  id: string;
  name?: string;
  areaId: string;
  minSeats: number;
  maxSeats: number;
  onlineBookable: boolean;
}

export interface EngineBusy {
  tableId: string;
  start: Date;
  end: Date;
}

export interface EngineRules {
  slotMinutes: number;
  maxDaysAhead: number;
  minNoticeMinutes: number;
  minParty: number;
  maxParty: number;
  turnTimes: Record<string, number>;
}

export interface AvailabilityInput {
  date: string; // YYYY-MM-DD in restaurant local time
  zone: string;
  now: Date;
  partySize: number;
  areaId?: string;
  rules: EngineRules;
  periods: EnginePeriod[];
  closures: string[]; // YYYY-MM-DD
  tables: EngineTable[];
  bookableAreaIds?: string[]; // areas open to online booking; undefined = all
  busy: EngineBusy[];
  /** Staff bookings may ignore online party limits and notice (never table conflicts). */
  staff?: boolean;
}

export type UnavailableReason =
  | 'CLOSED'
  | 'OUTSIDE_BOOKING_WINDOW'
  | 'PARTY_TOO_LARGE'
  | 'PARTY_TOO_SMALL'
  | 'NO_SERVICE'
  | 'NO_TABLE_FITS';

export interface Slot {
  start: string; // ISO UTC
  end: string; // ISO UTC
  label_local: string; // e.g. "7:00 PM"
  local_time: string; // HH:mm
  period?: string;
  tableId: string;
}

export interface AvailabilityResult {
  date: string;
  timeZone: string;
  partySize: number;
  turnMinutes: number;
  reason?: UnavailableReason;
  slots: Slot[];
}

export const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHHMM = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Turn time for a party size from keys like "1-2", "3-4". Falls back to the largest bucket. */
export function turnMinutesFor(partySize: number, turnTimes: Record<string, number>): number {
  let fallback = 90;
  let maxHi = -1;
  for (const [range, minutes] of Object.entries(turnTimes)) {
    const [lo, hi] = range.split('-').map(Number) as [number, number];
    if (partySize >= lo && partySize <= hi) return minutes;
    if (hi > maxHi) {
      maxHi = hi;
      fallback = minutes;
    }
  }
  return fallback;
}

/** Candidate local start times for one period, skipping wall times that do not exist (DST gap). */
export function candidates(date: string, period: EnginePeriod, zone: string, step: number): DateTime[] {
  const out: DateTime[] = [];
  for (let m = toMin(period.startTime); m <= toMin(period.endTime); m += step) {
    const wall = toHHMM(m);
    const t = DateTime.fromISO(`${date}T${wall}`, { zone });
    if (!t.isValid || t.toFormat('HH:mm') !== wall) continue; // spring-forward gap
    // Fall-back hour: the wall time happens twice. Offer it once, at its first occurrence.
    const earlier = t.minus({ hours: 1 });
    out.push(earlier.toFormat('HH:mm') === wall ? earlier : t);
  }
  return out;
}

function busyIndex(busy: EngineBusy[]): Map<string, Interval[]> {
  const map = new Map<string, Interval[]>();
  for (const b of busy) {
    const iv = Interval.fromDateTimes(DateTime.fromJSDate(b.start), DateTime.fromJSDate(b.end));
    const list = map.get(b.tableId) ?? [];
    list.push(iv);
    map.set(b.tableId, list);
  }
  return map;
}

/** Best fit: the smallest free table that seats the party. Interval.overlaps is half-open. */
export function freeTable(win: Interval, tables: EngineTable[], busy: Map<string, Interval[]>) {
  return [...tables]
    .sort((a, b) => a.maxSeats - b.maxSeats || a.minSeats - b.minSeats || a.id.localeCompare(b.id))
    .find((t) => !(busy.get(t.id) ?? []).some((b) => b.overlaps(win)));
}

export function eligibleTables(input: Pick<AvailabilityInput, 'tables' | 'partySize' | 'areaId' | 'bookableAreaIds' | 'staff'>) {
  return input.tables.filter(
    (t) =>
      t.minSeats <= input.partySize &&
      input.partySize <= t.maxSeats &&
      (input.staff || t.onlineBookable) &&
      (!input.areaId || t.areaId === input.areaId) &&
      (input.staff || !input.bookableAreaIds || input.bookableAreaIds.includes(t.areaId)),
  );
}

export function computeAvailability(input: AvailabilityInput): AvailabilityResult {
  const { date, zone, rules, partySize } = input;
  const turnMinutes = turnMinutesFor(partySize, rules.turnTimes);
  const base = { date, timeZone: zone, partySize, turnMinutes, slots: [] as Slot[] };

  if (!input.staff) {
    if (partySize > rules.maxParty) return { ...base, reason: 'PARTY_TOO_LARGE' };
    if (partySize < rules.minParty) return { ...base, reason: 'PARTY_TOO_SMALL' };
  }
  const day = DateTime.fromISO(date, { zone });
  const today = DateTime.fromJSDate(input.now).setZone(zone).startOf('day');
  if (!day.isValid || day < today || day.diff(today, 'days').days > rules.maxDaysAhead)
    return { ...base, reason: 'OUTSIDE_BOOKING_WINDOW' };
  if (input.closures.includes(date)) return { ...base, reason: 'CLOSED' };

  const periods = input.periods.filter((p) => p.weekday === day.weekday);
  if (periods.length === 0) return { ...base, reason: 'NO_SERVICE' };

  const tables = eligibleTables(input);
  if (tables.length === 0) return { ...base, reason: 'NO_TABLE_FITS' };

  const busy = busyIndex(input.busy);
  const earliest = DateTime.fromJSDate(input.now).plus({ minutes: input.staff ? 0 : rules.minNoticeMinutes });
  const seen = new Set<string>();
  const slots: Slot[] = [];

  for (const period of periods) {
    for (const start of candidates(date, period, zone, rules.slotMinutes)) {
      if (start < earliest) continue;
      const iso = start.toUTC().toISO()!;
      if (seen.has(iso)) continue;
      const end = start.plus({ minutes: turnMinutes });
      const table = freeTable(Interval.fromDateTimes(start, end), tables, busy);
      if (!table) continue;
      seen.add(iso);
      slots.push({
        start: iso,
        end: end.toUTC().toISO()!,
        label_local: start.toFormat('h:mm a'),
        local_time: start.toFormat('HH:mm'),
        period: period.name,
        tableId: table.id,
      });
    }
  }
  slots.sort((a, b) => a.start.localeCompare(b.start));
  return { ...base, slots };
}

/**
 * Re-check one specific start time (used when creating a hold: never trust the client).
 * Returns the best table or null.
 */
export function pickTable(input: AvailabilityInput & { start: string }): { table: EngineTable; start: Date; end: Date } | null {
  const result = computeAvailability(input);
  const startIso = DateTime.fromISO(input.start).toUTC().toISO();
  const slot = result.slots.find((s) => s.start === startIso);
  if (!slot) return null;
  const table = input.tables.find((t) => t.id === slot.tableId)!;
  return { table, start: new Date(slot.start), end: new Date(slot.end) };
}

/** Staff path (walk-ins, phone, moves): any start time, best free table or a requested one. */
export function findFreeTableAt(args: {
  start: Date;
  partySize: number;
  turnMinutes: number;
  tables: EngineTable[];
  busy: EngineBusy[];
  tableId?: string;
}): EngineTable | null {
  const start = DateTime.fromJSDate(args.start);
  const win = Interval.fromDateTimes(start, start.plus({ minutes: args.turnMinutes }));
  const candidatesList = args.tableId
    ? args.tables.filter((t) => t.id === args.tableId)
    : eligibleTables({ tables: args.tables, partySize: args.partySize, staff: true });
  return freeTable(win, candidatesList, busyIndex(args.busy)) ?? null;
}
