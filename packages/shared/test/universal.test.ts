import { describe, expect, it } from 'vitest';
import {
  computeSlots,
  pickSlot,
  quoteFor,
  sessionAvailability,
  stayCalendar,
  stayCheck,
  validateCustomFields,
  type SlotSearchInput,
  type StayInput,
  type UServiceRules,
} from '../src';

const zone = 'America/Chicago';
const now = new Date('2027-01-10T12:00:00Z'); // Sun 10 Jan 2027, 06:00 local
const weekdays = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startTime: '09:00', endTime: '12:00' }));

const svc = (over: Partial<UServiceRules> = {}): UServiceRules => ({
  model: 'TIME_SLOT',
  durationMinutes: 60,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  slotIntervalMinutes: 30,
  minNoticeMinutes: 60,
  maxDaysAhead: 90,
  maxQuantity: 1,
  ...over,
});

const base = (over: Partial<SlotSearchInput> = {}): SlotSearchInput => ({
  date: '2027-01-12', // Tuesday
  zone,
  now,
  service: svc(),
  businessHours: weekdays,
  closures: [],
  resources: [
    { id: 'alex', name: 'Alex', type: 'STAFF' },
    { id: 'sam', name: 'Sam', type: 'STAFF' },
  ],
  roles: [{ role: 'primary', resourceIds: ['alex', 'sam'] }],
  busy: [],
  blackouts: [],
  quantity: 1,
  ...over,
});

const local = (s: { local_time: string }[]) => s.map((x) => x.local_time);
const utc = (local: string) => new Date(new Date(`${local}-06:00`).toISOString()); // CST, no DST in January

