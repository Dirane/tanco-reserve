'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Building2, Inbox, KeyRound } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Logo } from '@/components/Logo';
import { Alert, Button, Input } from '@/components/ui';
import { useDT } from './universal/i18n';
import { lockedUntilFrom, useCountdown } from './universal/lockout';

type Step = 'credentials' | 'mfa' | 'restaurant';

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

  useEffect(() => {
    if (ready && session && step === 'credentials') router.replace(next);
  }, [ready, session, step, next, router]);

  useEffect(() => {
    if (step === 'mfa') codeRef.current?.focus();
  }, [step]);

  const afterLogin = (memberships: unknown[]) => {
    setLockedUntil(null);
    if (memberships.length > 1) setStep('restaurant');
    else router.replace(next);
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

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <Logo />
        <main id="main" className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          {step === 'credentials' && (
            <form noValidate onSubmit={submitCredentials} className="flex flex-col gap-5">
              <div>
                <h1 className="font-display text-3xl font-semibold">{t('title')}</h1>
                <p className="mt-1.5 text-ink-muted">{t('subtitle')}</p>
              </div>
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
              <Input label={t('password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErrors.password} />
              <Button type="submit" size="lg" block loading={busy} disabled={locked}>
                {t('submit')}
              </Button>
              <p className="text-center text-sm text-ink-muted">
                {tl('noAccount')}{' '}
                <Link href="/signup" className="font-semibold text-brand underline-offset-2 hover:underline">
                  {tl('signupLink')}
                </Link>
              </p>
              <p className="rounded-xl bg-surface-muted px-4 py-3 text-[13px] leading-5 text-ink-muted">{t('demoHint')}</p>
            </form>
          )}

          {step === 'mfa' && (
            <form noValidate onSubmit={submitCode} className="flex flex-col gap-5">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <KeyRound size={22} aria-hidden="true" />
              </span>
              <div>
                <h1 className="font-display text-3xl font-semibold">{t('mfaTitle')}</h1>
                <p className="mt-1.5 text-ink-muted">{t('mfaSubtitle', { email })}</p>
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
                className="tabular text-center text-2xl tracking-[0.5em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                error={fieldErrors.code}
              />
              <Button type="submit" size="lg" block loading={busy}>
                {t('verify')}
              </Button>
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
              <Button variant="ghost" onClick={() => { setStep('credentials'); setCode(''); setError(null); }}>
                <ArrowLeft size={16} aria-hidden="true" />
                {t('back')}
              </Button>
            </form>
          )}

          {step === 'restaurant' && session && (
            <div className="flex flex-col gap-5">
              <div>
                <h1 className="font-display text-3xl font-semibold">{t('pickTitle')}</h1>
                <p className="mt-1.5 text-ink-muted">{t('pickSubtitle')}</p>
              </div>
              <ul className="flex flex-col gap-2">
                {session.memberships.map((m) => (
                  <li key={m.restaurantId}>
                    <button
                      type="button"
                      onClick={() => { switchRestaurant(m.restaurantId); router.replace(next); }}
                      className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-line-strong bg-surface px-4 text-left hover:border-brand hover:bg-brand-soft"
                    >
                      <Building2 size={18} aria-hidden="true" className="text-brand" />
                      <span className="flex-1 font-medium">{m.restaurantName}</span>
                      <span className="text-xs font-semibold uppercase text-ink-subtle">{m.role}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </main>
      </div>
      <aside aria-hidden="true" className="relative hidden overflow-hidden bg-[#2a1d17] lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,#a3402a_0,transparent_45%),radial-gradient(circle_at_80%_80%,#6b4a2b_0,transparent_40%)] opacity-70" />
        <div className="relative flex h-full flex-col justify-end p-12 text-white">
          <p className="font-display text-4xl font-semibold leading-tight">{t('asideTitle')}</p>
          <p className="mt-3 max-w-md text-white/80">{t('asideBody')}</p>
        </div>
      </aside>
    </div>
  );
}
