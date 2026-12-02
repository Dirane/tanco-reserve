'use client';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, UserPlus } from 'lucide-react';
import {
  normalizePlatformPermissions,
  PLATFORM_ACCESS_LEVELS,
  PLATFORM_PERMISSION_REQUIRES,
  PLATFORM_PERMISSIONS,
  platformAccessLevel,
  platformStaffCreateSchema,
  type PlatformAccessLevel,
  type PlatformPermission,
} from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import { Alert, Badge, Button, Checkbox, Dialog, EmptyState, ErrorState, Input, Skeleton, useToast, type Tone } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';

export interface StaffMember {
  id: string;
  email: string;
  name: string;
  permissions: PlatformPermission[];
  level: PlatformAccessLevel;
  mfaEnabled: boolean;
  pendingFirstSignIn: boolean;
  isYou: boolean;
  createdAt: string;
}

/** Translation keys can't contain dots: tenants.view -> tenantsView. */
export const permKey = (p: string) => p.replace(/\.(\w)/g, (_, c: string) => c.toUpperCase());
const LEVELS = ['support', 'operations', 'admin', 'custom'] as const;
const LEVEL_TONE: Record<PlatformAccessLevel, Tone> = { support: 'neutral', operations: 'info', admin: 'brand', custom: 'warning' };

export function LevelBadge({ level }: { level: PlatformAccessLevel }) {
  const t = useDT('platform.staff');
  return <Badge tone={LEVEL_TONE[level]}>{t(`levels.${level}.name`)}</Badge>;
}

