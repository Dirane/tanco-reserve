import type { ResourceType } from '@tanco/shared';
import type { Service, ServiceLink } from '@/lib/types-admin';
import { roleFromLabel } from './service-form';

/**
 * Linking one resource to services from the resource form ("Bookable for").
 * The API stores links per service (`PUT /v1/admin/services/{id}/resources` replaces them), so adding a
 * resource to a service means: keep the service's links and add this resource under the right requirement.
 *
 * Requirement choice, most to least natural:
 * 1. the service already has a requirement filled by the same resource type → join it ("any one of");
 * 2. rentals and stays have a single unit pool → `primary`;
 * 3. the service has no requirements yet → the default for the type (staff → provider / instructor);
 * 4. otherwise a NEW requirement is added, so every booking will also need one of these. The form says so.
 */
export interface LinkPlan {
  serviceId: string;
  links: { resourceId: string; role: string }[];
  change: 'add' | 'remove';
  role?: string;
  newRequirement?: boolean;
}

type Svc = Pick<Service, 'id' | 'model'> & { links?: ServiceLink[] };

function defaultRoleFor(type: ResourceType, model: Service['model']): string {
  if (type === 'STAFF') return model === 'CAPACITY_SESSION' ? 'instructor' : 'provider';
  if (type === 'ROOM') return 'room';
  if (type === 'EQUIPMENT') return 'equipment';
  return roleFromLabel(type) ?? 'primary';
}

/** Where `resourceType` would go in `service`, and whether that adds a requirement. */
export function roleForResource(service: Svc, resourceType: ResourceType): { role: string; newRequirement: boolean } {
  const links = service.links ?? [];
  const same = links.find((l) => l.resourceType === resourceType);
  if (same) return { role: same.role, newRequirement: false };
  if (service.model === 'RESOURCE_WINDOW' || service.model === 'NIGHTLY_STAY') return { role: 'primary', newRequirement: links.length > 0 && !links.some((l) => l.role === 'primary') };
  if (links.length === 0) return { role: defaultRoleFor(resourceType, service.model), newRequirement: false };
  const role = defaultRoleFor(resourceType, service.model);
  return { role, newRequirement: !links.some((l) => l.role === role) };
}

export const linkedServiceIds = (services: Svc[], resourceId: string) => services.filter((s) => (s.links ?? []).some((l) => l.resourceId === resourceId)).map((s) => s.id);

/** The PUTs needed so `resourceId` is linked to exactly `selected`. Unchanged services are left alone. */
export function planLinks(services: Svc[], resource: { id: string; type: ResourceType }, selected: Iterable<string>): LinkPlan[] {
  const want = new Set(selected);
  const plans: LinkPlan[] = [];
  for (const s of services) {
    const links = (s.links ?? []).map((l) => ({ resourceId: l.resourceId, role: l.role }));
    const has = links.some((l) => l.resourceId === resource.id);
    if (want.has(s.id) && !has) {
      const { role, newRequirement } = roleForResource(s, resource.type);
      plans.push({ serviceId: s.id, links: [...links, { resourceId: resource.id, role }], change: 'add', role, newRequirement });
    } else if (!want.has(s.id) && has) {
      plans.push({ serviceId: s.id, links: links.filter((l) => l.resourceId !== resource.id), change: 'remove' });
    }
  }
  return plans;
}
