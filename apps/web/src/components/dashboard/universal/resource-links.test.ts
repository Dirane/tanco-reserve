import { describe, expect, it } from 'vitest';
import { humanizeRole, preferredType, requirementKey, requirementType, roleFromLabel } from './service-form';
import { linkedServiceIds, planLinks, roleForResource } from './resource-links';

const link = (resourceId: string, role: string, resourceType: 'STAFF' | 'ROOM' | 'CHAIR' | 'UNIT') => ({ resourceId, role, resourceType });

describe('requirements (API "roles") in plain language', () => {
  it('labels, preferred types and custom names', () => {
    expect(requirementKey('provider', 'TIME_SLOT')).toBe('provider');
    expect(requirementKey('primary', 'RESOURCE_WINDOW')).toBe('primary.RESOURCE_WINDOW');
    expect(requirementKey('wash_station', 'TIME_SLOT')).toBeNull();
    expect(humanizeRole('wash_station')).toBe('Wash station');
    expect(preferredType('provider')).toBe('STAFF');
    expect(preferredType('primary')).toBeNull();
    expect(roleFromLabel('  Wash Station! ')).toBe('wash_station');
    expect(roleFromLabel('2nd chair')).toBe('r_2nd_chair');
    expect(roleFromLabel('!!!')).toBeNull();
    expect(requirementType('stylist', [{ role: 'stylist', resourceType: 'STAFF' }, { role: 'chair', resourceType: 'CHAIR' }])).toBe('STAFF');
    expect(requirementType('mixed', [{ role: 'mixed', resourceType: 'STAFF' }, { role: 'mixed', resourceType: 'ROOM' }])).toBeNull();
  });
});

describe('linking a resource to services from the resource form', () => {
  const haircut = { id: 'cut', model: 'TIME_SLOT' as const, links: [link('alex', 'provider', 'STAFF')] };
  const facial = { id: 'facial', model: 'TIME_SLOT' as const, links: [link('alex', 'provider', 'STAFF'), link('room1', 'room', 'ROOM')] };
  const fresh = { id: 'new', model: 'TIME_SLOT' as const, links: [] };
  const bikes = { id: 'bike', model: 'RESOURCE_WINDOW' as const, links: [link('b1', 'primary', 'UNIT')] };
  const yoga = { id: 'yoga', model: 'CAPACITY_SESSION' as const, links: [] };

  it('joins the requirement already filled by the same type', () => {
    expect(roleForResource(haircut, 'STAFF')).toEqual({ role: 'provider', newRequirement: false });
    expect(roleForResource(facial, 'ROOM')).toEqual({ role: 'room', newRequirement: false });
  });

  it('uses the natural default when the service has no requirements', () => {
    expect(roleForResource(fresh, 'STAFF')).toEqual({ role: 'provider', newRequirement: false });
    expect(roleForResource(yoga, 'STAFF')).toEqual({ role: 'instructor', newRequirement: false });
  });

  it('rentals and stays keep one unit pool', () => {
    expect(roleForResource(bikes, 'VEHICLE')).toEqual({ role: 'primary', newRequirement: false });
  });

  it('flags a new requirement when the type is new to the service', () => {
    expect(roleForResource(haircut, 'CHAIR')).toEqual({ role: 'chair', newRequirement: true });
  });

  it('plans only the services whose links change', () => {
    const services = [haircut, facial, fresh];
    expect(linkedServiceIds(services, 'alex')).toEqual(['cut', 'facial']);
    const plans = planLinks(services, { id: 'alex', type: 'STAFF' }, ['cut', 'new']);
    expect(plans).toEqual([
      { serviceId: 'facial', links: [{ resourceId: 'room1', role: 'room' }], change: 'remove' },
      { serviceId: 'new', links: [{ resourceId: 'alex', role: 'provider' }], change: 'add', role: 'provider', newRequirement: false },
    ]);
    expect(planLinks(services, { id: 'sam', type: 'STAFF' }, ['facial'])[0]!.links).toEqual([
      { resourceId: 'alex', role: 'provider' },
      { resourceId: 'room1', role: 'room' },
      { resourceId: 'sam', role: 'provider' },
    ]);
  });
});
