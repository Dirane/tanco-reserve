'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { checkPassword } from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { LoginResponse } from '@/lib/types';
import { Alert, Button, Card, CardBody, CardHeader, PasswordInput, PasswordStrength } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

/** First sign-in of new Tanco staff: replace the emailed temporary password before using the console. */
export function PlatformPasswordSetup() {
  const t = useDT('platform.password');
  const tl = useTranslations('login');
  const { session, adoptSession } = useAuth();
  const [v, setV] = useState({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const context = [session?.user.email, session?.user.name];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!v.current) errs.current = t('currentRequired');
    if (!checkPassword(v.next, context).ok) errs.next = t('notPassing');
    else if (v.next === v.current) errs.next = t('different');
    if (v.confirm !== v.next) errs.confirm = t('mismatch');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    try {
      // The change revokes the temporary session; continue with the fresh one it returns.
      adoptSession(await apiFetch<LoginResponse>('/v1/auth/password', { method: 'POST', body: { currentPassword: v.current, newPassword: v.next } }));
    } catch (err) {
      if (isApiError(err, 'POLICY_VIOLATION') && err.details.field === 'currentPassword') setErrors({ current: t('wrongCurrent') });
      else if (isApiError(err, 'VALIDATION_ERROR')) setErrors({ next: Object.values(err.fieldErrors())[0] ?? t('notPassing') });
      else setFormError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mt-1 text-ink-muted">{t('body')}</p>
      <Card className="mt-6">
        <CardHeader title={t('cardTitle')} />
        <CardBody>
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            {formError && (
              <Alert tone="danger" live>
                {formError}
              </Alert>
            )}
            <input type="text" name="username" autoComplete="username" value={session?.user.email ?? ''} readOnly hidden />
            <PasswordInput label={t('current')} autoComplete="current-password" value={v.current} onChange={(e) => setV({ ...v, current: e.target.value })} error={errors.current} showLabel={tl('showPassword')} hideLabel={tl('hidePassword')} />
            <PasswordInput
              label={t('new')}
              autoComplete="new-password"
              value={v.next}
              onChange={(e) => setV({ ...v, next: e.target.value })}
              error={errors.next}
              showLabel={tl('showPassword')}
              hideLabel={tl('hidePassword')}
              feedback={<PasswordStrength password={v.next} context={context} />}
            />
            <PasswordInput label={t('confirm')} autoComplete="new-password" value={v.confirm} onChange={(e) => setV({ ...v, confirm: e.target.value })} error={errors.confirm} showLabel={tl('showPassword')} hideLabel={tl('hidePassword')} />
            <Button type="submit" loading={busy}>
              {t('submit')}
            </Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
