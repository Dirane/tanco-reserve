import { DateTime, Interval } from 'luxon';
import type { BookingModel } from '../constants';
import { candidates, toHHMM, toMin } from '../availability/engine';

/**
 * Universal availability engine (pure, no I/O) for TIME_SLOT, RESOURCE_WINDOW, CAPACITY_SESSION
 * and NIGHTLY_STAY services (docs/universal-design.md §2). The API loads data, this decides.
 * Instants are UTC; wall-clock times are interpreted in the business IANA zone.
 */

export interface UHours {
  weekday: number; // ISO weekday 1 = Monday
  startTime: string; // HH:mm opening
  endTime: string; // HH:mm closing (a booking must end by then)
}

export interface UResource {
  id: string;
  name?: string;
  type?: string;
  sortOrder?: number;
  /** Own working hours; undefined or empty = follows business hours. */
  hours?: UHours[];
}

export interface URole {
  role: string;
  resourceIds: string[];
}

/** An occupied interval. Allocation periods already include buffers. resourceId null = whole business. */
export interface UInterval {
  resourceId: string | null;
  start: Date;
  end: Date;
}

export interface UServiceRules {
  model: BookingModel;
  durationMinutes: number;
  maxDurationMinutes?: number | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  maxQuantity: number;
  minNights?: number;
  maxNights?: number;
  checkInTime?: string;
  checkOutTime?: string;
}

export type UReason =
  | 'OUTSIDE_BOOKING_WINDOW'
  | 'CLOSED'
  | 'NO_RESOURCES'
  | 'QUANTITY_TOO_LARGE'
  | 'INVALID_DURATION'
  | 'INVALID_DATES'
  | 'MIN_NIGHTS'
  | 'MAX_NIGHTS'
  | 'FULLY_BOOKED';

export interface SlotSearchInput {
  date: string; // YYYY-MM-DD local
  zone: string;
  now: Date;
  service: UServiceRules;
  businessHours: UHours[];
  closures: string[];
  resources: UResource[];
  roles: URole[];
  busy: UInterval[];
  blackouts: UInterval[];
  quantity: number;
  /** RESOURCE_WINDOW: requested length (multiple of durationMinutes). Default durationMinutes. */
  durationMinutes?: number;
  preferredResourceId?: string;
  /** Staff bookings skip notice, booking window and slot alignment (never conflicts). */
  staff?: boolean;
}

export interface USlot {
  start: string; // ISO UTC
  end: string;
  label_local: string; // "9:30 AM"
  local_time: string; // HH:mm
  remaining: number;
  /** Chosen resources, one per role (RESOURCE_WINDOW: quantity of the primary role). Internal. */
  resourceIds: string[];
}

export interface SlotSearchResult {
  date: string;
  timeZone: string;
  durationMinutes: number;
  reason?: UReason;
  slots: USlot[];
}

/* ---------------- helpers ---------------- */

/** Local wall time -> instant. A repeated (fall-back) wall time resolves to its first occurrence. */
function at(date: string, hhmm: string, zone: string) {
  const t = DateTime.fromISO(`${date}T${hhmm}`, { zone });
  const earlier = t.minus({ hours: 1 });
  return earlier.toFormat('yyyy-MM-dd HH:mm') === t.toFormat('yyyy-MM-dd HH:mm') ? earlier : t;
}

/** Opening intervals of one local day for a set of hours rows. */
export function dayIntervals(date: string, hours: UHours[], zone: string): Interval[] {
  const day = DateTime.fromISO(date, { zone });
  return hours
    .filter((h) => h.weekday === day.weekday && toMin(h.endTime) > toMin(h.startTime))
    .map((h) => Interval.fromDateTimes(at(date, h.startTime, zone), at(date, h.endTime, zone)))
    .filter((iv) => iv.isValid);
}

function effectiveHours(r: UResource, business: UHours[]) {
  return r.hours && r.hours.length > 0 ? r.hours : business;
}

function overlapsAny(list: UInterval[] | undefined, s: DateTime, e: DateTime) {
  if (!list) return false;
  const a = s.toMillis();
  const b = e.toMillis();
  return list.some((x) => x.start.getTime() < b && a < x.end.getTime());
}

