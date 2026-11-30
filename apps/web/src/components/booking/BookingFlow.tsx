'use client';
import { BusinessUnavailable, isBusinessUnavailable } from './BusinessUnavailable';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { Store } from 'lucide-react';
import { ApiError, apiFetch, isApiError, newIdempotencyKey } from '@/lib/api';
import { formatTime, todayIn } from '@/lib/format';
import type { Catalog, ConfirmBookingResponse, Hold, Slot } from '@/lib/types';
import { isServiceCatalog } from '@/lib/types-public';
import { Alert, Button, EmptyState, ErrorState, LinkButton, PageSpinner } from '@/components/ui';
import { useEmbed } from './BookingShell';
import { DetailsForm, type GuestDetails } from './DetailsForm';
import { useCatalog } from './hooks';
import { RestaurantHeader } from './RestaurantHeader';
import { SlotPicker, type SlotQuery } from './SlotPicker';
import { ServiceCatalog } from './universal/ServiceCatalog';

type Notice = { tone: 'warning' | 'danger' | 'info'; title: string; body?: string; alternatives?: Slot[] } | null;

export function BookingFlow({ slug }: { slug: string }) {
  const t = useTranslations('booking');
  const catalog = useCatalog(slug);

  if (catalog.isPending) return <PageSpinner label={t('loading')} />;
  if (catalog.isError) {
    if (isBusinessUnavailable(catalog.error)) return <BusinessUnavailable />;
    if (isApiError(catalog.error, 'NOT_FOUND')) {
      return <EmptyState icon={Store} title={t('notFoundTitle')} description={t('notFoundBody')} action={<LinkButton href="/" variant="secondary">{t('backHome')}</LinkButton>} />;
    }
    return <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />;
  }
  // Service tenants (salons, clinics, studios, hotels, rentals…) get the service catalog instead.
  if (isServiceCatalog(catalog.data)) return <ServiceCatalog catalog={catalog.data} />;
  return <Flow catalog={catalog.data} />;
}

