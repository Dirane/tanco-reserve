import type { Role } from './constants';

/**
 * Who may manage a business's team (Settings → Team, /v1/admin/members). Owners and managers can; hosts can't.
 * No privilege escalation: a manager only adds or assigns manager and host roles, and never changes or removes
 * an owner. Nobody changes their own role or removes themselves, and a business always keeps at least one owner.
 * Shared by the API (enforcement) and the dashboard (which controls it shows).
 */
export const TEAM_MANAGER_ROLES: readonly Role[] = ['OWNER', 'MANAGER'];

export function canManageTeam(actor: Role | null | undefined): boolean {
  return !!actor && TEAM_MANAGER_ROLES.includes(actor);
}

/** Roles the actor may invite someone as, or change someone to. */
export function assignableRoles(actor: Role | null | undefined): Role[] {
  if (actor === 'OWNER') return ['HOST', 'MANAGER', 'OWNER'];
  if (actor === 'MANAGER') return ['HOST', 'MANAGER'];
  return [];
}

export type MemberChangeBlock = 'self' | 'lastOwner' | 'ownerOnly' | 'noAccess';

/** Why `actor` can't change this member's role or remove them; null = allowed. */
export function memberChangeBlock(
  actor: Role | null | undefined,
  target: { userId: string; role: Role },
  members: readonly { role: Role }[],
  selfUserId: string | undefined,
): MemberChangeBlock | null {
  if (!canManageTeam(actor)) return 'noAccess';
  if (selfUserId && target.userId === selfUserId) return 'self';
  if (target.role === 'OWNER' && actor !== 'OWNER') return 'ownerOnly';
  if (target.role === 'OWNER' && members.filter((m) => m.role === 'OWNER').length <= 1) return 'lastOwner';
  return null;
}
