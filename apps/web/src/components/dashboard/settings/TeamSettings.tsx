'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Inbox, Trash2, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import type { Member, Role } from '@/lib/types';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Dialog, ErrorState, Input, Select, Skeleton, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery } from '../hooks';

export function TeamSettings() {
  const t = useTranslations('dashboard.settings.team');
  const tr = useTranslations('dashboard.roles');
  const toast = useToast();
  const { session } = useAuth();
  const q = useAdminQuery<{ items: Member[] }>(['members'], '/v1/admin/members');
  const [v, setV] = useState<{ name: string; email: string; role: Role }>({ name: '', email: '', role: 'HOST' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [invited, setInvited] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const invite = useAdminMutation<typeof v, Member>((body) => ({ path: '/v1/admin/members', method: 'POST', body }));
  const remove = useAdminMutation<Member>((m) => ({ path: `/v1/admin/members/${m.id}`, method: 'DELETE' }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!v.name.trim()) errs.name = t('errors.name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) errs.email = t('errors.email');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setFormError(null);
    try {
      await invite.mutateAsync({ ...v, name: v.name.trim(), email: v.email.trim() });
      setInvited(v.email.trim());
      setV({ name: '', email: '', role: 'HOST' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('failed'));
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card>
        <CardHeader title={t('membersTitle')} description={t('membersBody')} />
        {q.isPending ? (
          <CardBody>
            <Skeleton className="h-40" />
          </CardBody>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <ul className="divide-y divide-line">
            {q.data.items.map((m) => (
              <li key={m.id} className="flex min-h-16 items-center gap-3 px-5 py-2">
                <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-muted font-semibold text-ink-muted">
                  {m.name[0]?.toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {m.name} {m.userId === session?.user.id && <span className="font-normal text-ink-subtle">({t('you')})</span>}
                  </span>
                  <span className="block truncate text-sm text-ink-muted">{m.email}</span>
                </span>
                <Badge tone={m.role === 'OWNER' ? 'brand' : m.role === 'MANAGER' ? 'info' : 'neutral'}>{tr(m.role)}</Badge>
                {m.userId !== session?.user.id && (
                  <Button variant="ghost" size="sm" className="h-10 w-10 px-0 text-danger" aria-label={t('remove', { name: m.name })} onClick={() => setRemoving(m)}>
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="self-start">
        <CardHeader title={t('inviteTitle')} description={t('inviteBody')} />
        <CardBody>
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            {formError && (
              <Alert tone="danger" live>
                {formError}
              </Alert>
            )}
            {invited && (
              <Alert tone="success" title={t('invited', { email: invited })} live>
                {t.rich('invitedBody', {
                  inbox: (chunks) => (
                    <Link href="/dev/inbox" target="_blank" className="inline-flex items-center gap-1 font-semibold underline">
                      <Inbox size={13} aria-hidden="true" />
                      {chunks}
                    </Link>
                  ),
                })}
              </Alert>
            )}
            <Input label={t('name')} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={errors.name} />
            <Input label={t('email')} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} error={errors.email} />
            <Select label={t('role')} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })} hint={t(`roleHint.${v.role}`)}>
              {(['HOST', 'MANAGER', 'OWNER'] as const).map((r) => (
                <option key={r} value={r}>
                  {tr(r)}
                </option>
              ))}
            </Select>
            <Button type="submit" loading={invite.isPending}>
              <UserPlus size={16} aria-hidden="true" />
              {t('send')}
            </Button>
          </form>
        </CardBody>
      </Card>

      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={t('removeTitle', { name: removing?.name ?? '' })}
        description={t('removeBody')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={async () => {
                if (!removing) return;
                try {
                  await remove.mutateAsync(removing);
                  toast.show(t('removed'));
                  setRemoving(null);
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                  setRemoving(null);
                }
              }}
            >
              {t('confirmRemove')}
            </Button>
          </>
        }
      />
    </div>
  );
}