function indexByResource(list: UInterval[]) {
  const byRes = new Map<string, UInterval[]>();
  const global: UInterval[] = [];
  for (const x of list) {
    if (x.resourceId === null) global.push(x);
    else {
      const l = byRes.get(x.resourceId) ?? [];
      l.push(x);
      byRes.set(x.resourceId, l);
    }
  }
  return { byRes, global };
}

/** Is [start, end) inside the resource's opening hours? sameInterval: one interval must hold both ends. */
function withinHours(r: UResource, business: UHours[], start: DateTime, end: DateTime, zone: string, sameInterval: boolean) {
  const hours = effectiveHours(r, business);
  const sDate = start.setZone(zone).toISODate()!;
  const sIvs = dayIntervals(sDate, hours, zone);
  if (sameInterval) return sIvs.some((iv) => iv.start! <= start && end <= iv.end!);
  // Rental: pick up during opening hours on the start day, return during opening hours on the end day.
  const eDate = end.setZone(zone).toISODate()!;
  const eIvs = dayIntervals(eDate, hours, zone);
  return sIvs.some((iv) => iv.start! <= start && start < iv.end!) && eIvs.some((iv) => iv.start! <= end && end <= iv.end!);
}

function busyMinutes(list: UInterval[] | undefined) {
  return (list ?? []).reduce((m, x) => m + (x.end.getTime() - x.start.getTime()) / 60_000, 0);
}

export function occupancy(service: Pick<UServiceRules, 'bufferBeforeMinutes' | 'bufferAfterMinutes'>, start: Date, end: Date) {
  return {
    start: new Date(start.getTime() - service.bufferBeforeMinutes * 60_000),
    end: new Date(end.getTime() + service.bufferAfterMinutes * 60_000),
  };
}

/**
 * Choose resources for [start, end): one free resource per role (primary role of a RESOURCE_WINDOW
 * needs `quantity`), all distinct. Least-loaded first, then sortOrder, name, id (deterministic).
 * Returns null when infeasible, plus how many combinations are left (`remaining`).
 */
