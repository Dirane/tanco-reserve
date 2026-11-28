'use client';
import { useMemo, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { isApiError } from '@/lib/api';
import { canManage, useAuth } from '@/lib/auth';
import type { Restaurant } from '@/lib/types';
import { Alert, Button, Input, Select, Textarea, useToast } from '@/components/ui';
import { useAdminMutation } from '../hooks';

const COMMON_ZONES = ['America/Chicago', 'America/New_York', 'America/Denver', 'America/Los_Angeles', 'America/Phoenix', 'Europe/London', 'Europe/Paris', 'Africa/Lagos', 'Asia/Tokyo', 'Australia/Sydney'];

export function RestaurantForm({ restaurant, onSaved, submitLabel }: { restaurant: Restaurant; onSaved?: (r: Restaurant) => void; submitLabel?: string }) {
  const t = useTranslations('dashboard.settings.restaurant');
  const toast = useToast();
  const { role } = useAuth();
  const [v, setV] = useState({
    name: restaurant.name ?? '',
    description: restaurant.description ?? '',
    address: restaurant.address ?? '',
    phone: restaurant.phone ?? '',
    email: restaurant.email ?? '',
    timeZone: restaurant.timeZone ?? 'America/Chicago',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useAdminMutation<Record<string, string>, Restaurant>((body) => ({ path: '/v1/admin/restaurant', method: 'PATCH', body }));
  const zones = useMemo(() => {
    let all: string[] = [];
    try {
      all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
    } catch {
      all = [];
    }
    return [...new Set([v.timeZone, ...COMMON_ZONES, ...all])];
  }, [v.timeZone]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!v.name.trim()) errs.name = t('errors.name');
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errs.email = t('errors.email');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setFormError(null);
    const body: Record<string, string> = {};
    for (const [k, val] of Object.entries(v)) if (val.trim() || k === 'description') body[k] = val.trim();
    try {
      const r = await save.mutateAsync(body);
      toast.show(t('saved'));
      onSaved?.(r);
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) {
        setErrors(err.fieldErrors());
        setFormError(t('errors.fix'));
      } else setFormError(err instanceof Error ? err.message : t('errors.generic'));
    }
  };

  const readOnly = !canManage(role);
  return (
    <form noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      {formError && (
        <Alert tone="danger" live className="sm:col-span-2">
          {formError}
        </Alert>
      )}
      <Input label={t('name')} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={errors.name} disabled={readOnly} wrapperClassName="sm:col-span-2" />
      <Textarea label={t('description')} hint={t('descriptionHint')} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={1000} disabled={readOnly} wrapperClassName="sm:col-span-2" />
      <Input label={t('address')} value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} disabled={readOnly} wrapperClassName="sm:col-span-2" autoComplete="street-address" />
      <Input label={t('phone')} type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} disabled={readOnly} hint={t('phoneHint')} error={errors.phone} />
      <Input label={t('email')} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} disabled={readOnly} error={errors.email} />
      <Select label={t('timeZone')} value={v.timeZone} onChange={(e) => setV({ ...v, timeZone: e.target.value })} disabled={readOnly} hint={t('timeZoneHint')} error={errors.timeZone}>
        {zones.map((z) => (
          <option key={z} value={z}>
            {z.replace(/_/g, ' ')}
          </option>
        ))}
      </Select>
      {!readOnly && (
        <div className="flex items-end sm:col-span-2">
          <Button type="submit" loading={save.isPending}>
            {submitLabel ?? t('save')}
          </Button>
        </div>
      )}
    </form>
  );
}
