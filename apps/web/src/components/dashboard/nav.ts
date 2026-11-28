import {
  BarChart3,
  Blocks,
  CalendarDays,
  Clock3,
  Code2,
  CreditCard,
  GanttChartSquare,
  Inbox,
  Plug,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Store,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@/lib/types';

export type Access = 'all' | 'manager' | 'owner';

export function hasAccess(role: Role | null, access: Access): boolean {
  if (!role) return false;
  if (access === 'all') return true;
  if (access === 'manager') return role === 'OWNER' || role === 'MANAGER';
  return role === 'OWNER';
}

export interface NavItem {
  href: string;
  key:
    | 'today'
    | 'timeline'
    | 'newBooking'
    | 'guests'
    | 'reports'
    | 'setup'
    | 'restaurant'
    | 'tables'
    | 'hours'
    | 'rules'
    | 'widget'
    | 'team'
    | 'audit'
    | 'payments'
    | 'integrations'
    | 'devInbox';
  icon: LucideIcon;
  access: Access;
  external?: boolean;
}

export const NAV_MAIN: NavItem[] = [
  { href: '/dashboard', key: 'today', icon: CalendarDays, access: 'all' },
  { href: '/dashboard/timeline', key: 'timeline', icon: GanttChartSquare, access: 'all' },
  { href: '/dashboard/new', key: 'newBooking', icon: UserPlus, access: 'all' },
  { href: '/dashboard/guests', key: 'guests', icon: Users, access: 'all' },
  { href: '/dashboard/reports', key: 'reports', icon: BarChart3, access: 'manager' },
];

export const NAV_SETTINGS: NavItem[] = [
  { href: '/dashboard/setup', key: 'setup', icon: Sparkles, access: 'owner' },
  { href: '/dashboard/settings/restaurant', key: 'restaurant', icon: Store, access: 'manager' },
  { href: '/dashboard/settings/tables', key: 'tables', icon: Blocks, access: 'manager' },
  { href: '/dashboard/settings/hours', key: 'hours', icon: Clock3, access: 'manager' },
  { href: '/dashboard/settings/rules', key: 'rules', icon: SlidersHorizontal, access: 'manager' },
  { href: '/dashboard/settings/widget', key: 'widget', icon: Code2, access: 'owner' },
  { href: '/dashboard/settings/team', key: 'team', icon: Users, access: 'owner' },
  { href: '/dashboard/settings/audit', key: 'audit', icon: ScrollText, access: 'owner' },
  { href: '/dashboard/settings/payments', key: 'payments', icon: CreditCard, access: 'manager' },
  { href: '/dashboard/settings/integrations', key: 'integrations', icon: Plug, access: 'owner' },
];

export const NAV_DEV: NavItem[] = [{ href: '/dev/inbox', key: 'devInbox', icon: Inbox, access: 'manager', external: true }];

export const ROUTE_ACCESS: { prefix: string; access: Access }[] = [...NAV_MAIN, ...NAV_SETTINGS]
  .filter((i) => i.href !== '/dashboard')
  .map((i) => ({ prefix: i.href, access: i.access }));
