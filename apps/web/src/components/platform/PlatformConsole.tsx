'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, LogOut, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { normalizePlatformPermissions, platformAccessLevel, type PlatformPermission } from '@tanco/shared';
import { PlatformStaff, LevelBadge } from './PlatformStaff';
import { PlatformActivity } from './PlatformActivity';
import { PlatformBilling } from './PlatformBilling';
import { PlatformPasswordSetup } from './PlatformPasswordSetup';
import { apiFetch, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Logo } from '@/components/Logo';
import { Alert, Badge, Button, Dialog, Drawer, EmptyState, ErrorState, Input, PageSpinner, Select, Skeleton, Textarea, useToast, type Tone } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

interface Tenant {
  id: string;
  name: string;
  slug: string;
  industry: string;
  status: 'DRAFT' | 'LIVE' | 'SUSPENDED';
  email: string | null;
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  members: number;
  services: number;
  bookingsLast30Days: number;
}
interface TenantDetail extends Omit<Tenant, 'members' | 'services' | 'bookingsLast30Days'> {
  phone: string | null;
  timeZone: string;
  team: { name: string; email: string; role: string; mfaEnabled: boolean }[];
  platformActions: { action: string; at: string; after: { reason?: string; status?: string } | null }[];
}
interface Overview {
  tenants: Partial<Record<Tenant['status'], number>>;
  industries: Record<string, number>;
  bookingsLast7Days: number;
  users: number;
}

const STATUS_TONE: Record<Tenant['status'], Tone> = { LIVE: 'success', DRAFT: 'warning', SUSPENDED: 'danger' };
const BOOKING_URL = process.env.NEXT_PUBLIC_BOOKING_URL ?? '';
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/**
 * Tanco platform console (spec: platform control plane). Operators see every business with counts only
 * (no customer data) and can suspend / reactivate with a reason. Everything is enforced by /v1/platform.
 */
