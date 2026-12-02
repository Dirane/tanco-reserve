'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ArrowRight, Coffee, PartyPopper, Utensils, Wine } from 'lucide-react';
import { RESTAURANT_STYLES, generateTables, type RestaurantStyle } from '@tanco/shared';
import { isApiError } from '@/lib/api';
import { Alert, Button, Card, CardBody, CardHeader, ErrorState, Input, LinkButton, Skeleton, StepProgress, cn, useToast } from '@/components/ui';
import { useAdminMutation, useTenantQuery } from './hooks';
import { PageHeader } from './PageHeader';
import { RESTAURANT_STEPS, restaurantProgress, type RestaurantStep } from './setup-progress';
import { HoursManager } from './settings/HoursManager';
import { TenantForm } from './settings/TenantForm';
import { GoLiveCard } from './settings/TenantSettings';
import { RulesForm } from './settings/RulesForm';
import { TablesManager } from './settings/TablesManager';
import { WidgetSettings } from './settings/WidgetSettings';
import { CheckoutReturn, PlanPayment } from '@/components/billing/PlanPayment';

const STEPS = RESTAURANT_STEPS;
type Step = RestaurantStep;
const STYLE_ICONS: Record<RestaurantStyle, typeof Utensils> = { casual: Utensils, fine_dining: Wine, cafe: Coffee };

