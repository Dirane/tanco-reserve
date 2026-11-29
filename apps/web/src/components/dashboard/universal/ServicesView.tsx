'use client';
import Link from 'next/link';
import { ClipboardList, Plus, ShieldCheck } from 'lucide-react';
import { canManage, useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import type { Service } from '@/lib/types-admin';
import { Badge, EmptyState, ErrorState, LinkButton, Skeleton, cn, useToast } from '@/components/ui';
import { useAdminMutation } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useServices } from './hooks';
import { useDT } from './i18n';
import { MODEL_ICONS } from './ServiceEditor';

export function durationLabel(s: Pick<Service, 'model' | 'durationMinutes' | 'minNights' | 'maxNights'>, t: (k: string, v?: Record<string, number>) => string) {
  if (s.model === 'NIGHTLY_STAY') return t('nights', { min: s.minNights, max: s.maxNights });
  const h = Math.floor(s.durationMinutes / 60);
  const m = s.durationMinutes % 60;
  return h && m ? t('hm', { h, m }) : h ? t('h', { h }) : t('m', { m });
}

export function ServicesView() {
  const t = useDT('dashboard.services');
  const tm = useDT('dashboard.models');
  const te = useDT('dashboard.serviceEditor');
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const services = useServices();
  const toggle = useAdminMutation<Service, Service>((s) => ({ path: `/v1/admin/services/${s.id}`, method: 'PATCH', body: { active: !s.active } }), { invalidate: [['services']] });

  const items = [...services.items].sort((a, b) => Number(b.active) - Number(a.active) || (a.category ?? '').localeCompare(b.category ?? '') || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          editable && (
            <LinkButton href="/dashboard/services/new">
              <Plus size={16} aria-hidden="true" />
              {t('new')}
            </LinkButton>
          )
        }
      />
      {services.isPending ? (
        <Skeleton className="h-80" />
      ) : services.isError ? (
        <ErrorState error={services.error} onRetry={() => services.refetch()} />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={ClipboardList} title={t('emptyTitle')} description={t('emptyBody')} action={editable && <LinkButton href="/dashboard/services/new">{t('new')}</LinkButton>} />
        </div>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          {items.map((s) => {
            const Icon = MODEL_ICONS[s.model] ?? ClipboardList;
            return (
              <li key={s.id} className={cn('flex flex-col gap-3 border-b border-line px-5 py-4 last:border-b-0 sm:flex-row sm:items-center', !s.active && 'bg-canvas/60')}>
                <span aria-hidden="true" className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand sm:flex">
                  <Icon size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <Link href={`/dashboard/services/${s.id}`} className="font-semibold text-ink underline-offset-2 hover:text-brand hover:underline">
                    {s.name}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
                    <Badge>{tm(`${s.model}.short`)}</Badge>
                    {s.category && <span>{s.category}</span>}
                    <span>{durationLabel(s, t)}</span>
                    <span>
                      {s.paymentMode === 'FREE' ? t('free') : `${formatMoney(s.priceMinor, s.currency)} ${te(`units.${s.priceUnit}`).toLowerCase()}`}
                    </span>
                    {s.requiresApproval && (
                      <Badge tone="accent">
                        <ShieldCheck size={12} aria-hidden="true" />
                        {t('approval')}
                      </Badge>
                    )}
                    {!s.onlineBookable && <Badge tone="neutral">{t('staffOnly')}</Badge>}
                    {(s.intakeFields?.length ?? 0) > 0 && <span>{t('questions', { count: s.intakeFields.length })}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.active}
                    disabled={!editable || toggle.isPending}
                    onClick={async () => {
                      try {
                        await toggle.mutateAsync(s);
                        toast.show(s.active ? t('deactivated', { name: s.name }) : t('activated', { name: s.name }));
                      } catch (e) {
                        toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                      }
                    }}
                    className="flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-medium disabled:opacity-60"
                  >
                    <span aria-hidden="true" className={cn('relative h-6 w-10 rounded-full transition-colors', s.active ? 'bg-success' : 'bg-line-strong')}>
                      <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', s.active ? 'left-[18px]' : 'left-0.5')} />
                    </span>
                    <span>{s.active ? t('active') : t('inactive')}</span>
                    <span className="sr-only">{s.name}</span>
                  </button>
                  <LinkButton href={`/dashboard/services/${s.id}`} variant="secondary" size="sm" className="min-h-11">
                    {editable ? t('edit') : t('view')}
                  </LinkButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
