'use client';
import { BusinessUnavailable, isBusinessUnavailable } from '../BusinessUnavailable';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, SearchX, Store, UserRound } from 'lucide-react';
import { isApiError, type ApiError } from '@/lib/api';
import { formatDateTime, formatTime } from '@/lib/format';
import type { PublicService, ServiceHold, ServiceSlot, UniversalCatalog } from '@/lib/types-public';
import { isServiceCatalog } from '@/lib/types-public';
import { Alert, Button, EmptyState, ErrorState, LinkButton, PageSpinner } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import { Countdown } from '../Countdown';
import { useCatalog } from '../hooks';
import { BusinessHeader } from './BusinessHeader';
import { NotLiveCard } from './NotLiveCard';
import { PendingCheckout } from './PendingCheckout';
import { QuoteSummary } from './QuoteSummary';
import { ServiceBadges } from './ServiceCard';
import { ServiceDetailsForm } from './ServiceDetailsForm';
import { ServicePicker } from './ServicePicker';
import type { WaitlistContext } from './ServiceSlotPicker';
import { StepIndicator } from './StepIndicator';
import { useConfirm } from './useConfirm';
import { WaitlistForm } from './WaitlistForm';
import { createServiceHold } from './lib/confirm';
import { usePublicT } from './lib/i18n';
import type { Selection } from './lib/selection';
import { useServiceLabels } from './lib/useLabels';

type Notice = { tone: 'warning' | 'danger' | 'info'; title: string; body?: string; alternatives?: ServiceSlot[] } | null;

export function ServiceBookingFlow({ slug, serviceId }: { slug: string; serviceId: string }) {
  const t = usePublicT('svc.flow');
  const catalog = useCatalog(slug);
  const { href } = useEmbed();
  if (catalog.isPending) return <PageSpinner label={t('loading')} />;
  if (catalog.isError) {
    if (isBusinessUnavailable(catalog.error)) return <BusinessUnavailable />;
    if (isApiError(catalog.error, 'NOT_FOUND'))
      return <EmptyState icon={Store} title={t('businessNotFound')} description={t('businessNotFoundBody')} action={<LinkButton href="/" variant="secondary">{t('home')}</LinkButton>} />;
    return <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />;
  }
  const c = catalog.data as UniversalCatalog;
  const service = isServiceCatalog(c) ? c.services.find((s) => s.id === serviceId) : undefined;
  if (!service) {
    return (
      <EmptyState
        icon={SearchX}
        title={t('serviceNotFound')}
        description={t('serviceNotFoundBody')}
        action={<LinkButton href={href(`/${slug}`)} variant="secondary">{t('allServices')}</LinkButton>}
      />
    );
  }
  return <Flow catalog={c} service={service} />;
}

export function chooseStepLabel(model: PublicService['model']): 'chooseTime' | 'chooseClass' | 'chooseDates' {
  return model === 'CAPACITY_SESSION' ? 'chooseClass' : model === 'NIGHTLY_STAY' ? 'chooseDates' : 'chooseTime';
}

