'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { canManage, useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import type { BookingRules } from '@/lib/types';
import { Alert, Button, Card, CardBody, CardHeader, Checkbox, ErrorState, Input, Select, Skeleton, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery } from '../hooks';

export function RulesForm({ onSaved, submitLabel }: { onSaved?: () => void; submitLabel?: string }) {
  const q = useAdminQuery<BookingRules>(['booking-rules'], '/v1/admin/booking-rules');
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <RulesEditor key={q.data.revision ?? 0} rules={q.data} onSaved={onSaved} submitLabel={submitLabel} />;
}

function RulesEditor({ rules, onSaved, submitLabel }: { rules: BookingRules; onSaved?: () => void; submitLabel?: string }) {
  const t = useTranslations('dashboard.settings.rules');
  const toast = useToast();
  const { role } = useAuth();
  const readOnly = !canManage(role);
  const [v, setV] = useState({
    ...rules,
    depositEnabled: rules.depositFromPartySize !== null,
    depositFrom: rules.depositFromPartySize ?? 6,
    depositMajor: (rules.depositPerGuestMinor / 100).toFixed(2),
    cutoffHours: rules.cancelCutoffMinutes / 60,
    noticeMinutes: rules.minNoticeMinutes,
  });
  const [turns, setTurns] = useState(() =>
    Object.entries(rules.turnTimes ?? {})
      .map(([range, minutes]) => {
        const [min, max] = range.split('-').map(Number);
        return { min: min!, max: max!, minutes };
      })
      .sort((a, b) => a.min - b.min),
  );
  const [error, setError] = useState<string | null>(null);
  const save = useAdminMutation<BookingRules>((body) => ({ path: '/v1/admin/booking-rules', method: 'PUT', body }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (v.minParty > v.maxParty) return setError(t('errors.party'));
    if (turns.some((x) => x.min > x.max || x.minutes < 15)) return setError(t('errors.turns'));
    const body: BookingRules = {
      slotMinutes: Number(v.slotMinutes),
      maxDaysAhead: Number(v.maxDaysAhead),
      minNoticeMinutes: Number(v.noticeMinutes),
      minParty: Number(v.minParty),
      maxParty: Number(v.maxParty),
      cancelCutoffMinutes: Math.round(Number(v.cutoffHours) * 60),
      depositFromPartySize: v.depositEnabled ? Number(v.depositFrom) : null,
      depositPerGuestMinor: Math.round(parseFloat(v.depositMajor || '0') * 100),
      currency: v.currency.toUpperCase(),
      turnTimes: Object.fromEntries(turns.map((x) => [`${x.min}-${x.max}`, Number(x.minutes)])),
    };
    try {
      await save.mutateAsync(body);
      toast.show(t('saved'));
      onSaved?.();
    } catch (err) {
      setError(isApiError(err, 'VALIDATION_ERROR') ? t('errors.validation', { details: Object.entries(err.fieldErrors()).map(([k, m]) => `${k}: ${m}`).join('; ') }) : err instanceof Error ? err.message : t('errors.generic'));
    }
  };

  const num = (k: 'maxDaysAhead' | 'minParty' | 'maxParty' | 'depositFrom' | 'cutoffHours' | 'noticeMinutes') => ({
    type: 'number' as const,
    inputMode: 'numeric' as const,
    value: v[k],
    disabled: readOnly,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: Number(e.target.value) }),
  });

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      {error && (
        <Alert tone="danger" live>
          {error}
        </Alert>
      )}
      <Card>
        <CardHeader title={t('bookingTitle')} description={t('bookingBody')} />
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select label={t('slotMinutes')} value={v.slotMinutes} disabled={readOnly} onChange={(e) => setV({ ...v, slotMinutes: Number(e.target.value) })} hint={t('slotMinutesHint')}>
            {[10, 15, 20, 30, 60].map((n) => (
              <option key={n} value={n}>
                {t('minutes', { count: n })}
              </option>
            ))}
          </Select>
          <Input label={t('maxDaysAhead')} min={1} max={365} {...num('maxDaysAhead')} hint={t('maxDaysAheadHint')} />
          <Input label={t('minNotice')} min={0} max={10080} step={15} {...num('noticeMinutes')} hint={t('minNoticeHint')} />
          <Input label={t('minParty')} min={1} max={50} {...num('minParty')} />
          <Input label={t('maxParty')} min={1} max={50} {...num('maxParty')} hint={t('maxPartyHint')} />
          <Input label={t('cutoffHours')} min={0} max={168} step={0.5} {...num('cutoffHours')} hint={t('cutoffHoursHint')} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('turnTitle')} description={t('turnBody')} />
        <CardBody className="flex flex-col gap-3">
          {turns.map((row, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_1fr_1fr_auto] items-end gap-3">
              <Input label={t('fromGuests')} type="number" min={1} max={50} value={row.min} disabled={readOnly} onChange={(e) => setTurns(turns.map((x, j) => (j === i ? { ...x, min: Number(e.target.value) } : x)))} />
              <Input label={t('toGuests')} type="number" min={1} max={50} value={row.max} disabled={readOnly} onChange={(e) => setTurns(turns.map((x, j) => (j === i ? { ...x, max: Number(e.target.value) } : x)))} />
              <Input label={t('turnMinutes')} type="number" min={15} max={480} step={15} value={row.minutes} disabled={readOnly} onChange={(e) => setTurns(turns.map((x, j) => (j === i ? { ...x, minutes: Number(e.target.value) } : x)))} />
              {!readOnly && (
                <Button variant="ghost" className="h-11 w-11 px-0 text-danger" aria-label={t('removeTurn')} onClick={() => setTurns(turns.filter((_, j) => j !== i))}>
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}
          {!readOnly && (
            <div>
              <Button variant="secondary" size="sm" className="min-h-10" onClick={() => setTurns([...turns, { min: (turns.at(-1)?.max ?? 0) + 1, max: (turns.at(-1)?.max ?? 0) + 2, minutes: 120 }])}>
                <Plus size={15} aria-hidden="true" />
                {t('addTurn')}
              </Button>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('depositTitle')} description={t('depositBody')} />
        <CardBody className="flex flex-col gap-4">
          <Checkbox label={t('depositEnabled')} checked={v.depositEnabled} disabled={readOnly} onChange={(e) => setV({ ...v, depositEnabled: e.target.checked })} />
          {v.depositEnabled && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label={t('depositFrom')} min={1} max={50} {...num('depositFrom')} />
              <Input label={t('depositPerGuest')} type="number" min={0} step={0.5} inputMode="decimal" value={v.depositMajor} disabled={readOnly} onChange={(e) => setV({ ...v, depositMajor: e.target.value })} />
              <Input label={t('currency')} value={v.currency} maxLength={3} disabled={readOnly} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} />
              <p className="text-sm text-ink-muted sm:col-span-3">
                {t('depositExample', { size: v.depositFrom, amount: formatMoney(Math.round(parseFloat(v.depositMajor || '0') * 100) * v.depositFrom, v.currency || 'USD') })}
              </p>
            </div>
          )}
        </CardBody>
      </Card>

      {!readOnly && (
        <div>
          <Button type="submit" size="lg" loading={save.isPending}>
            {submitLabel ?? t('save')}
          </Button>
        </div>
      )}
    </form>
  );
}