describe('TIME_SLOT', () => {
  it('offers every interval start whose appointment ends by closing time', () => {
    const r = computeSlots(base());
    expect(local(r.slots)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
    expect(r.slots[0]!.remaining).toBe(2);
    expect(r.slots[0]!.end).toBe('2027-01-12T16:00:00.000Z');
  });

  it('a busy resource reduces remaining; both busy removes the slot', () => {
    const busy = [{ resourceId: 'alex', start: utc('2027-01-12T10:00'), end: utc('2027-01-12T11:00') }];
    const one = computeSlots(base({ busy }));
    expect(one.slots.find((s) => s.local_time === '10:00')!.remaining).toBe(1);
    expect(one.slots.find((s) => s.local_time === '10:00')!.resourceIds).toEqual(['sam']);
    const both = computeSlots(base({ busy: [...busy, { ...busy[0]!, resourceId: 'sam' }] }));
    expect(local(both.slots)).toEqual(['09:00', '11:00']);
  });

  it('applies buffers before and after (cleanup blocks the next slot)', () => {
    const r = computeSlots(
      base({
        service: svc({ bufferAfterMinutes: 15 }),
        resources: [{ id: 'alex' }],
        roles: [{ role: 'primary', resourceIds: ['alex'] }],
        // existing 09:00-10:00 + 15 min cleanup
        busy: [{ resourceId: 'alex', start: utc('2027-01-12T09:00'), end: utc('2027-01-12T10:15') }],
      }),
    );
    // 10:00 overlaps the cleanup buffer. Cleanup after the last appointment may run past closing.
    expect(local(r.slots)).toEqual(['10:30', '11:00']);
  });

  it('needs one free resource per role, distinct, allocated together (provider AND room)', () => {
    const input = base({
      resources: [{ id: 'drA' }, { id: 'room1' }],
      roles: [
        { role: 'provider', resourceIds: ['drA'] },
        { role: 'room', resourceIds: ['room1'] },
      ],
    });
    expect(computeSlots(input).slots[0]!.resourceIds).toEqual(['drA', 'room1']);
    const roomBusy = computeSlots({ ...input, busy: [{ resourceId: 'room1', start: utc('2027-01-12T09:00'), end: utc('2027-01-12T12:00') }] });
    expect(roomBusy.slots).toHaveLength(0);
    expect(roomBusy.reason).toBe('FULLY_BOOKED');
  });

  it('never assigns the same resource to two roles', () => {
    const r = computeSlots(
      base({
        resources: [{ id: 'x' }, { id: 'y' }],
        roles: [
          { role: 'a', resourceIds: ['x', 'y'] },
          { role: 'b', resourceIds: ['x'] },
        ],
      }),
    );
    expect(r.slots[0]!.resourceIds).toEqual(['y', 'x']);
  });

  it('honours a preferred staff member', () => {
    const r = computeSlots(base({ preferredResourceId: 'sam' }));
    expect(r.slots.every((s) => s.resourceIds[0] === 'sam')).toBe(true);
  });

  it('balances load: the least-booked resource is chosen first', () => {
    const busy = [{ resourceId: 'alex', start: utc('2027-01-12T11:00'), end: utc('2027-01-12T12:00') }];
    expect(computeSlots(base({ busy })).slots[0]!.resourceIds).toEqual(['sam']);
  });

  it('resource hours override business hours', () => {
    const r = computeSlots(
      base({
        resources: [{ id: 'alex', hours: [{ weekday: 2, startTime: '13:00', endTime: '15:00' }] }],
        roles: [{ role: 'primary', resourceIds: ['alex'] }],
      }),
    );
    expect(local(r.slots)).toEqual(['13:00', '13:30', '14:00']);
  });

  it('blackouts: staff leave removes that person, business closure removes all', () => {
    const leave = [{ resourceId: 'alex', start: utc('2027-01-12T00:00'), end: utc('2027-01-13T00:00') }];
    expect(computeSlots(base({ blackouts: leave })).slots.every((s) => s.resourceIds[0] === 'sam')).toBe(true);
    const closure = [{ resourceId: null, start: utc('2027-01-12T09:30'), end: utc('2027-01-12T10:30') }];
    expect(local(computeSlots(base({ blackouts: closure })).slots)).toEqual(['10:30', '11:00']);
  });

  it('enforces notice, booking window, closures and missing resources', () => {
    expect(computeSlots(base({ date: '2027-01-09' })).reason).toBe('OUTSIDE_BOOKING_WINDOW');
    expect(computeSlots(base({ date: '2027-06-01' })).reason).toBe('OUTSIDE_BOOKING_WINDOW');
    expect(computeSlots(base({ closures: ['2027-01-12'] })).reason).toBe('CLOSED');
    expect(computeSlots(base({ date: '2027-01-16' })).reason).toBe('CLOSED'); // Saturday
    expect(computeSlots(base({ roles: [] })).reason).toBe('NO_RESOURCES');
    // 08:30 local now + 60 min notice -> first slot 09:30
    const r = computeSlots(base({ now: utc('2027-01-12T08:30') }));
    expect(local(r.slots)[0]).toBe('09:30');
  });

  it('skips the DST spring-forward gap and offers the repeated hour once', () => {
    const night = [{ weekday: 7, startTime: '01:00', endTime: '04:00' }];
    const spring = computeSlots(base({ date: '2027-03-14', service: svc({ durationMinutes: 30 }), businessHours: night }));
    expect(local(spring.slots)).not.toContain('02:00');
    expect(local(spring.slots)).not.toContain('02:30');
    expect(local(spring.slots)).toContain('03:00');
    const fall = computeSlots(base({ date: '2027-11-07', service: svc({ durationMinutes: 30 }), businessHours: night, now: new Date('2027-11-01T12:00:00Z') }));
    const ones = fall.slots.filter((s) => s.local_time === '01:00');
    expect(ones).toHaveLength(1);
    expect(ones[0]!.start).toBe('2027-11-07T06:00:00.000Z'); // first occurrence (CDT)
  });

  it('pickSlot accepts only offered starts; staff may book off-grid but never over a conflict', () => {
    expect(pickSlot({ ...base(), start: '2027-01-12T15:00:00Z' })).not.toBeNull();
    expect(pickSlot({ ...base(), start: '2027-01-12T15:10:00Z' })).toBeNull();
    expect(pickSlot({ ...base(), staff: true, start: '2027-01-12T15:10:00Z' })).not.toBeNull();
    const busy = ['alex', 'sam'].map((resourceId) => ({ resourceId, start: utc('2027-01-12T09:00'), end: utc('2027-01-12T10:30') }));
    expect(pickSlot({ ...base({ busy }), staff: true, start: '2027-01-12T15:10:00Z' })).toBeNull();
  });
});

describe('RESOURCE_WINDOW (rentals)', () => {
  const bikes = ['b1', 'b2', 'b3'].map((id, i) => ({ id, name: `Bike ${i + 1}`, sortOrder: i }));
  const rental = (over: Partial<SlotSearchInput> = {}) =>
    base({
      service: svc({ model: 'RESOURCE_WINDOW', durationMinutes: 60, maxDurationMinutes: 480, maxQuantity: 3 }),
      resources: bikes,
      roles: [{ role: 'primary', resourceIds: bikes.map((b) => b.id) }],
      businessHours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startTime: '09:00', endTime: '18:00' })),
      ...over,
    });

  it('allocates `quantity` distinct units and reports units left', () => {
    const r = computeSlots(rental({ quantity: 2, durationMinutes: 120 }));
    expect(r.slots[0]!.resourceIds).toEqual(['b1', 'b2']);
    expect(r.slots[0]!.remaining).toBe(3);
    expect(local(r.slots).at(-1)).toBe('16:00'); // must be returned by 18:00
  });

  it('rejects durations that are not whole units or exceed the maximum', () => {
    expect(computeSlots(rental({ durationMinutes: 90 })).reason).toBe('INVALID_DURATION');
    expect(computeSlots(rental({ durationMinutes: 600 })).reason).toBe('INVALID_DURATION');
    expect(computeSlots(rental({ quantity: 4 })).reason).toBe('QUANTITY_TOO_LARGE');
  });

  it('a multi-day rental must be returned during opening hours', () => {
    const multi = rental({
      service: svc({ model: 'RESOURCE_WINDOW', durationMinutes: 60, maxDurationMinutes: 48 * 60, maxQuantity: 3 }),
      durationMinutes: 24 * 60,
    });
    const r = computeSlots(multi);
    expect(local(r.slots)[0]).toBe('09:00');
    expect(r.slots.at(-1)!.local_time).toBe('17:30'); // returned 17:30 next day, before 18:00 close
  });

  it('not enough free units -> no slot', () => {
    const busy = ['b1', 'b2'].map((resourceId) => ({ resourceId, start: utc('2027-01-12T09:00'), end: utc('2027-01-12T18:00') }));
    expect(computeSlots(rental({ busy, quantity: 2 })).slots).toHaveLength(0);
    expect(computeSlots(rental({ busy, quantity: 1 })).slots[0]!.resourceIds).toEqual(['b3']);
  });
});