export function PlatformConsole() {
  const t = useDT('platform');
  const router = useRouter();
  const { ready, session, logout } = useAuth();

  useEffect(() => {
    if (ready && !session) router.replace('/login?next=/platform');
  }, [ready, session, router]);

  if (!ready || !session) return <PageSpinner label={t('loading')} />;
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Logo />
          <Badge tone="brand">{t('badge')}</Badge>
          <span className="ml-auto hidden text-sm text-ink-muted sm:block">{session.user.name}</span>
          {session.memberships.length > 0 && (
            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => router.push('/dashboard')}>
              {t('toDashboard')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
          >
            <LogOut size={16} aria-hidden="true" />
            {t('signOut')}
          </Button>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {session.platformAdmin ? <PlatformHome /> : <EmptyState icon={ShieldAlert} headingLevel={1} title={t('noAccessTitle')} description={t('noAccessBody')} />}
      </main>
    </div>
  );
}

const TABS: { id: 'businesses' | 'staff' | 'activity' | 'billing'; needs: PlatformPermission }[] = [
  { id: 'businesses', needs: 'tenants.view' },
  { id: 'staff', needs: 'staff.manage' },
  { id: 'activity', needs: 'activity.view' },
  { id: 'billing', needs: 'billing.manage' },
];
type TabId = (typeof TABS)[number]['id'];

/**
 * Signed-in Tanco staff: first-sign-in password step, then one tab per area their privileges allow.
 * Privileges come fresh from /v1/auth/me (another admin may have changed them); the API enforces them anyway.
 */
function PlatformHome() {
  const t = useDT('platform');
  const { session } = useAuth();
  const me = useQuery({
    queryKey: ['platform', 'me', session?.user.id],
    queryFn: () => apiFetch<{ platformPermissions?: string[]; mustChangePassword?: boolean }>('/v1/auth/me'),
    enabled: !session?.mustChangePassword,
  });
  const perms = normalizePlatformPermissions(me.data?.platformPermissions ?? session?.platformPermissions ?? []);
  const tabs = TABS.filter((x) => perms.includes(x.needs));
  const [tab, setTab] = useState<TabId | null>(null);
  useEffect(() => {
    const fromHash = window.location.hash.slice(1) as TabId;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the tab from the address once
    if (TABS.some((x) => x.id === fromHash)) setTab(fromHash);
  }, []);
  const current = tabs.find((x) => x.id === tab)?.id ?? tabs[0]?.id ?? null;
  const choose = (id: TabId) => {
    setTab(id);
    window.history.replaceState(null, '', `#${id}`);
  };

  if (session?.mustChangePassword) return <PlatformPasswordSetup />;
  if (me.isPending && !session?.platformPermissions?.length) return <PageSpinner label={t('loading')} />;
  if (!tabs.length) return <EmptyState icon={ShieldAlert} headingLevel={1} title={t('noPrivilegesTitle')} description={t('noPrivilegesBody')} />;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <nav aria-label={t('tabsLabel')} className="-mb-px flex gap-1 overflow-x-auto">
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => choose(x.id)}
              aria-current={current === x.id ? 'page' : undefined}
              className={`min-h-11 whitespace-nowrap border-b-2 px-4 text-sm font-medium transition-colors ${current === x.id ? 'border-brand text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}
            >
              {t(`tabs.${x.id}`)}
            </button>
          ))}
        </nav>
        <p className="flex items-center gap-2 pb-2 text-sm text-ink-muted">
          {t('yourAccess')} <LevelBadge level={platformAccessLevel(perms)} />
        </p>
      </div>
      {current === 'businesses' && <Console canSuspend={perms.includes('tenants.suspend')} />}
      {current === 'staff' && <PlatformStaff />}
      {current === 'activity' && <PlatformActivity />}
      {current === 'billing' && <PlatformBilling />}
    </>
  );
}

function Console({ canSuspend }: { canSuspend: boolean }) {
  const t = useDT('platform');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<Tenant | null>(null);
  const [action, setAction] = useState<{ kind: 'suspend' | 'reactivate'; tenant: Tenant } | null>(null);

  const overview = useQuery({ queryKey: ['platform', 'overview'], queryFn: () => apiFetch<Overview>('/v1/platform/overview') });
  const list = useInfiniteQuery({
    queryKey: ['platform', 'tenants', query, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      apiFetch<{ items: Tenant[]; nextCursor: string | null }>('/v1/platform/tenants', { query: { limit: 25, ...(query ? { q: query } : {}), ...(status ? { status } : {}), ...(pageParam ? { cursor: pageParam } : {}) } }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQuery(q.trim());
  };

  return (
    <>
      <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mt-1 text-ink-muted">{t('subtitle')}</p>

      <section aria-label={t('overview')} className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: t('live'), value: overview.data?.tenants.LIVE ?? 0 },
          { label: t('draft'), value: overview.data?.tenants.DRAFT ?? 0 },
          { label: t('suspended'), value: overview.data?.tenants.SUSPENDED ?? 0 },
          { label: t('bookings7d'), value: overview.data?.bookingsLast7Days ?? 0 },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
            <p className="text-sm text-ink-muted">{s.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular">{overview.isPending ? '–' : s.value}</p>
          </div>
        ))}
      </section>

      <form onSubmit={submit} role="search" className="mt-8 flex flex-wrap items-end gap-3">
        <Input label={t('search')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchPlaceholder')} wrapperClassName="w-full sm:w-80" />
        <Select label={t('status')} value={status} onChange={(e) => setStatus(e.target.value)} wrapperClassName="w-44">
          <option value="">{t('allStatuses')}</option>
          <option value="LIVE">{t('live')}</option>
          <option value="DRAFT">{t('draft')}</option>
          <option value="SUSPENDED">{t('suspended')}</option>
        </Select>
        <Button type="submit" variant="secondary">
          <Search size={16} aria-hidden="true" />
          {t('searchCta')}
        </Button>
      </form>

      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
        {list.isPending ? (
          <Skeleton className="m-4 h-48" />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title={t('none')} />
        ) : (
          <table className="w-full min-w-[760px] text-left text-sm">
            <caption className="sr-only">{t('tableCaption')}</caption>
            <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">{t('business')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('industry')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('status')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">{t('team')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">{t('bookings30d')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('created')}</th>
                {canSuspend && <th scope="col" className="px-4 py-3 text-right font-semibold"><span className="sr-only">{t('actions')}</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((x) => (
                <tr key={x.id}>
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => setSelected(x)} className="min-h-11 text-left font-semibold underline-offset-2 hover:underline">
                      {x.name}
                    </button>
                    <span className="block text-xs text-ink-muted">/{x.slug}</span>
                  </td>
                  <td className="px-4 py-3 capitalize">{x.industry}</td>
                  <td className="px-4 py-3">
                    <Badge tone={STATUS_TONE[x.status]} dot>{t(`statuses.${x.status}`)}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right tabular">{x.members}</td>
                  <td className="px-4 py-3 text-right tabular">{x.bookingsLast30Days}</td>
                  <td className="px-4 py-3 text-ink-muted">{date(x.createdAt)}</td>
                  {canSuspend && <td className="px-4 py-3 text-right">
                    {x.status === 'SUSPENDED' ? (
                      <Button size="sm" variant="secondary" className="min-h-11" onClick={() => setAction({ kind: 'reactivate', tenant: x })}>
                        {t('reactivate')}
                        <span className="sr-only"> {x.name}</span>
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" className="min-h-11 text-danger" onClick={() => setAction({ kind: 'suspend', tenant: x })}>
                        {t('suspend')}
                        <span className="sr-only"> {x.name}</span>
                      </Button>
                    )}
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {list.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
            {t('more')}
          </Button>
        </div>
      )}

      <TenantDrawer tenant={selected} onClose={() => setSelected(null)} />
      <ActionDialog action={action} onClose={() => setAction(null)} />
    </>
  );
}

function TenantDrawer({ tenant, onClose }: { tenant: Tenant | null; onClose: () => void }) {
  const t = useDT('platform');
  const detail = useQuery({ queryKey: ['platform', 'tenant', tenant?.id], queryFn: () => apiFetch<TenantDetail>(`/v1/platform/tenants/${tenant!.id}`), enabled: !!tenant });
  const d = detail.data;
  return (
    <Drawer open={!!tenant} onClose={onClose} title={tenant?.name ?? ''} description={tenant ? `/${tenant.slug}` : undefined}>
      {detail.isPending ? (
        <Skeleton className="h-48" />
      ) : detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
      ) : d ? (
        <div className="flex flex-col gap-5 text-sm">
          {d.status === 'SUSPENDED' && (
            <Alert tone="danger" title={t('suspendedSince', { date: d.suspendedAt ? date(d.suspendedAt) : '' })}>
              {d.suspendedReason}
            </Alert>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-ink-muted">{t('status')}</dt>
            <dd>
              <Badge tone={STATUS_TONE[d.status]} dot>{t(`statuses.${d.status}`)}</Badge>
            </dd>
            <dt className="text-ink-muted">{t('industry')}</dt>
            <dd className="capitalize">{d.industry}</dd>
            <dt className="text-ink-muted">{t('contact')}</dt>
            <dd>{[d.email, d.phone].filter(Boolean).join(' · ') || '–'}</dd>
            <dt className="text-ink-muted">{t('timeZone')}</dt>
            <dd>{d.timeZone}</dd>
            <dt className="text-ink-muted">{t('created')}</dt>
            <dd>{date(d.createdAt)}</dd>
          </dl>
          {d.status === 'LIVE' && (
            <a href={`${BOOKING_URL}/${d.slug}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1 font-medium text-brand underline-offset-2 hover:underline">
              {t('openBookingPage')}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
          <section>
            <h3 className="mb-2 font-semibold">{t('team')}</h3>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {d.team.map((m) => (
                <li key={m.email} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="flex-1">
                    <span className="block font-medium">{m.name}</span>
                    <span className="block text-ink-muted">{m.email}</span>
                  </span>
                  <Badge>{t(`roles.${m.role}`)}</Badge>
                  {m.mfaEnabled && (
                    <span className="inline-flex items-center gap-1 text-xs text-success">
                      <ShieldCheck size={14} aria-hidden="true" />
                      {t('mfa')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="mb-2 font-semibold">{t('history')}</h3>
            {d.platformActions.length === 0 ? (
              <p className="text-ink-muted">{t('noHistory')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {d.platformActions.map((a) => (
                  <li key={`${a.action}-${a.at}`} className="rounded-xl bg-surface-muted px-3 py-2">
                    <span className="font-medium">{t(`actionsLog.${a.action === 'platform.suspend' ? 'suspend' : 'reactivate'}`)}</span>
                    <span className="text-ink-muted"> · {new Date(a.at).toLocaleString()}</span>
                    {a.after?.reason && <span className="block">{a.after.reason}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </Drawer>
  );
}

function ActionDialog({ action, onClose }: { action: { kind: 'suspend' | 'reactivate'; tenant: Tenant } | null; onClose: () => void }) {
  const t = useDT('platform');
  const toast = useToast();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () =>
      action!.kind === 'suspend'
        ? apiFetch(`/v1/platform/tenants/${action!.tenant.id}/suspend`, { method: 'POST', body: { reason: reason.trim() } })
        : apiFetch(`/v1/platform/tenants/${action!.tenant.id}/reactivate`, { method: 'POST' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.show(t(action!.kind === 'suspend' ? 'suspendedToast' : 'reactivatedToast', { name: action!.tenant.name }));
      setReason('');
      onClose();
    },
    onError: (e) => setError(isApiError(e, 'VALIDATION_ERROR') ? t('reasonInvalid') : e instanceof Error ? e.message : t('failed')),
  });
  if (!action) return null;
  const suspending = action.kind === 'suspend';
  return (
    <Dialog
      open
      onClose={() => {
        setError(null);
        onClose();
      }}
      title={t(suspending ? 'suspendTitle' : 'reactivateTitle', { name: action.tenant.name })}
      description={t(suspending ? 'suspendBody' : 'reactivateBody')}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (suspending && reason.trim().length < 5) return setError(t('reasonInvalid'));
          setError(null);
          run.mutate();
        }}
        className="flex flex-col gap-4"
      >
        {suspending && <Textarea label={t('reason')} hint={t('reasonHint')} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} error={error ?? undefined} autoFocus />}
        {!suspending && error && (
          <Alert tone="danger" live>
            {error}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant={suspending ? 'danger' : 'primary'} loading={run.isPending}>
            {t(suspending ? 'suspendConfirm' : 'reactivateConfirm')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
