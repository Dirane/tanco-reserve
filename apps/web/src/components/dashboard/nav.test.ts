import { describe, expect, it } from 'vitest';
import { accessFor, hasAccess, navFor } from './nav';

const keys = (xs: { key: string }[]) => xs.map((x) => x.key);

describe('navFor (industry-aware navigation)', () => {
  it('keeps the Phase 1 restaurant menu', () => {
    const nav = navFor({ industry: 'restaurant', models: [], role: 'OWNER' });
    expect(keys(nav.main)).toEqual(['today', 'timeline', 'newBooking', 'guests', 'reports']);
    expect(keys(nav.settings)).toContain('tables');
    expect(keys(nav.settings)).toContain('developers');
  });

  it('treats a tenant without industry (pre-Phase 2 API) as a restaurant', () => {
    expect(keys(navFor({ industry: undefined, models: [], role: 'MANAGER' }).main)).toContain('timeline');
  });

  it('gives service businesses the universal menu without tables/rules', () => {
    const nav = navFor({ industry: 'salon', models: ['TIME_SLOT'], role: 'OWNER' });
    expect(keys(nav.main)).toEqual(['today', 'calendar', 'bookings', 'newBooking', 'customers', 'services', 'resources', 'waitlist', 'reports']);
    expect(keys(nav.settings)).not.toContain('tables');
    expect(keys(nav.settings)).not.toContain('rules');
    expect(keys(nav.settings)).toContain('openingHours');
  });

  it('shows Sessions only with a class service and Rates only with a stay service', () => {
    expect(keys(navFor({ industry: 'fitness', models: ['CAPACITY_SESSION'], role: 'OWNER' }).main)).toContain('sessions');
    expect(keys(navFor({ industry: 'fitness', models: ['CAPACITY_SESSION'], role: 'OWNER' }).main)).not.toContain('rates');
    expect(keys(navFor({ industry: 'hotel', models: ['NIGHTLY_STAY'], role: 'OWNER' }).main)).toContain('rates');
  });

  it('filters by role (HOST sees no catalogue, reports or settings)', () => {
    const nav = navFor({ industry: 'medical', models: ['TIME_SLOT'], role: 'HOST' });
    expect(keys(nav.main)).toEqual(['today', 'calendar', 'bookings', 'newBooking', 'customers', 'waitlist']);
    expect(nav.settings).toHaveLength(0);
  });

  it('guards routes by longest prefix', () => {
    expect(accessFor('/dashboard/services/abc')).toBe('manager');
    expect(accessFor('/dashboard/settings/developers')).toBe('owner');
    expect(accessFor('/dashboard')).toBeNull();
    expect(accessFor('/dashboard/account')).toBeNull();
    expect(hasAccess('MANAGER', 'owner')).toBe(false);
  });
});
