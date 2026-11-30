'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Building2, CalendarCheck2, Check, ChevronDown, Inbox, KeyRound } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Input, PasswordInput } from '@/components/ui';
import { AuthLayout } from '@/components/marketing/AuthLayout';
import { DEMO_ACCOUNTS, DEMO_MODE } from '@/components/marketing/demo-data';
import { useDT } from './universal/i18n';
import { lockedUntilFrom, useCountdown } from './universal/lockout';

type Step = 'credentials' | 'mfa' | 'restaurant' | 'done';

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function LoginForm({ next }: { next: string }) {
  const t = useTranslations('login');
  const router = useRouter();
  const { ready, session, login, verifyMfa, switchRestaurant } = useAuth();
  const [step, setStep] = useState<Step>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; code?: string }>({});
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const tl = useDT('login');
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const lockSeconds = useCountdown(lockedUntil);
  const locked = lockSeconds > 0;

  // Tanco operators who are not members of any business land in the platform console.
  useEffect(() => {
    if (!ready || !session || (step !== 'credentials' && step !== 'done')) return;
    router.replace(session.platformAdmin && session.memberships.length === 0 ? '/platform' : next);
  }, [ready, session, step, next, router]);

  useEffect(() => {
    if (step === 'mfa') codeRef.current?.focus();
  }, [step]);

  const afterLogin = (memberships: unknown[]) => {
    setLockedUntil(null);
    setStep(memberships.length > 1 ? 'restaurant' : 'done');
  };

  const describe = (e: unknown) => {
    if (isApiError(e, 'ACCOUNT_LOCKED') || (isApiError(e) && e.status === 423)) {
      setLockedUntil(lockedUntilFrom(e.details, Date.now()));
      return null;
    }
    if (isApiError(e, 'UNAUTHENTICATED')) return step === 'mfa' ? t('badCode') : t('badCredentials');
    if (isApiError(e, 'RATE_LIMITED')) return t('rateLimited');
    if (isApiError(e, 'NETWORK_ERROR')) return t('network');
    if (isApiError(e, 'VALIDATION_ERROR')) return step === 'mfa' ? t('badCode') : t('checkFields');
    return e instanceof Error ? e.message : t('generic');
  };

  const submitCredentials = async (ev: FormEvent) => {
    ev.preventDefault();
    const fe: typeof fieldErrors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) fe.email = t('emailInvalid');
    if (!password) fe.password = t('passwordRequired');
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    setError(null);
    try {
      const res = await login(email.trim(), password);
      if (res.mfaRequired) {
        setChallengeId(res.challengeId);
        setStep('mfa');
      } else afterLogin(res.memberships);
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setFieldErrors({ code: t('codeInvalid') });
      return;
    }
    setFieldErrors({});
    setBusy(true);
    setError(null);
    try {
      afterLogin(await verifyMfa(challengeId, code));
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };

  const ts = useTranslations('site');
  const fillDemo = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('demo1234');
    setFieldErrors({});
    setError(null);
  };

  const aside = (
    <>
      <p className="font-display text-4xl font-semibold leading-tight xl:text-5xl">{t('asideTitle')}</p>
      <p className="mt-4 max-w-md text-lg text-white/80">{t('asideBody')}</p>
      <ul className="mt-8 flex flex-col gap-3 text-[15px]">
        {[t('aside1'), t('aside2'), t('aside3')].map((x) => (
          <li key={x} className="flex items-center gap-3">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15">
              <Check size={14} />
            </span>
            {x}
          </li>
        ))}
      </ul>
      <div className="mt-12 max-w-sm rounded-2xl bg-white/10 p-5 ring-1 ring-white/15 backdrop-blur">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2 font-semibold">
            <CalendarCheck2 size={18} />
            {t('asideToday')}
          </p>
          <p className="text-sm text-white/75">{t('asideBooked', { count: 14 })}</p>
        </div>
        <ul className="mt-4 flex flex-col gap-2 text-sm">
          {[
            ['9:00', 'Cut & blow-dry', 'Maya'],
            ['10:30', 'Colour', 'Leo'],
            ['12:00', 'Beard trim', 'Maya'],
          ].map(([time, what, who]) => (
            <li key={time} className="flex items-center gap-3 rounded-xl bg-white/10 px-3 py-2.5">
              <span className="tabular w-12 font-semibold">{time}</span>
              <span className="flex-1">{what}</span>
              <span className="text-white/75">{who}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );

  return (
    <AuthLayout aside={aside} backLabel={ts('backHome')} switchPrompt={tl('noAccount')} switchLabel={ts('getStarted')} switchHref="/signup">
      {step === 'done' && (
        <p role="status" className="py-6 text-center text-ink-muted">
          {tl('signingIn')}
        </p>
      )}
      {step === 'credentials' && (
        <div className="flex flex-col gap-6">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{t('title')}</h1>
            <p className="mt-2 text-lg text-ink-muted">{t('subtitle')}</p>
          </div>
          <form noValidate onSubmit={submitCredentials} className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] sm:p-7">
            {error && (
              <Alert tone="danger" live>
                {error}
              </Alert>
            )}
            {locked && (
              <Alert tone="warning" title={tl('lockedTitle')} live>
                <span aria-live="off">{tl('lockedBody', { time: formatCountdown(lockSeconds) })}</span>
              </Alert>
            )}
            <Input label={t('email')} type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErrors.email} autoFocus />
            <PasswordInput
              label={t('password')}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
              showLabel={t('showPassword')}
              hideLabel={t('hidePassword')}
            />
            <Button type="submit" size="lg" block loading={busy} disabled={locked}>
              {t('submit')}
            </Button>
          </form>
          <p className="text-center text-[15px] text-ink-muted sm:hidden">
            {tl('noAccount')}{' '}
            <Link href="/signup" className="font-semibold text-brand underline-offset-4 hover:underline">
              {tl('signupLink')}
            </Link>
          </p>
          {DEMO_MODE && (
            <details className="group rounded-2xl border border-line bg-surface-muted/60">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-5 py-3 font-medium text-ink [&::-webkit-details-marker]:hidden">
                {t('demoTitle')}
                <ChevronDown size={18} aria-hidden="true" className="text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
              </summary>
              <div className="px-5 pb-5">
                <p className="text-[15px] text-ink-muted">{t('demoBody')}</p>
                <ul className="mt-3 flex flex-col gap-1.5">
                  {DEMO_ACCOUNTS.map((a) => (
                    <li key={a.email}>
                      <button
                        type="button"
                        onClick={() => fillDemo(a.email)}
                        className="flex min-h-12 w-full flex-col items-start justify-center rounded-xl border border-line bg-surface px-4 py-2 text-left hover:border-brand/50 focus-visible:outline-3"
                      >
                        <span className="text-[15px] font-medium text-ink">{a.email}</span>
                        <span className="text-sm text-ink-muted">{a.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          )}
        </div>
      )}

      {step === 'mfa' && (
        <form noValidate onSubmit={submitCode} className="flex flex-col gap-5">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
            <KeyRound size={22} aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{t('mfaTitle')}</h1>
            <p className="mt-2 text-lg text-ink-muted">{t('mfaSubtitle', { email })}</p>
          </div>
          {error && (
            <Alert tone="danger" live>
              {error}
            </Alert>
          )}
          <Input
            ref={codeRef}
            label={t('code')}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            className="tabular min-h-14 text-center text-2xl tracking-[0.5em]"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            error={fieldErrors.code}
          />
          <Button type="submit" size="lg" block loading={busy}>
            {t('verify')}
          </Button>
          {DEMO_MODE && (
            <Alert tone="info">
              {t.rich('mfaHint', {
                inbox: (chunks) => (
                  <Link href="/dev/inbox?channel=email" target="_blank" className="inline-flex items-center gap-1 font-semibold text-info underline underline-offset-2">
                    <Inbox size={14} aria-hidden="true" />
                    {chunks}
                  </Link>
                ),
              })}
            </Alert>
          )}
          <Button variant="ghost" onClick={() => { setStep('credentials'); setCode(''); setError(null); }}>
            <ArrowLeft size={16} aria-hidden="true" />
            {t('back')}
          </Button>
        </form>
      )}

      {step === 'restaurant' && session && (
        <div className="flex flex-col gap-5">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{tl('pickTitle')}</h1>
            <p className="mt-2 text-lg text-ink-muted">{tl('pickSubtitle')}</p>
          </div>
          <ul className="flex flex-col gap-2">
            {session.memberships.map((m) => (
              <li key={m.restaurantId}>
                <button
                  type="button"
                  onClick={() => { switchRestaurant(m.restaurantId); router.replace(next); }}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-line-strong bg-surface px-4 text-left hover:border-brand hover:bg-brand-soft focus-visible:outline-3"
                >
                  <Building2 size={18} aria-hidden="true" className="text-brand" />
                  <span className="flex-1 font-medium">{m.restaurantName}</span>
                  <span className="text-sm font-medium capitalize text-ink-muted">{m.role.toLowerCase()}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AuthLayout>
  );
}
