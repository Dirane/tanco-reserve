'use client';
import { BusinessUnavailable, isBusinessUnavailable } from './BusinessUnavailable';
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Inbox, MailCheck, Search } from 'lucide-react';
import { apiFetch, isApiError } from '@/lib/api';
import { Alert, Button, ErrorState, Input, PageSpinner } from '@/components/ui';
import { DEMO_MODE } from '@/components/marketing/demo-data';
import { useEmbed } from './BookingShell';
import { useCatalog } from './hooks';
import { RestaurantHeader } from './RestaurantHeader';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Find my booking": the customer enters their email and gets each upcoming booking's manage link by email.
 * The confirmation is identical whether or not bookings exist, so the page reveals nothing about other people.
 */
export function FindBooking({ slug }: { slug: string }) {
  const t = useTranslations('bookingLinks');
  const { href } = useEmbed();
  const catalog = useCatalog(slug);
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  if (catalog.isPending) return <PageSpinner label={t('findTitle')} />;
  if (catalog.isError) return isBusinessUnavailable(catalog.error) ? <BusinessUnavailable /> : <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />;
  const r = catalog.data.restaurant;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!EMAIL_RE.test(value)) {
      setFieldError(t('emailInvalid'));
      emailRef.current?.focus();
      return;
    }
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/v1/public/booking-lookups', { method: 'POST', body: { tenant: slug, email: value } });
      setSentTo(value);
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) setFieldError(t('emailInvalid'));
      else if (isApiError(err, 'RATE_LIMITED')) setError(t('rateLimited'));
      else setError(t('generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <RestaurantHeader restaurant={r} compact />
      <section aria-labelledby="find-heading" className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] sm:p-7">
        {sentTo ? (
          <div className="flex flex-col items-start gap-4" role="status">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-success-soft text-success">
              <MailCheck size={24} aria-hidden="true" />
            </span>
            <div>
              <h1 id="find-heading" className="font-display text-2xl font-semibold">
                {t('sentTitle')}
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{t('sentBody', { email: sentTo, name: r.name })}</p>
            </div>
            {DEMO_MODE && (
              <Alert tone="info">
                {t.rich('devHint', {
                  inbox: (chunks) => (
                    <Link href="/dev/inbox?channel=email" target="_blank" className="inline-flex items-center gap-1 font-semibold text-info underline underline-offset-2">
                      <Inbox size={14} aria-hidden="true" />
                      {chunks}
                    </Link>
                  ),
                })}
              </Alert>
            )}
            <Button variant="secondary" onClick={() => { setSentTo(null); setEmail(''); }}>
              {t('tryAgain')}
            </Button>
          </div>
        ) : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-5">
            <div>
              <h1 id="find-heading" className="flex items-center gap-2 font-display text-2xl font-semibold">
                <Search size={22} aria-hidden="true" className="text-accent" />
                {t('findTitle')}
              </h1>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{t('findBody')}</p>
            </div>
            {error && (
              <Alert tone="danger" live>
                {error}
              </Alert>
            )}
            <Input
              ref={emailRef}
              label={t('email')}
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (fieldError) setFieldError(null);
              }}
              error={fieldError ?? undefined}
            />
            <Button type="submit" variant="accent" size="lg" block loading={busy}>
              {t('submit')}
            </Button>
          </form>
        )}
      </section>
      <Link href={href(`/${slug}`)} className="inline-flex min-h-11 w-fit items-center gap-2 text-[15px] font-medium text-ink-muted hover:text-ink">
        <ArrowLeft size={16} aria-hidden="true" />
        {t('backToBooking')}
      </Link>
    </div>
  );
}
