'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ExternalLink, LogOut, Menu, ShieldOff, Sparkles } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Logo } from '@/components/Logo';
import { Badge, Drawer, EmptyState, LinkButton, PageSpinner, cn } from '@/components/ui';
import { useRestaurant } from './hooks';
import { hasAccess, NAV_DEV, NAV_MAIN, NAV_SETTINGS, ROUTE_ACCESS, type NavItem } from './nav';

export function DashboardShell({ children }: { children: ReactNode }) {
  const t = useTranslations('dashboard');
  const { ready, session, role } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (ready && !session) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [ready, session, router, pathname]);

  if (!ready || !session) return <PageSpinner label={t('checkingSession')} />;

  const rule = ROUTE_ACCESS.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
  const allowed = !rule || hasAccess(role, rule.access);

  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[236px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:shadow">
        {t('skip')}
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface lg:flex">
        <div className="px-5 pb-2 pt-4">
          <Logo href="/dashboard" />
        </div>
        <SideNav />
      </aside>

      <div className="flex min-w-0 flex-col">
        <TopBar onMenu={() => setNavOpen(true)} />
        <main id="main" className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {allowed ? (
            children
          ) : (
            <EmptyState icon={ShieldOff} title={t('noAccessTitle')} description={t('noAccessBody')} action={<LinkButton href="/dashboard" variant="secondary">{t('backToToday')}</LinkButton>} />
          )}
        </main>
      </div>

      <Drawer open={navOpen} onClose={() => setNavOpen(false)} title={t('menu')}>
        <div className="-mx-5 -my-4" onClick={(e) => (e.target as HTMLElement).closest('a') && setNavOpen(false)}>
          <SideNav />
        </div>
      </Drawer>
    </div>
  );
}

function SideNav() {
  const t = useTranslations('dashboard.nav');
  const { role } = useAuth();
  const pathname = usePathname();
  const restaurant = useRestaurant();
  const isDraft = restaurant.data?.status === 'DRAFT';

  const item = (i: NavItem) => {
    const active = i.href === '/dashboard' ? pathname === '/dashboard' : pathname === i.href || pathname.startsWith(`${i.href}/`);
    const Icon = i.icon;
    return (
      <li key={i.href}>
        <Link
          href={i.href}
          target={i.external ? '_blank' : undefined}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors',
            active ? 'bg-brand-soft text-brand' : 'text-ink-muted hover:bg-surface-muted hover:text-ink',
          )}
        >
          <Icon size={18} aria-hidden="true" />
          <span className="flex-1">{t(i.key)}</span>
          {i.key === 'setup' && isDraft && <span className="h-2 w-2 rounded-full bg-brand" aria-label={t('setupPending')} />}
          {i.external && <ExternalLink size={14} aria-hidden="true" className="text-ink-subtle" />}
        </Link>
      </li>
    );
  };

  const settings = NAV_SETTINGS.filter((i) => hasAccess(role, i.access));
  const dev = NAV_DEV.filter((i) => hasAccess(role, i.access));

  return (
    <nav aria-label={t('label')} className="flex-1 overflow-y-auto px-3 py-3">
      <ul className="flex flex-col gap-0.5">{NAV_MAIN.filter((i) => hasAccess(role, i.access)).map(item)}</ul>
      {settings.length > 0 && (
        <>
          <p className="mb-1 mt-6 px-3 text-xs font-semibold uppercase tracking-wider text-ink-subtle">{t('settings')}</p>
          <ul className="flex flex-col gap-0.5">{settings.map(item)}</ul>
        </>
      )}
      {dev.length > 0 && (
        <>
          <p className="mb-1 mt-6 px-3 text-xs font-semibold uppercase tracking-wider text-ink-subtle">{t('developer')}</p>
          <ul className="flex flex-col gap-0.5">{dev.map(item)}</ul>
        </>
      )}
    </nav>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const t = useTranslations('dashboard');
  const { session, membership, role, logout, switchRestaurant } = useAuth();
  const router = useRouter();
  const restaurant = useRestaurant();
  const r = restaurant.data;
  const [userOpen, setUserOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
      <div className="flex min-h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button type="button" onClick={onMenu} className="-ml-2 flex h-11 w-11 items-center justify-center rounded-xl hover:bg-surface-muted lg:hidden" aria-label={t('openMenu')}>
          <Menu size={22} aria-hidden="true" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {session && session.memberships.length > 1 ? (
            <label className="flex min-w-0 items-center gap-2">
              <span className="sr-only">{t('switchRestaurant')}</span>
              <select
                value={session.restaurantId ?? ''}
                onChange={(e) => switchRestaurant(e.target.value)}
                className="min-h-11 max-w-[220px] truncate rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-semibold"
              >
                {session.memberships.map((m) => (
                  <option key={m.restaurantId} value={m.restaurantId}>
                    {m.restaurantName}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="truncate text-base font-semibold">{r?.name ?? membership?.restaurantName}</p>
          )}
          {r && (
            <Badge tone={r.status === 'LIVE' ? 'success' : r.status === 'DRAFT' ? 'warning' : 'danger'} dot>
              {t(`restaurantStatus.${r.status}`)}
            </Badge>
          )}
          {r?.status === 'LIVE' && (
            <a href={`/${r.slug}`} target="_blank" rel="noopener" className="hidden items-center gap-1 text-sm text-ink-muted underline-offset-2 hover:text-ink hover:underline md:inline-flex">
              {t('viewBookingPage')}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          )}
        </div>
        {r?.status === 'DRAFT' && role === 'OWNER' && (
          <LinkButton href="/dashboard/setup" size="sm" className="hidden min-h-10 sm:inline-flex">
            <Sparkles size={15} aria-hidden="true" />
            {t('finishSetup')}
          </LinkButton>
        )}
        <div className="relative">
          <button
            type="button"
            aria-expanded={userOpen}
            aria-haspopup="true"
            onClick={() => setUserOpen((o) => !o)}
            className="flex min-h-11 items-center gap-2 rounded-xl px-2 hover:bg-surface-muted"
          >
            <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-semibold text-brand-ink">
              {session?.user.name?.[0]?.toUpperCase() ?? '?'}
            </span>
            <span className="hidden text-left sm:block">
              <span className="block text-sm font-medium leading-4">{session?.user.name}</span>
              <span className="block text-xs text-ink-subtle">{role ? t(`roles.${role}`) : ''}</span>
            </span>
            <span className="sr-only">{t('userMenu')}</span>
          </button>
          {userOpen && (
            <div
              className="animate-fade-in absolute right-0 top-full mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-[var(--shadow-pop)]"
              onKeyDown={(e) => e.key === 'Escape' && setUserOpen(false)}
            >
              <div className="border-b border-line px-3 pb-2 pt-1">
                <p className="truncate text-sm font-medium">{session?.user.name}</p>
                <p className="truncate text-xs text-ink-muted">{session?.user.email}</p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  router.replace('/login');
                }}
                className="mt-1 flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-danger hover:bg-danger-soft"
              >
                <LogOut size={16} aria-hidden="true" />
                {t('logout')}
              </button>
            </div>
          )}
        </div>
      </div>
      {r?.status === 'DRAFT' && (
        <div className="border-t border-warning/20 bg-warning-soft px-4 py-2 text-sm text-warning sm:px-6 lg:px-8">
          {role === 'OWNER' ? (
            <>
              {t('draftBanner')}{' '}
              <Link href="/dashboard/setup" className="font-semibold underline underline-offset-2">
                {t('draftBannerCta')}
              </Link>
            </>
          ) : (
            t('draftBannerStaff')
          )}
        </div>
      )}
    </header>
  );
}