describe('CAPACITY_SESSION', () => {
  const rules = { minNoticeMinutes: 60, maxDaysAhead: 30, maxQuantity: 4 };
  const s = { id: 's1', startAt: utc('2027-01-12T18:00'), endAt: utc('2027-01-12T19:00'), capacity: 18, status: 'SCHEDULED' as const, booked: 16 };

  it('reports seats left and bookability', () => {
    expect(sessionAvailability(s, rules, now, zone, 2)).toMatchObject({ remaining: 2, bookable: true });
    expect(sessionAvailability(s, rules, now, zone, 3)).toMatchObject({ bookable: false, reason: 'FULLY_BOOKED' });
    expect(sessionAvailability({ ...s, booked: 18 }, rules, now, zone)).toMatchObject({ remaining: 0, bookable: false });
  });

  it('closes registration at the cutoff and for cancelled sessions', () => {
    expect(sessionAvailability(s, rules, utc('2027-01-12T17:30'), zone)).toMatchObject({ bookable: false, reason: 'OUTSIDE_BOOKING_WINDOW' });
    expect(sessionAvailability({ ...s, status: 'CANCELLED' }, rules, now, zone)).toMatchObject({ bookable: false, reason: 'CLOSED' });
    expect(sessionAvailability(s, rules, now, zone, 5)).toMatchObject({ bookable: false, reason: 'QUANTITY_TOO_LARGE' });
  });
});

describe('NIGHTLY_STAY', () => {
  const rooms = [{ id: 'r101', name: '101' }, { id: 'r102', name: '102' }];
  const stay = (over: Partial<StayInput> = {}): StayInput => ({
    checkIn: '2027-01-15',
    checkOut: '2027-01-18',
    zone,
    now,
    service: svc({ model: 'NIGHTLY_STAY', minNights: 2, maxNights: 14, maxQuantity: 2, checkInTime: '15:00', checkOutTime: '11:00' }),
    closures: [],
    rooms,
    busy: [],
    blackouts: [],
    quantity: 1,
    basePriceMinor: 12000,
    rates: { '2027-01-16': 15000 },
    ...over,
  });

  it('prices each night with date overrides and picks a room', () => {
    const r = stayCheck(stay());
    expect(r).toMatchObject({ available: true, nights: 3, roomsLeft: 2, roomIds: ['r101'] });
    expect(r.nightly.map((n) => n.priceMinor)).toEqual([12000, 15000, 12000]);
    expect(r.start!.toISOString()).toBe('2027-01-15T21:00:00.000Z');
    expect(r.end!.toISOString()).toBe('2027-01-18T17:00:00.000Z');
  });

  it('enforces min/max nights and valid dates', () => {
    expect(stayCheck(stay({ checkOut: '2027-01-16' })).reason).toBe('MIN_NIGHTS');
    expect(stayCheck(stay({ checkOut: '2027-02-15' })).reason).toBe('MAX_NIGHTS');
    expect(stayCheck(stay({ checkOut: '2027-01-15' })).reason).toBe('INVALID_DATES');
    expect(stayCheck(stay({ checkIn: '2027-01-05', checkOut: '2027-01-08' })).reason).toBe('OUTSIDE_BOOKING_WINDOW');
  });

  it('same-day turnover is allowed (checkout 11:00, next check-in 15:00)', () => {
    const prev = { resourceId: 'r101', start: utc('2027-01-12T15:00'), end: utc('2027-01-15T11:00') };
    const r = stayCheck(stay({ busy: [prev, { ...prev, resourceId: 'r102' }] }));
    expect(r.available).toBe(true);
  });

  it('an overlapping stay or a maintenance blackout takes the room out', () => {
    const occupied = { resourceId: 'r101', start: utc('2027-01-16T15:00'), end: utc('2027-01-17T11:00') };
    const maint = { resourceId: 'r102', start: utc('2027-01-17T00:00'), end: utc('2027-01-17T23:00') };
    expect(stayCheck(stay({ busy: [occupied] })).roomIds).toEqual(['r102']);
    expect(stayCheck(stay({ busy: [occupied], blackouts: [maint] }))).toMatchObject({ available: false, reason: 'FULLY_BOOKED', roomsLeft: 0 });
    expect(stayCheck(stay({ quantity: 2, busy: [occupied] })).available).toBe(false);
  });

  it('calendar shows rooms left per arrival night', () => {
    const occupied = { resourceId: 'r101', start: utc('2027-01-16T15:00'), end: utc('2027-01-17T11:00') };
    const days = stayCalendar({ ...stay({ busy: [occupied] }), from: '2027-01-15', days: 3 });
    expect(days.map((d) => d.rooms_left)).toEqual([2, 1, 2]);
    expect(days[1]!.price_minor).toBe(15000);
  });
});

