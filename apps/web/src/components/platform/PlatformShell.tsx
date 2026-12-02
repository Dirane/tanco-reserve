'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Activity, BarChart3, Building2, CreditCard, LayoutDashboard, LogOut, Menu, Receipt, ShieldAlert, UserRound, Users, X, type LucideIcon } from 'lucide-react';
import { normalizePlatformPermissions, platformAccessLevel, type PlatformPermission } from '@tanco/shared';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Logo } from '@/components/Logo';
import { Badge, Button, EmptyState, PageSpinner, cn } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';
import { LevelBadge } from './PlatformStaff';
import { PlatformPasswordSetup } from './PlatformPasswordSetup';

interface NavItem {
  href: string;
  key: string;
  icon: LucideIcon;
  needs: PlatformPermission;
}

export const PLATFORM_NAV: NavItem[] = [
  { href: '/platform', key: 'overview', icon: LayoutDashboard, needs: 'tenants.view' },
  { href: '/platform/businesses', key: 'businesses', icon: Building2, needs: 'tenants.view' },
  { href: '/platform/subscriptions', key: 'subscriptions', icon: CreditCard, needs: 'billing.manage' },
  { href: '/platform/billing', key: 'billing', icon: Receipt, needs: 'billing.manage' },
  { href: '/platform/reports', key: 'reports', icon: BarChart3, needs: 'reports.view' },
  { href: '/platform/staff', key: 'staff', icon: Users, needs: 'staff.manage' },
  { href: '/platform/activity', key: 'activity', icon: Activity, needs: 'activity.view' },
];

/** The old console used #tabs: send those links to the new pages. */
const LEGACY_HASH: Record<string, string> = { businesses: '/platform/businesses', staff: '/platform/staff', activity: '/platform/activity', billing: '/platform/billing' };

const PermsContext = createContext<PlatformPermission[]>([]);
/** The signed-in staff member's privileges (fresh from /v1/auth/me; the API enforces them anyway). */
export const usePlatformPerms = () => useContext(PermsContext);

/** The menu item a path belongs to. The overview is /platform itself only, so pages such as /platform/account
 *  (open to every staff member) don't fall under it. */
const itemFor = (path: string) =>
  [...PLATFORM_NAV].sort((a, b) => b.href.length - a.href.length).find((i) => path === i.href || (i.href !== '/platform' && path.startsWith(`${i.href}/`)));

