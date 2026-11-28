import { describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import {
  AvailabilityInput,
  computeAvailability,
  findFreeTableAt,
  generateTables,
  pickTable,
  turnMinutesFor,
} from '../src';

const zone = 'America/Chicago';
const rules = {
  slotMinutes: 15,
  maxDaysAhead: 400,
  minNoticeMinutes: 120,
  minParty: 1,
  maxParty: 6,
  turnTimes: { '1-2': 75, '3-4': 90, '5-6': 120 },
};
const tables = [
  { id: 't2a', areaId: 'main', minSeats: 1, maxSeats: 2, onlineBookable: true },
  { id: 't4a', areaId: 'main', minSeats: 3, maxSeats: 4, onlineBookable: true },
  { id: 't4b', areaId: 'main', minSeats: 3, maxSeats: 4, onlineBookable: true },
  { id: 't6a', areaId: 'patio', minSeats: 4, maxSeats: 6, onlineBookable: true },
];
const dinnerEveryDay = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  name: 'Dinner',
  weekday,
  startTime: '18:00',
  endTime: '22:30',
}));
const local = (date: string, hhmm: string) => DateTime.fromISO(`${date}T${hhmm}`, { zone }).toJSDate();

function input(over: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    date: '2027-06-10',
    zone,
    now: local('2027-06-01', '09:00'),
    partySize: 4,
    rules,
    periods: dinnerEveryDay,
    closures: [],
    tables,
    busy: [],
    ...over,
  };
}

describe('availability engine', () => {
  it('party of 4, empty restaurant: every 15 minutes 18:00-22:30', () => {
    const r = computeAvailability(input());
    expect(r.slots.map((s) => s.local_time)).toHaveLength(19);
    expect(r.slots[0]!.local_time).toBe('18:00');
    expect(r.slots.at(-1)!.local_time).toBe('22:30');
    expect(r.turnMinutes).toBe(90);
  });

  it('best fit: a 4-top is chosen over a 6-top', () => {
    expect(computeAvailability(input()).slots[0]!.tableId).toBe('t4a');
  });

  it('all 4+ tables booked 19:00-20:30 blocks 4 guests but not 2', () => {
    const busy = ['t4a', 't4b', 't6a'].map((tableId) => ({
      tableId,
      start: local('2027-06-10', '19:00'),
      end: local('2027-06-10', '20:30'),
    }));
    const four = computeAvailability(input({ busy })).slots.map((s) => s.local_time);
    // 4 guests, 90 min turn: 17:45 would overlap... first blocked start is 17:31+, i.e. 18:00 -> ends 19:30 overlaps.
    for (const t of ['18:00', '18:15', '19:00', '20:15']) expect(four).not.toContain(t);
    expect(four).toContain('20:30'); // back-to-back allowed
    const two = computeAvailability(input({ busy, partySize: 2 })).slots.map((s) => s.local_time);
    expect(two).toContain('19:00');
  });

  it('closure returns an empty list with reason CLOSED', () => {
    const r = computeAvailability(input({ closures: ['2027-06-10'] }));
    expect(r.reason).toBe('CLOSED');
    expect(r.slots).toEqual([]);
  });

  it('party above online maximum returns PARTY_TOO_LARGE; staff may override', () => {
    expect(computeAvailability(input({ partySize: 8 })).reason).toBe('PARTY_TOO_LARGE');
    const big = [...tables, { id: 't10', areaId: 'main', minSeats: 7, maxSeats: 10, onlineBookable: false }];
    expect(computeAvailability(input({ partySize: 8, tables: big, staff: true })).slots.length).toBeGreaterThan(0);
  });

  it('minimum notice hides times before now + 2h', () => {
    const r = computeAvailability(input({ date: '2027-06-10', now: local('2027-06-10', '18:50') }));
    expect(r.slots[0]!.local_time).toBe('21:00');
  });

  it('outside booking window', () => {
    const r = computeAvailability(input({ rules: { ...rules, maxDaysAhead: 5 } }));
    expect(r.reason).toBe('OUTSIDE_BOOKING_WINDOW');
    expect(computeAvailability(input({ date: '2027-05-01' })).reason).toBe('OUTSIDE_BOOKING_WINDOW');
  });

  it('spring forward (14 Mar 2027, Chicago): no 02:xx times, later UTC correct', () => {
    const night = [{ name: 'Late', weekday: 7, startTime: '01:00', endTime: '04:00' }];
    const r = computeAvailability(
      input({ date: '2027-03-14', now: local('2027-03-01', '09:00'), periods: night, partySize: 2 }),
    );
    const times = r.slots.map((s) => s.local_time);
    expect(times.some((t) => t.startsWith('02:'))).toBe(false);
    expect(times).toContain('01:45');
    expect(times).toContain('03:00');
    expect(r.slots.find((s) => s.local_time === '03:00')!.start).toBe('2027-03-14T08:00:00.000Z'); // CDT = UTC-5
    expect(r.slots.find((s) => s.local_time === '01:00')!.start).toBe('2027-03-14T07:00:00.000Z'); // CST = UTC-6
  });

  it('fall back (7 Nov 2027, Chicago): each wall time offered once', () => {
    const night = [{ name: 'Late', weekday: 7, startTime: '00:30', endTime: '03:00' }];
    const r = computeAvailability(
      input({ date: '2027-11-07', now: local('2027-11-01', '09:00'), periods: night, partySize: 2 }),
    );
    const times = r.slots.map((s) => s.local_time);
    expect(new Set(times).size).toBe(times.length);
    expect(r.slots.find((s) => s.local_time === '01:30')!.start).toBe('2027-11-07T06:30:00.000Z'); // earlier offset (CDT)
    expect(r.slots.find((s) => s.local_time === '03:00')!.start).toBe('2027-11-07T09:00:00.000Z'); // CST
  });

  it('pickTable re-checks a requested start', () => {
    const start = local('2027-06-10', '19:00').toISOString();
    expect(pickTable({ ...input(), start })!.table.id).toBe('t4a');
    const busy = ['t4a', 't4b', 't6a'].map((tableId) => ({
      tableId,
      start: local('2027-06-10', '19:00'),
      end: local('2027-06-10', '20:30'),
    }));
    expect(pickTable({ ...input({ busy }), start })).toBeNull();
  });

  it('findFreeTableAt works for walk-ins at any minute', () => {
    const t = findFreeTableAt({ start: local('2027-06-10', '19:07'), partySize: 2, turnMinutes: 75, tables, busy: [] });
    expect(t!.id).toBe('t2a');
  });
});

describe('helpers', () => {
  it('turn time buckets', () => {
    expect(turnMinutesFor(2, rules.turnTimes)).toBe(75);
    expect(turnMinutesFor(4, rules.turnTimes)).toBe(90);
    expect(turnMinutesFor(12, rules.turnTimes)).toBe(120);
  });
  it('template generates the requested number of tables', () => {
    const t = generateTables(15);
    expect(t).toHaveLength(15);
    expect(t[0]!.name).toBe('T1');
    expect(t.filter((x) => x.maxSeats === 2)).toHaveLength(6);
    expect(t.filter((x) => x.maxSeats === 6).length).toBeGreaterThanOrEqual(2);
  });
});