describe('quoteFor', () => {
  const p = { priceMinor: 2500, currency: 'USD', taxRateBps: 825, paymentMode: 'PAY_ON_ARRIVAL' as const, durationMinutes: 60 };

  it('flat, per person and per unit time', () => {
    expect(quoteFor({ ...p, priceUnit: 'FLAT' }, { quantity: 3 })).toMatchObject({ subtotal_minor: 2500, tax_minor: 206, total_minor: 2706, due_now_minor: 0 });
    expect(quoteFor({ ...p, priceUnit: 'PER_PERSON' }, { quantity: 3 }).subtotal_minor).toBe(7500);
    expect(quoteFor({ ...p, priceUnit: 'PER_UNIT_TIME' }, { quantity: 2, durationMinutes: 180 }).subtotal_minor).toBe(15000);
  });

  it('per night groups nights by price', () => {
    const q = quoteFor({ ...p, priceUnit: 'PER_NIGHT', taxRateBps: 0 }, {
      quantity: 1,
      nightly: [
        { date: 'a', priceMinor: 12000 },
        { date: 'b', priceMinor: 15000 },
        { date: 'c', priceMinor: 12000 },
      ],
    });
    expect(q.lines.map((l) => [l.label, l.amount_minor])).toEqual([
      ['2 nights', 24000],
      ['1 night', 15000],
    ]);
    expect(q.total_minor).toBe(39000);
  });

  it('deposit (percent or fixed, capped) and full prepayment', () => {
    expect(quoteFor({ ...p, taxRateBps: 0, priceUnit: 'FLAT', paymentMode: 'DEPOSIT', depositPercent: 20 }, { quantity: 1 })).toMatchObject({ due_now_minor: 500, balance_minor: 2000 });
    expect(quoteFor({ ...p, taxRateBps: 0, priceUnit: 'FLAT', paymentMode: 'DEPOSIT', depositMinor: 9999 }, { quantity: 1 }).due_now_minor).toBe(2500);
    expect(quoteFor({ ...p, priceUnit: 'FLAT', paymentMode: 'FULL_PREPAY' }, { quantity: 1 }).due_now_minor).toBe(2706);
    expect(quoteFor({ ...p, priceUnit: 'FLAT', paymentMode: 'FREE', priceMinor: 0 }, { quantity: 1 }).total_minor).toBe(0);
  });
});

describe('validateCustomFields', () => {
  const fields = [
    { key: 'vehicle_plate', label: 'Plate', type: 'text' as const, required: true },
    { key: 'size', label: 'Size', type: 'select' as const, required: false, options: ['S', 'M'] },
    { key: 'consent', label: 'Consent', type: 'checkbox' as const, required: true },
  ];

  it('accepts valid answers and trims text', () => {
    expect(validateCustomFields(fields, { vehicle_plate: ' AB 123 ', size: 'M', consent: true })).toEqual({
      issues: [],
      values: { vehicle_plate: 'AB 123', size: 'M', consent: true },
    });
  });

  it('reports missing required, bad options and unknown keys', () => {
    const r = validateCustomFields(fields, { size: 'XL', consent: false, extra: 'x' });
    expect(r.issues.map((i) => i.path)).toEqual(['custom_fields.vehicle_plate', 'custom_fields.size', 'custom_fields.consent', 'custom_fields.extra']);
  });
});