/** Admin layout for /platform: side menu (drawer on small screens), top bar, per-page privilege check. */
export function PlatformShell({ children }: { children: ReactNode }) {
  const t = useDT('platform');
  const tn = useDT('platform.nav');
  const router = useRouter();
  const path = usePathname();
  const { ready, session, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const me = useQuery({
    queryKey: ['platform', 'me', session?.user.id],
    queryFn: () => apiFetch<{ platformPermissions?: string[] }>('/v1/auth/me'),
    enabled: !!session?.platformAdmin && !session.mustChangePassword,
  });

  useEffect(() => {
    if (ready && !session) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [ready, session, router, path]);
  useEffect(() => {
    const target = LEGACY_HASH[window.location.hash.slice(1)];
    if (target && path === '/platform') router.replace(target);
  }, [path, router]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- close the phone menu after navigating
    setOpen(false);
  }, [path]);

  if (!ready || !session) return <PageSpinner label={t('loading')} />;
  if (!session.platformAdmin)
    return (
      <main id="main" className="mx-auto max-w-3xl px-4 py-16">
        <EmptyState icon={ShieldAlert} headingLevel={1} title={t('noAccessTitle')} description={t('noAccessBody')} />
      </main>
    );
  if (session.mustChangePassword)
    return (
      <main id="main" className="mx-auto max-w-3xl px-4 py-10">
        <PlatformPasswordSetup />
      </main>
    );

  const perms = normalizePlatformPermissions(me.data?.platformPermissions ?? session.platformPermissions ?? []);
  const items = PLATFORM_NAV.filter((i) => perms.includes(i.needs));
  const current = itemFor(path);
  const allowed = !current || perms.includes(current.needs);
  const home = path === '/platform' && !allowed ? items[0]?.href : undefined;
  const signOut = async () => {
    await logout();
    router.replace('/login');
  };

  const nav = (
    <nav aria-label={tn('label')} className="flex flex-col gap-1 p-3">
      {items.map((i) => {
        const on = current?.href === i.href;
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={on ? 'page' : undefined}
            className={cn('flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors', on ? 'bg-brand-soft text-brand' : 'text-ink-muted hover:bg-surface-muted hover:text-ink')}
          >
            <i.icon size={18} aria-hidden="true" />
            {tn(i.key)}
          </Link>
        );
      })}
    </nav>
  );
  const onAccount = path === '/platform/account';
  const footer = (
    <div className="mt-auto border-t border-line p-3 text-sm">
      <Link
        href="/platform/account"
        aria-current={onAccount ? 'page' : undefined}
        className={cn('flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-surface-muted', onAccount && 'bg-brand-soft')}
      >
        <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-semibold text-brand-ink">
          {session.user.name?.[0]?.toUpperCase() ?? '?'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{session.user.name}</span>
          <span className="flex items-center gap-1 text-xs text-brand">
            <UserRound size={12} aria-hidden="true" />
            {tn('account')}
          </span>
        </span>
      </Link>
      <p className="mt-2 px-2">
        <LevelBadge level={platformAccessLevel(perms)} />
      </p>
    </div>
  );

  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[256px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <aside className="hidden border-r border-line bg-surface lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="flex min-h-16 items-center gap-2 border-b border-line px-5">
          <Logo />
        </div>
        <Badge tone="brand" className="mx-5 mt-4 self-start">{t('badge')}</Badge>
        {nav}
        {footer}
      </aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={tn('menu')}>
          <button type="button" aria-label={tn('closeMenu')} className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
          <div className="relative flex h-full w-72 max-w-[85vw] flex-col bg-surface shadow-[var(--shadow-pop)]">
            <div className="flex min-h-16 items-center justify-between border-b border-line px-4">
              <Logo />
              <Button variant="ghost" size="sm" className="min-h-11 min-w-11" aria-label={tn('closeMenu')} onClick={() => setOpen(false)}>
                <X size={20} aria-hidden="true" />
              </Button>
            </div>
            {nav}
            {footer}
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex min-h-16 items-center gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur sm:px-6">
          <Button variant="ghost" size="sm" className="min-h-11 min-w-11 lg:hidden" aria-label={tn('menu')} aria-expanded={open} onClick={() => setOpen(true)}>
            <Menu size={20} aria-hidden="true" />
          </Button>
          <span className="lg:hidden">
            <Logo />
          </span>
          <Link href="/platform/account" className="ml-auto hidden min-h-11 items-center gap-2 rounded-xl px-2 text-sm text-ink-muted hover:bg-surface-muted hover:text-ink sm:flex">
            <UserRound size={16} aria-hidden="true" />
            {session.user.name}
            <span className="sr-only">: {tn('account')}</span>
          </Link>
          {session.memberships.length > 0 && (
            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => router.push('/dashboard')}>
              {t('toDashboard')}
            </Button>
          )}
          <Button variant="ghost" size="sm" className="min-h-11" onClick={signOut}>
            <LogOut size={16} aria-hidden="true" />
            {t('signOut')}
          </Button>
        </header>
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
          <PermsContext.Provider value={perms}>
            {me.isPending && !session.platformPermissions?.length ? (
              <PageSpinner label={t('loading')} />
            ) : !items.length ? (
              <EmptyState icon={ShieldAlert} headingLevel={1} title={t('noPrivilegesTitle')} description={t('noPrivilegesBody')} />
            ) : home ? (
              <Redirect to={home} />
            ) : allowed ? (
              children
            ) : (
              <EmptyState icon={ShieldAlert} headingLevel={1} title={tn('noAccessTitle')} description={tn('noAccessBody')} />
            )}
          </PermsContext.Provider>
        </main>
      </div>
    </div>
  );
}

function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => router.replace(to), [router, to]);
  return <PageSpinner label="" />;
}
