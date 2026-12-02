'use client';
import { useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { checkPassword, passwordChangeSchema } from '@tanco/shared';
import { useTranslations } from 'next-intl';
import { apiFetch, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { LoginResponse } from '@/lib/types';
import { Alert, Button, Card, CardBody, CardHeader, Input, PasswordInput, PasswordStrength, useToast } from '@/components/ui';
import { PageHeader } from '../PageHeader';
import { mustChangePassword, useMe } from './hooks';
import { useDT } from './i18n';

export function AccountView() {
  const t = useDT('dashboard.account');
  const tp = useDT('dashboard.pages.account');
  const tl = useTranslations('login');
  const sp = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { session, adoptSession } = useAuth();
  const me = useMe();
  const forced = mustChangePassword(me.data) || sp.get('required') === '1';
  const [v, setV] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const context = [session?.user.email, session?.user.name];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const parsed = passwordChangeSchema.safeParse({ currentPassword: v.currentPassword, newPassword: v.newPassword });
    if (!parsed.success) for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.path[0] === 'currentPassword' ? t('currentRequired') : i.message;
    if (!errs.newPassword && !checkPassword(v.newPassword, context).ok) errs.newPassword = t('notPassing');
    if (v.confirm !== v.newPassword) errs.confirm = t('mismatch');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    try {
      // The change revokes every older token, including this one: switch to the fresh session it returns.
      adoptSession(await apiFetch<LoginResponse>('/v1/auth/password', { method: 'POST', body: { currentPassword: v.currentPassword, newPassword: v.newPassword } }));
      await qc.invalidateQueries({ queryKey: ['me'] });
      setV({ currentPassword: '', newPassword: '', confirm: '' });
      toast.show(t('changed'));
      if (forced) router.replace('/dashboard');
    } catch (err) {
      if ((isApiError(err, 'POLICY_VIOLATION') && err.details.field === 'currentPassword') || isApiError(err, 'FORBIDDEN')) setErrors({ currentPassword: t('wrongCurrent') });
      else if (isApiError(err, 'VALIDATION_ERROR')) setErrors(err.fieldErrors());
      else if (isApiError(err, 'RATE_LIMITED')) setFormError(t('rateLimited'));
      else setFormError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={tp('title')} description={tp('subtitle')} />
      <div className="grid max-w-3xl gap-6">
        {forced && (
          <Alert tone="warning" title={t('forcedTitle')} live>
            {t('forcedBody')}
          </Alert>
        )}
        <Card>
          <CardHeader title={t('profileTitle')} />
          <CardBody>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-ink-subtle">{t('name')}</dt>
                <dd className="font-medium">{session?.user.name}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">{t('email')}</dt>
                <dd className="font-medium">{session?.user.email}</dd>
              </div>
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('passwordTitle')} description={t('passwordBody')} />
          <CardBody>
            <form noValidate onSubmit={submit} className="flex max-w-sm flex-col gap-4">
              {formError && (
                <Alert tone="danger" live>
                  {formError}
                </Alert>
              )}
              <input type="text" name="username" autoComplete="username" value={session?.user.email ?? ''} readOnly hidden />
              <Input label={t('current')} type="password" autoComplete="current-password" value={v.currentPassword} onChange={(e) => setV({ ...v, currentPassword: e.target.value })} error={errors.currentPassword} />
              <PasswordInput
                label={t('new')}
                autoComplete="new-password"
                value={v.newPassword}
                onChange={(e) => setV({ ...v, newPassword: e.target.value })}
                error={errors.newPassword}
                hint={t('newHint')}
                showLabel={tl('showPassword')}
                hideLabel={tl('hidePassword')}
                feedback={<PasswordStrength password={v.newPassword} context={context} />}
              />
              <Input label={t('confirm')} type="password" autoComplete="new-password" value={v.confirm} onChange={(e) => setV({ ...v, confirm: e.target.value })} error={errors.confirm} />
              <Button type="submit" loading={busy}>
                {!busy && <ShieldAlert size={16} aria-hidden="true" />}
                {t('submit')}
              </Button>
            </form>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
