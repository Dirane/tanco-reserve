import { describe, expect, it } from 'vitest';
import type { PublicService } from '@/lib/types-public';
import { bookingBody, claimToken, waitlistBody } from './bodies';
import { groupServices } from './catalog';
import { parentOrigin } from './embed';
import { instructorName, seatsShare } from './sessions';
import { calendarWindow, formatStayDates, priceBand } from './stay';

describe('request bodies', () => {
  it('booking body omits blanks and carries custom fields', () => {
    const b = bookingBody('tok', { name: ' Ana ', email: 'ana@example.com', phone: '', note: '', sms: false, policy: true, customFields: { vehicle_plate: 'AB12' } }, 'v1');
    expect(b).toEqual({
      hold_token: 'tok',
      guest: { name: 'Ana', email: 'ana@example.com', marketing_consent: false, sms_consent: false },
      custom_fields: { vehicle_plate: 'AB12' },
      policy_accepted: true,
      consent_version: 'v1',
    });
    expect(bookingBody('t', { name: 'A', email: '', phone: '+1 312 555 0100', note: 'hi', sms: true, policy: true, customFields: {} }, 'v1')).not.toHaveProperty('custom_fields');
  });

  it('waitlist body prefers session_id and drops bad times', () => {
    const v = { name: 'Ana', email: 'a@b.co', phone: '', from: '09:00', to: 'x', note: '' };
    expect(waitlistBody('t', { id: 'svc' }, { date: '2027-06-10', quantity: 2 }, v)).toEqual({
      tenant: 't', service_id: 'svc', date: '2027-06-10', party_size: 2, preferred_from: '09:00', guest: { name: 'Ana', email: 'a@b.co' },
    });
    expect(waitlistBody('t', { id: 'svc' }, { date: '2027-06-10', quantity: 1, sessionId: 'ses' }, v)).toMatchObject({ session_id: 'ses' });
    expect(waitlistBody('t', { id: 'svc' }, { date: '2027-06-10', quantity: 1, sessionId: 'ses' }, v)).not.toHaveProperty('service_id');
  });

  it('extracts the claim token from the offer link', () => {
    expect(claimToken({ offer: { expires_at: null, start: 'x', claim_url: 'http://localhost:3000/peak-fitness/claim/abc_DEF-1' } })).toBe('abc_DEF-1');
    expect(claimToken({ offer: null })).toBeNull();
  });
});

describe('catalog grouping', () => {
  it('keeps API order and puts uncategorised services under the fallback', () => {
    const s = (id: string, category: string | null) => ({ id, category }) as PublicService;
    const g = groupServices([s('a', 'Hair'), s('b', null), s('c', 'Hair'), s('d', ' ')], 'Services');
    expect(g.map((x) => [x.category, x.services.map((y) => y.id)])).toEqual([
      ['Hair', ['a', 'c']],
      ['Services', ['b', 'd']],
    ]);
  });
});

describe('sessions and stays', () => {
  it('seat meter share and instructor names', () => {
    expect(seatsShare(5, 20)).toBe(0.25);
    expect(seatsShare(0, 0)).toBe(0);
    expect(seatsShare(30, 20)).toBe(1);
    expect(instructorName({ instructor: 'Maya Chen' })).toBe('Maya Chen');
    expect(instructorName({ instructor: { name: 'Chris' } })).toBe('Chris');
    expect(instructorName({ instructor: null })).toBeNull();
  });

  it('calendar window covers this and next month, clipped and capped', () => {
    expect(calendarWindow('2027-06', '2027-06-10', '2027-12-31')).toEqual({ from: '2027-06-10', days: 52 });
    expect(calendarWindow('2027-07', '2027-06-10', '2027-12-31')).toEqual({ from: '2027-07-01', days: 62 });
    expect(calendarWindow('2027-06', '2027-06-10', '2027-06-20')).toEqual({ from: '2027-06-10', days: 11 });
  });

  it('price bands and stay labels', () => {
    expect(priceBand(100, 100, 100)).toBe(0);
    expect(priceBand(100, 100, 400)).toBe(0);
    expect(priceBand(250, 100, 400)).toBe(1);
    expect(priceBand(400, 100, 400)).toBe(2);
    expect(formatStayDates('2027-06-10', '2027-06-12')).toBe('Thu, Jun 10 – Sat, Jun 12, 2027');
    expect(formatStayDates('2027-12-30', '2028-01-02')).toBe('Dec 30, 2027 – Jan 2, 2028');
  });

  it('parent origin from the referrer', () => {
    expect(parentOrigin('https://site.example/page?x=1')).toBe('https://site.example');
    expect(parentOrigin('')).toBe('*');
    expect(parentOrigin('not a url')).toBe('*');
  });
});