export function chooseResources(
  input: Pick<SlotSearchInput, 'service' | 'businessHours' | 'resources' | 'roles' | 'busy' | 'blackouts' | 'quantity' | 'preferredResourceId' | 'zone' | 'staff'>,
  start: DateTime,
  end: DateTime,
): { resourceIds: string[]; remaining: number } | null {
  const { service } = input;
  const occ = occupancy(service, start.toJSDate(), end.toJSDate());
  const oS = DateTime.fromJSDate(occ.start);
  const oE = DateTime.fromJSDate(occ.end);
  const busy = indexByResource(input.busy);
  const black = indexByResource(input.blackouts);
  if (overlapsAny(black.global, start, end)) return null;
  const byId = new Map(input.resources.map((r) => [r.id, r]));
  const sameInterval = service.model !== 'RESOURCE_WINDOW';
  const window = service.model === 'RESOURCE_WINDOW';

  const roles = input.roles
    .map((role, i) => {
      let ids = role.resourceIds.filter((id) => byId.has(id));
      if (input.preferredResourceId && ids.includes(input.preferredResourceId)) ids = [input.preferredResourceId];
      const free = ids
        .map((id) => byId.get(id)!)
        .filter(
          (r) =>
            (input.staff || withinHours(r, input.businessHours, start, end, input.zone, sameInterval)) &&
            !overlapsAny(busy.byRes.get(r.id), oS, oE) &&
            !overlapsAny(black.byRes.get(r.id), oS, oE),
        )
        .sort(
          (a, b) =>
            busyMinutes(busy.byRes.get(a.id)) - busyMinutes(busy.byRes.get(b.id)) ||
            (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
            (a.name ?? '').localeCompare(b.name ?? '') ||
            a.id.localeCompare(b.id),
        );
      const need = window && i === 0 ? input.quantity : 1;
      return { role: role.role, free, need, order: i };
    })
    // Scarcest role first so greedy distinct assignment rarely fails.
    .sort((a, b) => a.free.length - a.need - (b.free.length - b.need) || a.order - b.order);

  if (roles.length === 0) return null;
  const used = new Set<string>();
  const picked: { order: number; ids: string[] }[] = [];
  let remaining = Number.POSITIVE_INFINITY;
  for (const r of roles) {
    const avail = r.free.filter((x) => !used.has(x.id));
    if (avail.length < r.need) return null;
    const ids = avail.slice(0, r.need).map((x) => x.id);
    ids.forEach((id) => used.add(id));
    picked.push({ order: r.order, ids });
    remaining = Math.min(remaining, avail.length);
  }
  picked.sort((a, b) => a.order - b.order);
  return { resourceIds: picked.flatMap((p) => p.ids), remaining: Number.isFinite(remaining) ? remaining : 0 };
}

function windowCheck(date: string, zone: string, now: Date, maxDaysAhead: number) {
  const day = DateTime.fromISO(date, { zone });
  const today = DateTime.fromJSDate(now).setZone(zone).startOf('day');
  return day.isValid && day >= today && day.diff(today, 'days').days <= maxDaysAhead;
}

/** Validate the requested duration for the model. Returns minutes or null. */
export function resolveDuration(service: UServiceRules, requested?: number): number | null {
  if (service.model !== 'RESOURCE_WINDOW') return service.durationMinutes;
  const d = requested ?? service.durationMinutes;
  const max = service.maxDurationMinutes ?? service.durationMinutes;
  if (d < service.durationMinutes || d > max || d % service.durationMinutes !== 0) return null;
  return d;
}

/* ---------------- TIME_SLOT and RESOURCE_WINDOW ---------------- */

export function computeSlots(input: SlotSearchInput): SlotSearchResult {
  const { date, zone, service } = input;
  const duration = resolveDuration(service, input.durationMinutes);
  const base: SlotSearchResult = { date, timeZone: zone, durationMinutes: duration ?? service.durationMinutes, slots: [] };
  if (duration === null) return { ...base, reason: 'INVALID_DURATION' };
  if (input.quantity < 1 || input.quantity > service.maxQuantity) return { ...base, reason: 'QUANTITY_TOO_LARGE' };
  if (!input.staff && !windowCheck(date, zone, input.now, service.maxDaysAhead)) return { ...base, reason: 'OUTSIDE_BOOKING_WINDOW' };
  if (input.closures.includes(date)) return { ...base, reason: 'CLOSED' };
  const roleIds = new Set(input.roles.flatMap((r) => r.resourceIds));
  const resources = input.resources.filter((r) => roleIds.has(r.id));
  if (input.roles.length === 0 || resources.length === 0) return { ...base, reason: 'NO_RESOURCES' };

  // Candidate starts: every opening interval of any eligible resource, stepped by the slot interval.
  const hourRows = new Map<string, UHours>();
  for (const r of resources) for (const h of effectiveHours(r, input.businessHours)) hourRows.set(`${h.weekday}|${h.startTime}|${h.endTime}`, h);
  const weekday = DateTime.fromISO(date, { zone }).weekday;
  const todays = [...hourRows.values()].filter((h) => h.weekday === weekday);
  if (todays.length === 0) return { ...base, reason: 'CLOSED' };

  const earliest = DateTime.fromJSDate(input.now).plus({ minutes: input.staff ? 0 : service.minNoticeMinutes });
  const window = service.model === 'RESOURCE_WINDOW';
  const seen = new Set<string>();
  const slots: USlot[] = [];
  for (const h of todays) {
    const lastStart = window ? toMin(h.endTime) - 1 : toMin(h.endTime) - duration;
    if (lastStart < toMin(h.startTime)) continue;
    const period = { weekday, startTime: h.startTime, endTime: toHHMM(lastStart) };
    for (const start of candidates(date, period, zone, service.slotIntervalMinutes)) {
      if (start < earliest) continue;
      const iso = start.toUTC().toISO()!;
      if (seen.has(iso)) continue;
      const end = start.plus({ minutes: duration });
      const pick = chooseResources(input, start, end);
      if (!pick) continue;
      seen.add(iso);
      slots.push({
        start: iso,
        end: end.toUTC().toISO()!,
        label_local: start.toFormat('h:mm a'),
        local_time: start.toFormat('HH:mm'),
        remaining: pick.remaining,
        resourceIds: pick.resourceIds,
      });
    }
  }
  slots.sort((a, b) => a.start.localeCompare(b.start));
  return { ...base, slots, ...(slots.length === 0 ? { reason: 'FULLY_BOOKED' as const } : {}) };
}

/**
 * Re-check one exact start (hold creation: never trust the client).
 * Public: the start must be an offered slot. Staff: any start, conflicts still enforced.
 */
export function pickSlot(input: SlotSearchInput & { start: string }): { start: Date; end: Date; resourceIds: string[] } | null {
  const duration = resolveDuration(input.service, input.durationMinutes);
  if (duration === null) return null;
  const start = DateTime.fromISO(input.start).toUTC();
  if (!start.isValid) return null;
  if (input.staff) {
    if (input.quantity < 1 || input.quantity > input.service.maxQuantity) return null;
    const end = start.plus({ minutes: duration });
    const pick = chooseResources(input, start, end);
    return pick ? { start: start.toJSDate(), end: end.toJSDate(), resourceIds: pick.resourceIds } : null;
  }
  const localDate = start.setZone(input.zone).toISODate()!;
  const result = computeSlots({ ...input, date: localDate });
  const slot = result.slots.find((s) => s.start === start.toISO());
  return slot ? { start: new Date(slot.start), end: new Date(slot.end), resourceIds: slot.resourceIds } : null;
}

/* ---------------- CAPACITY_SESSION ---------------- */

export interface USession {
  id: string;
  startAt: Date;
  endAt: Date;
  capacity: number;
  status: 'SCHEDULED' | 'CANCELLED';
  booked: number; // seats held by active reservations
}

export function sessionAvailability(
  s: USession,
  rules: Pick<UServiceRules, 'minNoticeMinutes' | 'maxDaysAhead' | 'maxQuantity'>,
  now: Date,
  zone: string,
  quantity = 1,
  staff = false,
) {
  const remaining = Math.max(0, s.capacity - s.booked);
  const start = DateTime.fromJSDate(s.startAt);
  const cutoff = start.minus({ minutes: staff ? 0 : rules.minNoticeMinutes });
  const tooLate = DateTime.fromJSDate(now) > cutoff;
  const tooEarly = !staff && start.setZone(zone).startOf('day').diff(DateTime.fromJSDate(now).setZone(zone).startOf('day'), 'days').days > rules.maxDaysAhead;
  const bookable = s.status === 'SCHEDULED' && remaining >= quantity && quantity <= (staff ? 500 : rules.maxQuantity) && !tooLate && !tooEarly;
  return {
    remaining,
    bookable,
    reason: s.status === 'CANCELLED'
      ? ('CLOSED' as const)
      : tooLate || tooEarly
        ? ('OUTSIDE_BOOKING_WINDOW' as const)
        : quantity > (staff ? 500 : rules.maxQuantity)
          ? ('QUANTITY_TOO_LARGE' as const)
          : remaining < quantity
            ? ('FULLY_BOOKED' as const)
            : undefined,
    label_local: start.setZone(zone).toFormat('ccc d LLL, h:mm a'),
  };
}

/* ---------------- NIGHTLY_STAY ---------------- */

export interface StayInput {
  checkIn: string; // YYYY-MM-DD
  checkOut: string;
  zone: string;
  now: Date;
  service: UServiceRules;
  closures: string[]; // no arrivals on these dates
  rooms: UResource[]; // eligible rooms (primary role)
  busy: UInterval[];
  blackouts: UInterval[];
  quantity: number;
  basePriceMinor: number;
  rates: Record<string, number>; // date -> nightly price override
  staff?: boolean;
}

export interface StayResult {
  available: boolean;
  reason?: UReason;
  nights: number;
  roomsLeft: number;
  start?: Date; // check-in instant
  end?: Date; // check-out instant
  roomIds: string[];
  nightly: { date: string; priceMinor: number }[];
}

export function nightsBetween(checkIn: string, checkOut: string) {
  const a = DateTime.fromISO(checkIn, { zone: 'UTC' });
  const b = DateTime.fromISO(checkOut, { zone: 'UTC' });
  if (!a.isValid || !b.isValid) return NaN;
  return Math.round(b.diff(a, 'days').days);
}

export function stayCheck(input: StayInput): StayResult {
  const { service, zone } = input;
  const nights = nightsBetween(input.checkIn, input.checkOut);
  const empty = { available: false, nights: Number.isFinite(nights) ? nights : 0, roomsLeft: 0, roomIds: [], nightly: [] };
  if (!Number.isFinite(nights) || nights < 1) return { ...empty, reason: 'INVALID_DATES' };
  if (nights < (service.minNights ?? 1)) return { ...empty, reason: 'MIN_NIGHTS' };
  if (nights > (service.maxNights ?? 30)) return { ...empty, reason: 'MAX_NIGHTS' };
  if (input.quantity < 1 || input.quantity > service.maxQuantity) return { ...empty, reason: 'QUANTITY_TOO_LARGE' };
  if (!input.staff && !windowCheck(input.checkIn, zone, input.now, service.maxDaysAhead)) return { ...empty, reason: 'OUTSIDE_BOOKING_WINDOW' };
  if (input.closures.includes(input.checkIn)) return { ...empty, reason: 'CLOSED' };
  if (input.rooms.length === 0) return { ...empty, reason: 'NO_RESOURCES' };

  const start = at(input.checkIn, service.checkInTime ?? '15:00', zone);
  const end = at(input.checkOut, service.checkOutTime ?? '11:00', zone);
  if (!input.staff && start < DateTime.fromJSDate(input.now).minus({ hours: 12 })) return { ...empty, reason: 'OUTSIDE_BOOKING_WINDOW' };

  const busy = indexByResource(input.busy);
  const black = indexByResource(input.blackouts);
  if (overlapsAny(black.global, start, end)) return { ...empty, reason: 'CLOSED' };
  const free = input.rooms
    .filter((r) => !overlapsAny(busy.byRes.get(r.id), start, end) && !overlapsAny(black.byRes.get(r.id), start, end))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id));

  const nightly: { date: string; priceMinor: number }[] = [];
  for (let i = 0; i < nights; i++) {
    const d = DateTime.fromISO(input.checkIn, { zone: 'UTC' }).plus({ days: i }).toISODate()!;
    nightly.push({ date: d, priceMinor: input.rates[d] ?? input.basePriceMinor });
  }
  const ok = free.length >= input.quantity;
  return {
    available: ok,
    ...(ok ? {} : { reason: 'FULLY_BOOKED' as const }),
    nights,
    roomsLeft: free.length,
    start: start.toUTC().toJSDate(),
    end: end.toUTC().toJSDate(),
    roomIds: ok ? free.slice(0, input.quantity).map((r) => r.id) : [],
    nightly,
  };
}

/** One-night availability per arrival date (calendar view). */
export function stayCalendar(input: Omit<StayInput, 'checkIn' | 'checkOut' | 'quantity'> & { from: string; days: number }) {
  const out: { date: string; rooms_left: number; price_minor: number; arrival_allowed: boolean }[] = [];
  for (let i = 0; i < input.days; i++) {
    const d = DateTime.fromISO(input.from, { zone: 'UTC' }).plus({ days: i });
    const checkIn = d.toISODate()!;
    const checkOut = d.plus({ days: 1 }).toISODate()!;
    // Calendar shows single nights, so a minimum stay only limits arrival, not the night's own count.
    const r = stayCheck({ ...input, checkIn, checkOut, quantity: 1, service: { ...input.service, minNights: 1 } });
    out.push({
      date: checkIn,
      rooms_left: r.reason && r.reason !== 'FULLY_BOOKED' ? 0 : r.roomsLeft,
      price_minor: input.rates[checkIn] ?? input.basePriceMinor,
      arrival_allowed: r.available,
    });
  }
  return out;
}