function Flow({ catalog, service }: { catalog: UniversalCatalog; service: PublicService }) {
  const t = usePublicT('svc.flow');
  const labels = useServiceLabels();
  const queryClient = useQueryClient();
  const { href, embed } = useEmbed();
  const slug = catalog.restaurant.slug;
  const zone = catalog.restaurant.time_zone;
  const live = catalog.restaurant.status === 'LIVE';
  const [selection, setSelection] = useState<Selection | null>(null);
  const [hold, setHold] = useState<ServiceHold | null>(null);
  const [holding, setHolding] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [waitlist, setWaitlist] = useState<WaitlistContext | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    for (const k of ['service-availability', 'service-sessions', 'stay-calendar', 'stay-quote']) queryClient.invalidateQueries({ queryKey: [k, slug] });
  }, [queryClient, slug]);

  const takenNotice = useCallback(
    (e: ApiError): Notice => {
      const alts = Array.isArray(e.details.alternatives) ? (e.details.alternatives as ServiceSlot[]).filter((s) => s && typeof s.start === 'string') : [];
      return { tone: 'danger', title: t('taken.title'), body: t('taken.body'), alternatives: alts };
    },
    [t],
  );

  const backToPicker = useCallback(
    (n: Notice) => {
      setHold(null);
      setNotice(n);
      setSelection(null);
      refresh();
    },
    [refresh],
  );

  const onExpired = useCallback(() => backToPicker({ tone: 'warning', title: t('expired.title'), body: t('expired.body') }), [backToPicker, t]);
  const confirm = useConfirm({ catalog, slug, onExpired, onTaken: (e) => backToPicker(takenNotice(e)) });

  // Move focus to the top of the step when it changes (keyboard + screen reader users).
  const lastStep = useRef<string | null>(null);
  useEffect(() => {
    const id = hold?.hold_id ?? 'choose';
    if (lastStep.current === null) {
      lastStep.current = id;
      return;
    }
    if (id === lastStep.current) return;
    lastStep.current = id;
    topRef.current?.focus();
  }, [hold?.hold_id]);

  const placeHold = async (sel: Selection) => {
    setNotice(null);
    setHolding(true);
    try {
      const h = await createServiceHold(slug, service.id, sel.holdBody);
      confirm.reset();
      setWaitlist(null);
      setHold(h);
    } catch (e) {
      if (isApiError(e, 'SLOT_UNAVAILABLE')) {
        setNotice(takenNotice(e));
        setSelection(null);
        refresh();
      } else if (isApiError(e, 'POLICY_VIOLATION')) setNotice({ tone: 'warning', title: t('policy'), body: e.message });
      else if (isApiError(e, 'RATE_LIMITED')) setNotice({ tone: 'warning', title: t('rateLimited') });
      else setNotice({ tone: 'danger', title: t('holdError'), body: e instanceof Error ? e.message : undefined });
    } finally {
      setHolding(false);
    }
  };

  const takeAlternative = (alt: ServiceSlot, base: Selection | null) => {
    const body = { ...(base?.holdBody ?? { quantity: 1 }), start: alt.start };
    const when = formatDateTime(alt.start, zone);
    const sel: Selection = {
      model: service.model,
      key: alt.start,
      holdBody: body,
      rescheduleBody: { start: alt.start },
      quote: alt.quote ?? base?.quote ?? null,
      quantity: base?.quantity ?? 1,
      when,
      detail: alt.end ? `${formatTime(alt.start, zone)} – ${formatTime(alt.end, zone)}` : undefined,
      staff: base?.staff ?? null,
      announce: when,
    };
    setSelection(sel);
    void placeHold(sel);
  };

  // Last selection survives the 409 reset so alternatives keep the quantity / duration / staff.
  const lastSelection = useRef<Selection | null>(null);
  const onSelection = useCallback((s: Selection | null) => {
    if (s) lastSelection.current = s;
    setSelection(s);
  }, []);

  const quote = hold?.quote ?? selection?.quote ?? null;
  const step = hold ? 2 : 1;
  const chooseLabel = t(`steps.${chooseStepLabel(service.model)}`);

  if (confirm.pendingCheckout?.checkout_url) {
    return (
      <div className="flex flex-col gap-6">
        <BusinessHeader catalog={catalog} compact />
        <PendingCheckout res={confirm.pendingCheckout} />
      </div>
    );
  }

  return (
    // Scroll margins keep focused controls clear of the sticky step bar and the phone summary bar (WCAG 2.4.11).
    <div className="flex flex-col gap-6 [&_*]:scroll-mt-20 [&_*]:scroll-mb-28 lg:[&_*]:scroll-mb-6">
      <div className="flex flex-col gap-4">
        <LinkButton href={href(`/${slug}`)} variant="ghost" size="sm" className="w-fit -ml-3">
          <ArrowLeft size={16} aria-hidden="true" />
          {t('allServices')}
        </LinkButton>
        <BusinessHeader catalog={catalog} compact />
      </div>

      <StepIndicator step={step} chooseLabel={chooseLabel} sticky={!embed} />

      <div className="flex flex-col gap-2">
        <h2 ref={topRef} tabIndex={-1} className="font-display text-2xl font-semibold outline-none">
          {step === 1 ? service.name : t('detailsTitle')}
        </h2>
        {step === 1 && (
          <>
            <p className="tabular text-[15px] text-ink">{labels.priceLine(service)}</p>
            {service.description && <p className="text-sm leading-relaxed text-ink-muted">{service.description}</p>}
            <ServiceBadges service={service} />
          </>
        )}
      </div>

      {!live ? (
        <NotLiveCard phone={catalog.restaurant.phone} />
      ) : (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
          <div className="flex min-w-0 flex-col gap-6 pb-6">
            {notice && !hold && (
              <Alert tone={notice.tone} title={notice.title} live>
                {notice.body}
                {notice.alternatives && notice.alternatives.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t('taken.alternatives')}>
                    {notice.alternatives.map((s) => (
                      <Button key={s.start} variant="secondary" size="sm" className="min-h-11" onClick={() => takeAlternative(s, lastSelection.current)}>
                        {s.label_local ?? formatDateTime(s.start, zone)}
                      </Button>
                    ))}
                  </div>
                )}
              </Alert>
            )}
            {waitlist && !hold && <WaitlistForm catalog={catalog} service={service} ctx={waitlist} onClose={() => setWaitlist(null)} />}

            {/* The picker stays mounted (hidden) during details so a restart keeps date / quantity choices. */}
            <div hidden={!!hold}>
              <ServicePicker catalog={catalog} service={service} selectedKey={selection?.key ?? null} onSelection={onSelection} onWaitlist={setWaitlist} />
            </div>

            {hold && (
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
                  <div className="min-w-0">
                    <p className="font-semibold">{service.name}</p>
                    <p className="flex items-center gap-1.5 text-sm text-ink-muted">
                      <CalendarDays size={14} aria-hidden="true" />
                      {selection?.when ?? formatDateTime(hold.start, zone)}
                    </p>
                    {selection?.staff && (
                      <p className="flex items-center gap-1.5 text-sm text-ink-muted">
                        <UserRound size={14} aria-hidden="true" />
                        {selection.staff}
                      </p>
                    )}
                  </div>
                  <Button variant="ghost" size="sm" className="min-h-11" onClick={() => backToPicker(null)}>
                    {t('change')}
                  </Button>
                </div>
                <Countdown expiresAt={hold.expires_at} onExpire={onExpired} label={t('holdNotice')} />
                <ServiceDetailsForm
                  catalog={catalog}
                  service={service}
                  quote={quote}
                  submitting={confirm.submitting}
                  serverErrors={confirm.serverErrors}
                  formError={confirm.formError}
                  onSubmit={(d) => confirm.submit(hold.hold_token, d)}
                />
              </div>
            )}
          </div>
          <QuoteSummary
            service={service}
            selection={selection}
            quote={quote}
            onContinue={hold ? undefined : () => selection && placeHold(selection)}
            continuing={holding}
            continueLabel={t('continue')}
          />
        </div>
      )}
    </div>
  );
}