/** Tanco staff: who can use the platform console and with which privileges. Needs `staff.manage`. */
export function PlatformStaff() {
  const t = useDT('platform.staff');
  const [editing, setEditing] = useState<StaffMember | 'new' | null>(null);
  const [removing, setRemoving] = useState<StaffMember | null>(null);
  const list = useQuery({ queryKey: ['platform', 'staff'], queryFn: () => apiFetch<{ items: StaffMember[] }>('/v1/platform/staff') });

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="mt-1 max-w-2xl text-ink-muted">{t('subtitle')}</p>
        </div>
        <Button onClick={() => setEditing('new')}>
          <UserPlus size={16} aria-hidden="true" />
          {t('add')}
        </Button>
      </div>

      <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
        {list.isPending ? (
          <Skeleton className="m-4 h-40" />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState title={t('none')} />
        ) : (
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">{t('tableCaption')}</caption>
            <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">{t('person')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('access')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('privileges')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('signIn')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold"><span className="sr-only">{t('actions')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.data.items.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-2 font-semibold">
                      {s.name}
                      {s.isYou && <Badge tone="accent">{t('you')}</Badge>}
                    </span>
                    <span className="block text-ink-muted">{s.email}</span>
                  </td>
                  <td className="px-4 py-3">
                    <LevelBadge level={s.level} />
                  </td>
                  <td className="px-4 py-3">
                    <ul className="flex flex-wrap gap-1">
                      {s.permissions.map((p) => (
                        <li key={p} className="rounded-md bg-surface-muted px-2 py-0.5 text-xs">{t(`perms.${permKey(p)}.name`)}</li>
                      ))}
                    </ul>
                  </td>
                  <td className="px-4 py-3">
                    {s.pendingFirstSignIn ? (
                      <Badge tone="warning">{t('pending')}</Badge>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-success">
                        <ShieldCheck size={14} aria-hidden="true" />
                        {t('mfaOn')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {s.isYou ? (
                      <span className="text-xs text-ink-muted">{t('selfNote')}</span>
                    ) : (
                      <span className="inline-flex gap-1">
                        <Button size="sm" variant="secondary" className="min-h-11" onClick={() => setEditing(s)}>
                          {t('edit')}
                          <span className="sr-only"> {s.name}</span>
                        </Button>
                        <Button size="sm" variant="ghost" className="min-h-11 text-danger" onClick={() => setRemoving(s)}>
                          {t('remove')}
                          <span className="sr-only"> {s.name}</span>
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && <StaffDialog member={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveDialog member={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function StaffDialog({ member, onClose }: { member: StaffMember | null; onClose: () => void }) {
  const t = useDT('platform.staff');
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(member?.name ?? '');
  const [email, setEmail] = useState('');
  const [perms, setPerms] = useState<PlatformPermission[]>(member?.permissions ?? [...PLATFORM_ACCESS_LEVELS.support]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const level = platformAccessLevel(perms);

  const save = useMutation({
    mutationFn: () =>
      member
        ? apiFetch<StaffMember>(`/v1/platform/staff/${member.id}`, { method: 'PATCH', body: { name: name.trim(), permissions: perms } })
        : apiFetch<StaffMember>('/v1/platform/staff', { method: 'POST', body: { name: name.trim(), email: email.trim(), permissions: perms } }),
    onSuccess: async (s) => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.show(t(member ? 'savedToast' : 'addedToast', { name: s.name }));
      onClose();
    },
    onError: (e) => {
      if (isApiError(e, 'VALIDATION_ERROR')) setErrors(e.fieldErrors());
      else setFormError(e instanceof Error ? e.message : t('failed'));
    },
  });

  const toggle = (p: PlatformPermission, on: boolean) => {
    let next = on ? [...perms, p] : perms.filter((x) => x !== p);
    // Turning off a privilege also turns off the ones that depend on it (suspend needs view).
    if (!on) next = next.filter((x) => !(PLATFORM_PERMISSION_REQUIRES[x] ?? []).includes(p));
    setPerms(normalizePlatformPermissions(next));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = t('nameRequired');
    if (!member && !platformStaffCreateSchema.shape.email.safeParse(email.trim()).success) errs.email = t('emailInvalid');
    if (!perms.length) errs.permissions = t('permsRequired');
    setErrors(errs);
    setFormError(null);
    if (!Object.keys(errs).length) save.mutate();
  };

  return (
    <Dialog open onClose={onClose} title={member ? t('editTitle', { name: member.name }) : t('addTitle')} description={member ? member.email : t('addBody')}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-5">
        {formError && (
          <Alert tone="danger" live>
            {formError}
          </Alert>
        )}
        <Input label={t('nameLabel')} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} error={errors.name} autoComplete="off" />
        {!member && <Input label={t('emailLabel')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} hint={t('emailHint')} error={errors.email} autoComplete="off" />}

        <fieldset>
          <legend className="text-sm font-medium">{t('levelLegend')}</legend>
          <p className="mb-2 text-sm text-ink-muted">{t('levelHint')}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {LEVELS.map((l) => {
              const checked = level === l;
              const custom = l === 'custom';
              return (
                <label
                  key={l}
                  className={`flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus ${checked ? 'border-brand bg-brand-soft/50' : 'border-line hover:bg-surface-muted'} ${custom ? 'cursor-default' : ''}`}
                >
                  <input
                    type="radio"
                    name="staff-level"
                    value={l}
                    checked={checked}
                    disabled={custom && !checked}
                    onChange={() => !custom && setPerms([...PLATFORM_ACCESS_LEVELS[l as Exclude<PlatformAccessLevel, 'custom'>]])}
                    className="mt-1 h-4 w-4 accent-[var(--brand)]"
                  />
                  <span>
                    <span className="block font-semibold">{t(`levels.${l}.name`)}</span>
                    <span className="block text-sm text-ink-muted">{t(`levels.${l}.body`)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset aria-describedby={errors.permissions ? 'perm-error' : undefined}>
          <legend className="text-sm font-medium">{t('privilegesLegend')}</legend>
          <p className="mb-1 text-sm text-ink-muted">{t('privilegesHint')}</p>
          {PLATFORM_PERMISSIONS.map((p) => {
            const needed = (PLATFORM_PERMISSION_REQUIRES[p] ?? []).filter((r) => !perms.includes(r));
            return (
              <Checkbox
                key={p}
                label={t(`perms.${permKey(p)}.name`)}
                hint={t(`perms.${permKey(p)}.body`) + (needed.length && !perms.includes(p) ? ` ${t('alsoAdds', { names: needed.map((r) => t(`perms.${permKey(r)}.name`)).join(', ') })}` : '')}
                checked={perms.includes(p)}
                onChange={(e) => toggle(p, e.target.checked)}
              />
            );
          })}
          {errors.permissions && (
            <p id="perm-error" role="alert" className="mt-1 text-sm font-medium text-danger">
              {errors.permissions}
            </p>
          )}
        </fieldset>

        {!member && <p className="rounded-xl bg-info-soft px-4 py-3 text-sm text-info">{t('inviteNote')}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {member ? t('save') : t('create')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDialog({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const t = useDT('platform.staff');
  const toast = useToast();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () => apiFetch(`/v1/platform/staff/${member.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform'] });
      toast.show(t('removedToast', { name: member.name }));
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : t('failed')),
  });
  return (
    <Dialog open onClose={onClose} title={t('removeTitle', { name: member.name })} description={t('removeBody')}>
      <div className="flex flex-col gap-4">
        {error && (
          <Alert tone="danger" live>
            {error}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="danger" loading={run.isPending} onClick={() => run.mutate()}>
            {t('removeConfirm')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