export function SetupWizard() {
  const t = useTranslations('dashboard.setup');
  const tp = useTranslations('billing.payment');
  const tenant = useTenantQuery();
  const [chosen, setStep] = useState<Step | null>(null);
  const [completed, setCompleted] = useState<string[]>([]);
  const [reviewTab, setReviewTab] = useState<'tables' | 'hours'>('tables');

  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  const r = tenant.data;
  const progress = restaurantProgress(r, completed);
  // Open the first step that still needs work, so "Finish setup" resumes where the owner left off.
  const step: Step = chosen ?? (r.status === 'LIVE' ? 'details' : progress.next);
  const resumed = chosen === null && r.status !== 'LIVE' && progress.doneCount > 0;
  const idx = STEPS.indexOf(step);
  const go = (s: Step) => {
    setStep(s);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  /** Mark the current step complete and move on. */
  const next = () => {
    setCompleted((c) => [...new Set([...c, step])]);
    go(STEPS[Math.min(STEPS.length - 1, idx + 1)]!);
  };
  /** Skipping moves on without marking the step complete. */
  const skip = () => go(STEPS[Math.min(STEPS.length - 1, idx + 1)]!);
  const back = () => go(STEPS[Math.max(0, idx - 1)]!);

  return (
    <>
      <PageHeader title={t('title')} description={r.status === 'LIVE' ? t('subtitleLive') : t('subtitle')} />
      <CheckoutReturn zone={r.timeZone} onPaid={() => go('live')} />
      {resumed && (
        <Alert tone="info" className="mb-4">
          {t('resumeHint')}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <StepProgress
          label={t('stepsLabel')}
          orientation="vertical"
          current={step}
          onSelect={(k) => go(k as Step)}
          steps={STEPS.map((s) => ({ key: s, label: t(`steps.${s}`), done: progress.done[s] }))}
          className="lg:sticky lg:top-24 lg:self-start"
        />

        <div className="min-w-0">
          {step === 'details' && (
            <Card>
              <CardHeader title={t('details.title')} description={t('details.body')} />
              <CardBody>
                <TenantForm tenant={r} onSaved={next} submitLabel={t('saveContinue')} />
              </CardBody>
            </Card>
          )}
          {step === 'size' && <SizeStep onDone={next} onSkip={skip} />}
          {step === 'review' && (
            <div className="flex flex-col gap-4">
              <Alert tone="info" title={t('review.title')}>
                {t('review.body')}
              </Alert>
              <div role="tablist" aria-label={t('review.title')} className="flex gap-1 rounded-xl bg-surface-muted p-1 sm:w-fit">
                {(['tables', 'hours'] as const).map((tab) => (
                  <button
                    key={tab}
                    role="tab"
                    type="button"
                    aria-selected={reviewTab === tab}
                    onClick={() => setReviewTab(tab)}
                    className={cn('min-h-10 flex-1 rounded-lg px-4 text-sm font-medium', reviewTab === tab ? 'bg-surface shadow-sm' : 'text-ink-muted')}
                  >
                    {t(`review.${tab}`)}
                  </button>
                ))}
              </div>
              <div role="tabpanel">{reviewTab === 'tables' ? <TablesManager /> : <HoursManager />}</div>
              <StepNav onBack={back} onNext={next} />
            </div>
          )}
          {step === 'rules' && (
            <div className="flex flex-col gap-4">
              <RulesForm onSaved={next} submitLabel={t('saveContinue')} />
              <StepNav onBack={back} onNext={skip} nextLabel={t('skip')} />
            </div>
          )}
          {step === 'plan' && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="text-xl font-semibold">{tp('title')}</h2>
                <p className="mt-1 text-ink-muted">{tp('body')}</p>
              </div>
              <PlanPayment returnTo="setup" zone={r.timeZone} onContinue={() => go('live')} />
            </div>
          )}
          {step === 'live' && (
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
              <WidgetSettings compact />
              <div className="flex flex-col gap-4">
                <GoLiveCard tenant={r} />
                {r.status === 'LIVE' && <LiveCelebration slug={r.slug} />}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function StepNav({ onBack, onNext, nextLabel }: { onBack: () => void; onNext: () => void; nextLabel?: string }) {
  const t = useTranslations('dashboard.setup');
  return (
    <div className="flex justify-between gap-2">
      <Button variant="ghost" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
        {t('back')}
      </Button>
      <Button variant={nextLabel ? 'secondary' : 'primary'} onClick={onNext}>
        {nextLabel ?? t('next')}
        <ArrowRight size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}

function SizeStep({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }) {
  const t = useTranslations('dashboard.setup.size');
  const toast = useToast();
  const [tableCount, setTableCount] = useState(12);
  const [style, setStyle] = useState<RestaurantStyle>('casual');
  const [error, setError] = useState<string | null>(null);
  const populate = useAdminMutation<{ tableCount: number; style: RestaurantStyle }, { tables?: unknown[]; areas?: unknown[]; servicePeriods?: unknown[] }>((body) => ({
    path: '/v1/admin/setup/auto-populate',
    method: 'POST',
    body,
  }));
  const preview = generateTables(Math.max(1, Math.min(200, tableCount || 1)));
  const seats = preview.reduce((n, x) => n + x.maxSeats, 0);

  const run = async () => {
    setError(null);
    try {
      const res = await populate.mutateAsync({ tableCount, style });
      toast.show(t('done', { tables: res.tables?.length ?? tableCount }));
      onDone();
    } catch (e) {
      setError(isApiError(e, 'POLICY_VIOLATION') ? t('hasBookings') : e instanceof Error ? e.message : t('failed'));
    }
  };

  return (
    <Card>
      <CardHeader title={t('title')} description={t('body')} />
      <CardBody className="flex flex-col gap-6">
        <div className="max-w-xs">
          <Input label={t('tableCount')} type="number" min={1} max={200} inputMode="numeric" value={tableCount} onChange={(e) => setTableCount(Number(e.target.value))} hint={t('preview', { tables: preview.length, seats })} />
        </div>
        <fieldset>
          <legend className="mb-3 text-sm font-medium">{t('style')}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {RESTAURANT_STYLES.map((s) => {
              const Icon = STYLE_ICONS[s];
              const on = style === s;
              return (
                <label key={s} className={cn('flex cursor-pointer flex-col gap-2 rounded-2xl border-2 bg-surface p-4 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus', on ? 'border-brand bg-brand-soft/40' : 'border-line hover:border-line-strong')}>
                  <input type="radio" name="style" value={s} checked={on} onChange={() => setStyle(s)} className="sr-only" />
                  <Icon size={22} aria-hidden="true" className={on ? 'text-brand' : 'text-ink-muted'} />
                  <span className="font-semibold">{t(`styles.${s}.title`)}</span>
                  <span className="text-sm text-ink-muted">{t(`styles.${s}.body`)}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <Alert tone="info">{t('what')}</Alert>
        {error && (
          <Alert tone="danger" live>
            {error}
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={run} loading={populate.isPending}>
            {t('cta')}
          </Button>
          <Button size="lg" variant="ghost" onClick={onSkip}>
            {t('skip')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function LiveCelebration({ slug }: { slug: string }) {
  const t = useTranslations('dashboard.setup');
  const router = useRouter();
  return (
    <Card>
      <CardBody className="flex flex-col items-start gap-3">
        <PartyPopper size={28} aria-hidden="true" className="text-brand" />
        <p className="font-semibold">{t('liveTitle')}</p>
        <p className="text-sm text-ink-muted">{t('liveBody')}</p>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/${slug}`} target="_blank" variant="secondary">
            {t('openBookingPage')}
          </LinkButton>
          <Button onClick={() => router.push('/dashboard')}>{t('goToday')}</Button>
        </div>
      </CardBody>
    </Card>
  );
}