function Flow({ catalog }: { catalog: Catalog }) {
  const t = useTranslations('booking');
  const router = useRouter();
  const queryClient = useQueryClient();
  const { embed, href } = useEmbed();
  const zone = catalog.restaurant.time_zone;
  const live = catalog.restaurant.status === 'LIVE';

  const [query, setQuery] = useState<SlotQuery>(() => ({
    partySize: Math.min(Math.max(2, catalog.rules.min_party), catalog.rules.max_party),
    date: todayIn(zone),
    areaId: '',
  }));
  const [hold, setHold] = useState<Hold | null>(null);
  const [busyStart, setBusyStart] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [pendingCheckout, setPendingCheckout] = useState<ConfirmBookingResponse | null>(null);
  const bookingKey = useRef<string | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const reloadTimes = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['availability', catalog.restaurant.slug] }),
    [queryClient, catalog.restaurant.slug],
  );

  // Move focus to the top of the step when it changes (keyboard + screen reader users).
  const lastHoldId = useRef<string | null>(null);
  useEffect(() => {
    const id = hold?.hold_id ?? null;
    if (id === lastHoldId.current) return;
    lastHoldId.current = id;
    topRef.current?.focus({ preventScroll: false });
  }, [hold?.hold_id]);

  const backToTimes = useCallback(
    (n: Notice) => {
      setHold(null);
      setNotice(n);
      setFormError(null);
      setServerErrors({});
      bookingKey.current = null;
      reloadTimes();
    },
    [reloadTimes],
  );

  const handleExpire = useCallback(() => {
    backToTimes({ tone: 'warning', title: t('expired.title'), body: t('expired.body') });
  }, [backToTimes, t]);

  const takenNotice = (err: ApiError): Notice => {
    const alts = Array.isArray(err.details.alternatives) ? (err.details.alternatives as Slot[]).filter((s) => s && s.start) : [];
    return { tone: 'danger', title: t('taken.title'), body: t('taken.body'), alternatives: alts };
  };

  const selectSlot = async (slot: Slot) => {
    setNotice(null);
    setBusyStart(slot.start);
    try {
      const h = await apiFetch<Hold>('/v1/public/booking-holds', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          tenant: catalog.restaurant.slug,
          start: slot.start,
          party_size: query.partySize,
          ...(query.areaId ? { area_id: query.areaId } : {}),
        },
      });
      bookingKey.current = newIdempotencyKey();
      setHold(h);
    } catch (e) {
      if (isApiError(e, 'SLOT_UNAVAILABLE')) {
        setNotice(takenNotice(e));
        reloadTimes();
      } else if (isApiError(e, 'POLICY_VIOLATION')) {
        setNotice({ tone: 'warning', title: t('policy.title'), body: e.message });
      } else if (isApiError(e, 'RATE_LIMITED')) {
        setNotice({ tone: 'warning', title: t('rateLimited') });
      } else {
        setNotice({ tone: 'danger', title: t('holdError'), body: e instanceof Error ? e.message : undefined });
      }
    } finally {
      setBusyStart(null);
    }
  };

  const submit = async (d: GuestDetails) => {
    if (!hold) return;
    setSubmitting(true);
    setFormError(null);
    setServerErrors({});
    try {
      const res = await apiFetch<ConfirmBookingResponse>('/v1/public/bookings', {
        method: 'POST',
        idempotencyKey: bookingKey.current ?? newIdempotencyKey(),
        body: {
          hold_token: hold.hold_token,
          guest: {
            name: d.name.trim(),
            ...(d.email.trim() ? { email: d.email.trim() } : {}),
            ...(d.phone.trim() ? { phone: d.phone.trim() } : {}),
            marketing_consent: false,
            sms_consent: d.sms,
          },
          ...(d.note.trim() ? { note: d.note.trim() } : {}),
          policy_accepted: true,
          consent_version: catalog.policy.consent_version,
        },
      });
      if (res.checkout_url) {
        if (embed) {
          // Payment pages must not run inside a third-party iframe: open a new tab.
          setPendingCheckout(res);
          setSubmitting(false);
          return;
        }
        window.location.assign(res.checkout_url);
        return;
      }
      router.push(href(`/${catalog.restaurant.slug}/confirmed?token=${encodeURIComponent(res.manage_token)}`));
    } catch (e) {
      setSubmitting(false);
      if (isApiError(e, 'HOLD_EXPIRED')) return handleExpire();
      if (isApiError(e, 'SLOT_UNAVAILABLE')) return backToTimes(takenNotice(e));
      if (isApiError(e, 'VALIDATION_ERROR')) {
        setServerErrors(e.fieldErrors());
        setFormError(t('details.errors.fix'));
        return;
      }
      setFormError(e instanceof Error ? e.message : t('details.errors.generic'));
    }
  };

  if (pendingCheckout?.checkout_url) {
    return (
      <div className="flex flex-col gap-6">
        <RestaurantHeader restaurant={catalog.restaurant} compact />
        <Alert tone="warning" title={t('checkout.title')}>
          {t('checkout.body')}
        </Alert>
        <a
          href={pendingCheckout.checkout_url}
          target="_blank"
          rel="noopener"
          className="inline-flex min-h-13 items-center justify-center rounded-xl bg-accent px-6 font-semibold text-accent-ink"
        >
          {t('checkout.pay')}
        </a>
        <a href={pendingCheckout.manage_url} target="_blank" rel="noopener" className="text-center text-sm text-ink-muted underline">
          {t('checkout.manage')}
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <RestaurantHeader restaurant={catalog.restaurant} compact={!!hold || embed} links={hold ? undefined : catalog} />

      <div ref={topRef} tabIndex={-1} className="outline-none">
        <Stepper step={hold ? 2 : 1} />
      </div>

      {!live ? (
        <div className="rounded-2xl border border-line bg-surface p-6 text-center shadow-[var(--shadow-card)]">
          <p className="font-display text-xl font-semibold">{t('notLive.title')}</p>
          <p className="mt-2 text-ink-muted">{t('notLive.body')}</p>
          {catalog.restaurant.phone && (
            <a href={`tel:${catalog.restaurant.phone.replace(/\s/g, '')}`} className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-accent px-5 font-medium text-accent-ink">
              {t('notLive.call', { phone: catalog.restaurant.phone })}
            </a>
          )}
        </div>
      ) : hold ? (
        <DetailsForm
          catalog={catalog}
          hold={hold}
          submitting={submitting}
          serverErrors={serverErrors}
          formError={formError}
          onSubmit={submit}
          onBack={() => backToTimes(null)}
          onExpire={handleExpire}
        />
      ) : (
        <>
          {notice && (
            <Alert tone={notice.tone} title={notice.title} live>
              {notice.body}
              {notice.alternatives && notice.alternatives.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="sr-only">{t('taken.alternatives')}</span>
                  {notice.alternatives.map((s) => (
                    <Button key={s.start} variant="secondary" size="sm" onClick={() => selectSlot(s)}>
                      {s.label_local ?? formatTime(s.start, zone)}
                    </Button>
                  ))}
                </div>
              )}
            </Alert>
          )}
          <SlotPicker catalog={catalog} value={query} onChange={setQuery} onSelect={selectSlot} busyStart={busyStart} />
        </>
      )}
    </div>
  );
}

function Stepper({ step }: { step: 1 | 2 }) {
  const t = useTranslations('booking.steps');
  const steps = [t('choose'), t('details'), t('done')];
  return (
    <ol className="flex items-center gap-2 text-sm" aria-label={t('label')}>
      {steps.map((s, i) => {
        const n = i + 1;
        const state = n < step ? 'done' : n === step ? 'current' : 'todo';
        return (
          <li key={s} className="flex flex-1 items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
            <span
              className={
                state === 'todo'
                  ? 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong text-xs font-semibold text-ink-muted'
                  : 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-ink'
              }
            >
              {n}
            </span>
            <span className={state === 'current' ? 'whitespace-nowrap font-semibold text-ink' : 'sr-only whitespace-nowrap text-ink-muted sm:not-sr-only'}>{s}</span>
            {n < steps.length && <span aria-hidden="true" className="h-px flex-1 bg-line" />}
          </li>
        );
      })}
    </ol>
  );
}
