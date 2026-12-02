'use client';
import { useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { accountUpdateSchema, checkPassword, passwordChangeSchema } from '@tanco/shared';
import { useTranslations } from 'next-intl';
import { apiFetch, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { LoginResponse } from '@/lib/types';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Input, PasswordInput, PasswordStrength, Skeleton, useToast } from '@/components/ui';
import { PageHeader } from '../PageHeader';
import { mustChangePassword, useMe } from './hooks';
import { useDT } from './i18n';

interface Account {
  id: string;
  name: string;
  email: string;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  platformAdmin: boolean;
  memberships: { tenantId: string; name: string; role: 'OWNER' | 'MANAGER' | 'HOST' }[];
}
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Your account, for every signed-in person (business staff in the dashboard, Tanco staff in /platform). */
export function AccountView({ home = '/dashboard' }: { home?: string }) {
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
      if (forced) router.replace(home);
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
        <Profile />
        <Security />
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
        <Devices />
        <Access />
      </div>
    </>
  );
}

function useAccount() {
  const { session } = useAuth();
  return useQuery({ queryKey: ['account', session?.user.id], queryFn: () => apiFetch<Account>('/v1/auth/account'), enabled: !!session });
}

function Profile() {
  const t = useDT('dashboard.account');
  const toast = useToast();
  const qc = useQueryClient();
  const { adoptSession } = useAuth();
  const a = useAccount();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const value = name ?? a.data?.name ?? '';
  const save = useMutation({
    mutationFn: () => apiFetch<LoginResponse>('/v1/auth/account', { method: 'PATCH', body: { name: value.trim() } }),
    onSuccess: async (res) => {
      adoptSession(res);
      await qc.invalidateQueries({ queryKey: ['account'] });
      setName(null);
      toast.show(t('saved'));
    },
    onError: (e) => setError(e instanceof Error ? e.message : t('failed')),
  });
  return (
    <Card>
      <CardHeader title={t('profileTitle')} description={t('profileBody')} />
      <CardBody>
        {a.isPending ? (
          <Skeleton className="h-24" />
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (!accountUpdateSchema.safeParse({ name: value }).success) return setError(t('nameRequired'));
              setError(null);
              save.mutate();
            }}
          >
            <Input label={t('name')} autoComplete="name" value={value} maxLength={120} onChange={(e) => setName(e.target.value)} error={error ?? undefined} wrapperClassName="flex-1" />
            <Input label={t('email')} value={a.data?.email ?? ''} readOnly disabled wrapperClassName="flex-1" />
            <Button type="submit" loading={save.isPending} disabled={!name || name.trim() === a.data?.name} className="sm:mb-[2px]">
              {t('save')}
            </Button>
          </form>
        )}
      </CardBody>
    </Card>
  );
}

function Security() {
  const t = useDT('dashboard.account');
  const a = useAccount();
  if (!a.data) return null;
  return (
    <Card>
      <CardHeader title={t('securityTitle')} />
      <CardBody>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-ink-subtle">{t('twoStep')}</dt>
            <dd className="mt-1 flex items-start gap-2">
              {a.data.mfaEnabled ? <ShieldCheck size={18} aria-hidden="true" className="shrink-0 text-success" /> : <ShieldAlert size={18} aria-hidden="true" className="shrink-0 text-warning" />}
              <span>
                {a.data.mfaEnabled ? t('twoStepOn') : t('twoStepOff')}
                {a.data.mfaRequired && <span className="block text-ink-muted">{t('twoStepRequired')}</span>}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{t('lastSignIn')}</dt>
            <dd className="mt-1 font-medium">{a.data.lastLoginAt ? when(a.data.lastLoginAt) : '—'}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{t('memberSince')}</dt>
            <dd className="mt-1 font-medium">{new Date(a.data.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</dd>
          </div>
        </dl>
      </CardBody>
    </Card>
  );
}

function Devices() {
  const t = useDT('dashboard.account');
  const toast = useToast();
  const { adoptSession } = useAuth();
  const run = useMutation({
    mutationFn: () => apiFetch<LoginResponse>('/v1/auth/sessions/sign-out-others', { method: 'POST' }),
    onSuccess: (res) => {
      adoptSession(res);
      toast.show(t('signedOutOthers'));
    },
  });
  return (
    <Card>
      <CardHeader title={t('sessionsTitle')} description={t('sessionsBody')} />
      <CardBody>
        {run.isError && (
          <Alert tone="danger" live className="mb-3">
            {run.error instanceof Error ? run.error.message : t('failed')}
          </Alert>
        )}
        <Button variant="secondary" loading={run.isPending} onClick={() => run.mutate()}>
          <LogOut size={16} aria-hidden="true" />
          {t('signOutOthers')}
        </Button>
      </CardBody>
    </Card>
  );
}

function Access() {
  const t = useDT('dashboard.account');
  const tr = useDT('platform.roles');
  const a = useAccount();
  if (!a.data) return null;
  return (
    <Card>
      <CardHeader title={t('accessTitle')} />
      <CardBody className="flex flex-col gap-3 text-sm">
        {a.data.platformAdmin && (
          <p className="flex items-center gap-2">
            <ShieldCheck size={18} aria-hidden="true" className="text-brand" />
            {t('platformAccess')}
          </p>
        )}
        {a.data.memberships.length === 0 ? (
          !a.data.platformAdmin && <p className="text-ink-muted">{t('noBusinesses')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {a.data.memberships.map((m) => (
              <li key={m.tenantId} className="flex items-center gap-2">
                <Building2 size={18} aria-hidden="true" className="text-ink-muted" />
                <span className="flex-1">{m.name}</span>
                <Badge>{tr(m.role)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
