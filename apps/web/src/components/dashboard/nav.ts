import {
  BarChart3,
  BedDouble,
  Blocks,
  Boxes,
  CalendarDays,
  CalendarRange,
  ClipboardList,
  Clock3,
  Code2,
  CreditCard,
  GanttChartSquare,
  Hourglass,
  Inbox,
  ListChecks,
  Plug,
  Receipt,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Store,
  UserPlus,
  Users,
  Webhook,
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

export type NavKey =
  | 'today'
  | 'timeline'
  | 'calendar'
  | 'bookings'
  | 'newBooking'
  | 'guests'
  | 'customers'
  | 'services'
  | 'resources'
  | 'sessions'
  | 'rates'
  | 'waitlist'
  | 'reports'
  | 'setup'
  | 'business'
  | 'business'
  | 'tables'
  | 'hours'
  | 'openingHours'
  | 'rules'
  | 'widget'
  | 'team'
  | 'billing'
  | 'audit'
  | 'payments'
  | 'integrations'
  | 'developers'
  | 'devInbox';

export interface NavItem {
  href: string;
  key: NavKey;
  icon: LucideIcon;
  access: Access;
  external?: boolean;
}

/* ---------- Restaurant (Phase 1 navigation, unchanged) ---------- */

export const NAV_MAIN: NavItem[] = [
  { href: '/dashboard', key: 'today', icon: CalendarDays, access: 'all' },
  { href: '/dashboard/timeline', key: 'timeline', icon: GanttChartSquare, access: 'all' },
  { href: '/dashboard/new', key: 'newBooking', icon: UserPlus, access: 'all' },
  { href: '/dashboard/guests', key: 'guests', icon: Users, access: 'all' },
  { href: '/dashboard/reports', key: 'reports', icon: BarChart3, access: 'manager' },
];

const DEVELOPERS: NavItem = { href: '/dashboard/settings/developers', key: 'developers', icon: Webhook, access: 'owner' };

export const NAV_SETTINGS: NavItem[] = [
  { href: '/dashboard/setup', key: 'setup', icon: Sparkles, access: 'owner' },
  { href: '/dashboard/settings/business', key: 'business', icon: Store, access: 'manager' },
  { href: '/dashboard/settings/tables', key: 'tables', icon: Blocks, access: 'manager' },
  { href: '/dashboard/settings/hours', key: 'hours', icon: Clock3, access: 'manager' },
  { href: '/dashboard/settings/rules', key: 'rules', icon: SlidersHorizontal, access: 'manager' },
  { href: '/dashboard/settings/widget', key: 'widget', icon: Code2, access: 'owner' },
  { href: '/dashboard/settings/team', key: 'team', icon: Users, access: 'manager' },
  { href: '/dashboard/settings/billing', key: 'billing', icon: Receipt, access: 'owner' },
  { href: '/dashboard/settings/audit', key: 'audit', icon: ScrollText, access: 'owner' },
  { href: '/dashboard/settings/payments', key: 'payments', icon: CreditCard, access: 'manager' },
  { href: '/dashboard/settings/integrations', key: 'integrations', icon: Plug, access: 'owner' },
  DEVELOPERS,
];

export const NAV_DEV: NavItem[] = [{ href: '/dev/inbox', key: 'devInbox', icon: Inbox, access: 'manager', external: true }];

/* ---------- Service businesses (salon, medical, fitness, hotel, rental, auto, …) ---------- */

const SERVICE_MAIN: (NavItem & { needs?: 'CAPACITY_SESSION' | 'NIGHTLY_STAY' })[] = [
  { href: '/dashboard', key: 'today', icon: CalendarDays, access: 'all' },
  { href: '/dashboard/calendar', key: 'calendar', icon: GanttChartSquare, access: 'all' },
  { href: '/dashboard/bookings', key: 'bookings', icon: ListChecks, access: 'all' },
  { href: '/dashboard/new', key: 'newBooking', icon: UserPlus, access: 'all' },
  { href: '/dashboard/guests', key: 'customers', icon: Users, access: 'all' },
  { href: '/dashboard/services', key: 'services', icon: ClipboardList, access: 'manager' },
  { href: '/dashboard/resources', key: 'resources', icon: Boxes, access: 'manager' },
  { href: '/dashboard/sessions', key: 'sessions', icon: CalendarRange, access: 'manager', needs: 'CAPACITY_SESSION' },
  { href: '/dashboard/rates', key: 'rates', icon: BedDouble, access: 'manager', needs: 'NIGHTLY_STAY' },
  { href: '/dashboard/waitlist', key: 'waitlist', icon: Hourglass, access: 'all' },
  { href: '/dashboard/reports', key: 'reports', icon: BarChart3, access: 'manager' },
];

const SERVICE_SETTINGS: NavItem[] = [
  { href: '/dashboard/setup', key: 'setup', icon: Sparkles, access: 'owner' },
  { href: '/dashboard/settings/business', key: 'business', icon: Store, access: 'manager' },
  { href: '/dashboard/settings/hours', key: 'openingHours', icon: Clock3, access: 'manager' },
  { href: '/dashboard/settings/widget', key: 'widget', icon: Code2, access: 'owner' },
  { href: '/dashboard/settings/team', key: 'team', icon: Users, access: 'manager' },
  { href: '/dashboard/settings/billing', key: 'billing', icon: Receipt, access: 'owner' },
  { href: '/dashboard/settings/audit', key: 'audit', icon: ScrollText, access: 'owner' },
  { href: '/dashboard/settings/payments', key: 'payments', icon: CreditCard, access: 'manager' },
  { href: '/dashboard/settings/integrations', key: 'integrations', icon: Plug, access: 'owner' },
  DEVELOPERS,
];

export function isRestaurantIndustry(industry: string | null | undefined): boolean {
  // A tenant without an `industry` value predates Phase 2 and is a restaurant.
  return !industry || industry === 'restaurant';
}

export interface NavInput {
  industry: string | null | undefined;
  /** Booking models of the tenant's services (active or not). */
  models: readonly string[];
  role: Role | null;
}

/** Navigation for a tenant: restaurants keep the Phase 1 menu; service businesses get the universal one. */
export function navFor({ industry, models, role }: NavInput): { main: NavItem[]; settings: NavItem[]; dev: NavItem[] } {
  const isRestaurant = isRestaurantIndustry(industry);
  const main = isRestaurant ? NAV_MAIN : SERVICE_MAIN.filter((i) => !i.needs || models.includes(i.needs)).map((i) => ({ href: i.href, key: i.key, icon: i.icon, access: i.access }));
  const settings = isRestaurant ? NAV_SETTINGS : SERVICE_SETTINGS;
  return {
    main: main.filter((i) => hasAccess(role, i.access)),
    settings: settings.filter((i) => hasAccess(role, i.access)),
    dev: NAV_DEV.filter((i) => hasAccess(role, i.access)),
  };
}

/** Route guards for every dashboard route (any industry). Longest prefix wins. */
export const ROUTE_ACCESS: { prefix: string; access: Access }[] = [
  ...new Map(
    [...NAV_MAIN, ...NAV_SETTINGS, ...SERVICE_MAIN, ...SERVICE_SETTINGS]
      .filter((i) => i.href !== '/dashboard')
      .map((i) => [i.href, { prefix: i.href, access: i.access }] as const),
  ).values(),
].sort((a, b) => b.prefix.length - a.prefix.length);

export function accessFor(pathname: string): Access | null {
  return ROUTE_ACCESS.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`))?.access ?? null;
}
