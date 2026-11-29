'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, PartyPopper, Rocket } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import type { Restaurant } from '@/lib/types';
import type { IndustrySetupResult, IndustryTemplate, Tenant } from '@/lib/types-admin';
import { Alert, Badge, Button, Card, CardBody, CardHeader, ErrorState, LinkButton, Skeleton, cn, useToast } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { PageHeader } from '../PageHeader';
import { RestaurantForm } from '../settings/RestaurantForm';
import { useResources, useServices, useTenant } from './hooks';
import { useDT } from './i18n';
import { INDUSTRY_ICONS } from './industries';

const STEPS = ['template', 'details', 'review', 'live'] as const;
type Step = (typeof STEPS)[number];

/** Which step to open first: template until services exist, then review. */
export function initialStep(t: Pick<Tenant, 'status' | 'setup'>): Step {
  if (t.status === 'LIVE') return 'live';
  return t.setup?.hasServices ? 'review' : 'template';
}

/**
 * Setup wizard for service businesses (salon, clinic, studio, hotel, rental, garage…):
 * apply an industry template → business details → review services/resources → go live.
 * Restaurants keep the Phase 1 SetupWizard (tables, periods, rules).
 */
export function IndustrySetup({ onRestaurant }: { onRestaurant: () => void }) {
  const t = useDT('dashboard.industrySetup');
  const tenant = useTenant();
  const [step, setStep] = useState<Step | null>(null);
  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  const r = tenant.data!;
  const current = step ?? initialStep(r);
  const idx = STEPS.indexOf(current);
  const go = (s: Step) => setStep(s);

  return (
    <>
      <PageHeader title={t('title')} description={r.status === 'LIVE' ? t('subtitleLive') : t('subtitle')} />
      <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label={t('stepsLabel')}>
          <ol className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible">
            {STEPS.map((s, i) => {
              const state = i < idx ? 'done' : i === idx ? 'current' : 'todo';
              return (
                <li key={s} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => go(s)}
                    aria-current={state === 'current' ? 'step' : undefined}
                    className={cn('flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm', state === 'current' ? 'bg-surface font-semibold shadow-[var(--shadow-card)]' : 'text-ink-muted hover:bg-surface-muted')}
                  >
                    <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold', state === 'done' ? 'bg-success text-white' : state === 'current' ? 'bg-brand text-white' : 'border border-line-strong')}>
                      {state === 'done' ? <Check size={14} aria-hidden="true" /> : i + 1}
                    </span>
                    <span className="whitespace-nowrap">{t(`steps.${s}`)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="min-w-0">
          {current === 'template' && <TemplateStep tenant={r} onApplied={(res) => (res.tableTemplate ? onRestaurant() : go('details'))} onSkip={() => go('details')} />}
          {current === 'details' && (
            <Card>
              <CardHeader title={t('detailsTitle')} description={t('detailsBody')} />
              <CardBody>
                <RestaurantForm restaurant={r as unknown as Restaurant} onSaved={() => go('review')} submitLabel={t('saveContinue')} />
              </CardBody>
            </Card>
          )}
          {current === 'review' && <ReviewStep onBack={() => go('details')} onNext={() => go('live')} />}
          {current === 'live' && <LiveStep tenant={r} />}
        </div>
      </div>
    </>
  );
}

function TemplateStep({ tenant, onApplied, onSkip }: { tenant: Tenant; onApplied: (r: IndustrySetupResult) => void; onSkip: () => void }) {
  const t = useDT('dashboard.industrySetup');
  const ti = useDT('dashboard.industries');
  const tm = useDT('dashboard.models');
  const tr = useDT('dashboard.resourceTypes');
  const toast = useToast();
  const qc = useQueryClient();
  const templates = useAdminQuery<ListResponse<IndustryTemplate>>(['industry-templates'], '/v1/admin/industry-templates', undefined, { staleTime: 300_000 });
  const list = asItems(templates.data);
  const [chosen, setChosen] = useState<string>(tenant.industry ?? '');
  const [error, setError] = useState<string | null>(null);
  const apply = useAdminMutation<{ template: string }, IndustrySetupResult>((body) => ({ path: '/v1/admin/setup/industry', method: 'POST', body }));
  const selected = list.find((x) => x.industry === chosen) ?? null;
  const hasServices = !!tenant.setup?.hasServices;

  const run = async () => {
    if (!selected) return;
    setError(null);
    try {
      const res = await apply.mutateAsync({ template: selected.industry });
      await qc.invalidateQueries({ queryKey: ['me'] });
      toast.show(res.tableTemplate ? t('appliedRestaurant') : t('applied', { services: res.services?.length ?? 0, resources: res.resources?.length ?? 0 }));
      onApplied(res);
    } catch (e) {
      setError(isApiError(e, 'POLICY_VIOLATION') ? e.message : e instanceof Error ? e.message : t('failed'));
    }
  };

  return (
    <Card>
      <CardHeader title={t('templateTitle')} description={t('templateBody')} />
      <CardBody className="flex flex-col gap-5">
        {hasServices && <Alert tone="info">{t('alreadyHasServices')}</Alert>}
        {templates.isPending ? (
          <Skeleton className="h-48" />
        ) : templates.isError ? (
          <ErrorState error={templates.error} onRetry={() => templates.refetch()} />
        ) : (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('industry')}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {list.map((x) => {
                const Icon = INDUSTRY_ICONS[x.industry] ?? Circle;
                const on = chosen === x.industry;
                return (
                  <label key={x.industry} className={cn('flex min-h-20 cursor-pointer flex-col gap-1 rounded-2xl border-2 bg-surface p-3 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus', on ? 'border-brand bg-brand-soft/40' : 'border-line hover:border-line-strong')}>
                    <input type="radio" name="template" value={x.industry} checked={on} onChange={() => setChosen(x.industry)} className="sr-only" />
                    <Icon size={20} aria-hidden="true" className={on ? 'text-brand' : 'text-ink-muted'} />
                    <span className="text-sm font-semibold">{ti.has(`${x.industry}.name`) ? ti(`${x.industry}.name`) : x.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        {selected && (
          <section aria-labelledby="tpl-preview" className="rounded-2xl border border-line bg-canvas p-4">
            <h3 id="tpl-preview" className="font-semibold">
              {selected.label}
            </h3>
            <p className="mt-1 text-sm text-ink-muted">{selected.description}</p>
            {selected.tableTemplate ? (
              <p className="mt-3 text-sm">{t('restaurantNote')}</p>
            ) : (
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">{t('servicesIncluded', { count: selected.services?.length ?? 0 })}</p>
                  <ul className="flex flex-col gap-1 text-sm">
                    {(selected.services ?? []).map((s) => (
                      <li key={s.name} className="flex flex-wrap items-center gap-2">
                        <span>{s.name}</span>
                        <Badge>{tm(`${s.model}.short`)}</Badge>
                        {s.requiresApproval && <Badge tone="accent">{t('approval')}</Badge>}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">{t('resourcesIncluded', { count: selected.resources?.length ?? 0 })}</p>
                  <ul className="flex flex-col gap-1 text-sm">
                    {(selected.resources ?? []).map((r) => (
                      <li key={r.name}>
                        {r.name} <span className="text-ink-muted">· {tr(r.type)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <p className="mt-3 text-xs text-ink-muted">{t('editableNote')}</p>
          </section>
        )}
        {error && (
          <Alert tone="danger" live>
            {error}
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={run} loading={apply.isPending} disabled={!selected || hasServices}>
            {t('apply')}
          </Button>
          <Button size="lg" variant="ghost" onClick={onSkip}>
            {hasServices ? t('next') : t('skip')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function ReviewStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const t = useDT('dashboard.industrySetup');
  const tm = useDT('dashboard.models');
  const tr = useDT('dashboard.resourceTypes');
  const services = useServices();
  const resources = useResources();
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title={t('reviewTitle')}>
        {t('reviewBody')}
      </Alert>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title={t('servicesTitle')} action={<LinkButton href="/dashboard/services" variant="secondary" size="sm" className="min-h-11">{t('manage')}</LinkButton>} />
          {services.isPending ? (
            <Skeleton className="m-5 h-32" />
          ) : services.items.length === 0 ? (
            <CardBody>
              <p className="text-sm text-ink-muted">{t('noServices')}</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-line">
              {services.items.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 px-5 py-2.5 text-sm">
                  <Link href={`/dashboard/services/${s.id}`} className="flex min-h-11 flex-1 items-center font-medium underline-offset-2 hover:underline">
                    {s.name}
                  </Link>
                  <Badge>{tm(`${s.model}.short`)}</Badge>
                  <span className="tabular text-ink-muted">{formatMoney(s.priceMinor, s.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title={t('resourcesTitle')} action={<LinkButton href="/dashboard/resources" variant="secondary" size="sm" className="min-h-11">{t('manage')}</LinkButton>} />
          {resources.isPending ? (
            <Skeleton className="m-5 h-32" />
          ) : resources.items.length === 0 ? (
            <CardBody>
              <p className="text-sm text-ink-muted">{t('noResources')}</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-line">
              {resources.items.map((r) => (
                <li key={r.id} className="flex items-center gap-2 px-5 py-2.5 text-sm">
                  <span className="flex-1 font-medium">{r.name}</span>
                  <span className="text-ink-muted">{tr(r.type)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="flex justify-between gap-2">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {t('back')}
        </Button>
        <Button variant="secondary" onClick={onNext}>
          {t('next')}
          <ArrowRight size={16} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

function LiveStep({ tenant: r }: { tenant: Tenant }) {
  const t = useDT('dashboard.industrySetup');
  const toast = useToast();
  const router = useRouter();
  const goLive = useAdminMutation<void, Tenant>(() => ({ path: '/v1/admin/restaurant/go-live', method: 'POST' }));
  const checks = [
    { ok: r.setup?.hasServices, label: t('checkServices'), href: '/dashboard/services' },
    { ok: r.setup?.hasResources, label: t('checkResources'), href: '/dashboard/resources' },
    { ok: r.setup?.hasBookableService, label: t('checkBookable'), href: '/dashboard/services' },
  ];
  const ready = checks.every((c) => c.ok !== false);
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <Card>
        <CardHeader title={t('liveTitle')} description={r.status === 'LIVE' ? t('liveBodyLive') : t('liveBody')} />
        <CardBody className="flex flex-col gap-3">
          <ul className="flex flex-col gap-2 text-sm">
            {checks.map((c) => (
              <li key={c.label} className="flex items-center gap-2">
                {c.ok ? <CheckCircle2 size={18} className="text-success" aria-hidden="true" /> : <Circle size={18} className="text-ink-subtle" aria-hidden="true" />}
                <span className="flex-1">{c.label}</span>
                <span className="sr-only">{c.ok ? t('done') : t('todo')}</span>
                {!c.ok && (
                  <LinkButton href={c.href} variant="ghost" size="sm" className="min-h-11">
                    {t('fix')}
                  </LinkButton>
                )}
              </li>
            ))}
          </ul>
          {goLive.isError && (
            <Alert tone="danger" live>
              {goLive.error.message}
            </Alert>
          )}
          {r.status !== 'LIVE' ? (
            <Button
              size="lg"
              disabled={!ready}
              loading={goLive.isPending}
              onClick={async () => {
                try {
                  await goLive.mutateAsync();
                  toast.show(t('wentLive'));
                } catch {
                  /* shown inline */
                }
              }}
            >
              <Rocket size={16} aria-hidden="true" />
              {t('goLive')}
            </Button>
          ) : (
            <Alert tone="success" title={t('isLive')}>
              {t('isLiveBody')}
            </Alert>
          )}
        </CardBody>
      </Card>
      {r.status === 'LIVE' && (
        <Card>
          <CardBody className="flex flex-col items-start gap-3">
            <PartyPopper size={28} aria-hidden="true" className="text-brand" />
            <p className="font-semibold">{t('celebrateTitle')}</p>
            <div className="flex flex-wrap gap-2">
              <LinkButton href={`/${r.slug}`} target="_blank" variant="secondary">
                {t('openBookingPage')}
              </LinkButton>
              <Button onClick={() => router.push('/dashboard')}>{t('goToday')}</Button>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
