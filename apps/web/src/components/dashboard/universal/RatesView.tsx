'use client';
import { useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { BedDouble, ChevronLeft, ChevronRight } from 'lucide-react';
import { ratesSchema } from '@tanco/shared';
import { canManage, useAuth } from '@/lib/auth';
import { formatMoney, todayIn } from '@/lib/format';
import type { RatesResponse, Service } from '@/lib/types-admin';
import { Alert, Button, Card, CardBody, EmptyState, ErrorState, Input, Select, Skeleton, cn, useToast } from '@/components/ui';
import { useAdminMutation, useAdminQuery } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useServices, useTenant } from './hooks';
import { useDT } from './i18n';
import { applyClick, dateRange, effectivePrices, monthBounds, monthGrid, ratesPayload, shiftMonth, weekendsInMonth } from './rates';
import { majorToMinor } from './service-form';

/** Overrides map from whichever list the API returned. */
export function overridesFrom(res: RatesResponse | undefined): Map<string, number> {
  const rows = res?.rates ?? res?.items ?? res?.days?.filter((d) => d.overridden !== false) ?? [];
  return new Map(rows.filter((r) => r.priceMinor != null).map((r) => [r.date, r.priceMinor as number]));
}

export function RatesView() {
  const t = useDT('dashboard.rates');
  const tenant = useTenant();
  const services = useServices();
  const stays = services.items.filter((s) => s.model === 'NIGHTLY_STAY');
  const [serviceId, setServiceId] = useState('');
  const service = stays.find((s) => s.id === serviceId) ?? stays[0] ?? null;

  if (tenant.isPending || services.isPending) return <Skeleton className="h-96" />;
  if (services.isError) return <ErrorState error={services.error} onRetry={() => services.refetch()} />;
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      {!service ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={BedDouble} title={t('noStaysTitle')} description={t('noStaysBody')} />
        </div>
      ) : (
        <>
          {stays.length > 1 && (
            <Select label={t('roomType')} value={service.id} onChange={(e) => setServiceId(e.target.value)} wrapperClassName="mb-4 max-w-sm">
              {stays.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
          <RateCalendar key={service.id} service={service} zone={tenant.data?.timeZone ?? 'UTC'} />
        </>
      )}
    </>
  );
}

function RateCalendar({ service: s, zone }: { service: Service; zone: string }) {
  const t = useDT('dashboard.rates');
  const tw = useDT('dashboard.weekdaysShort');
  const toast = useToast();
  const { role } = useAuth();
  const editable = canManage(role);
  const today = todayIn(zone);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [price, setPrice] = useState((s.priceMinor / 100).toFixed(2));
  const [error, setError] = useState<string | null>(null);
  const { from, to } = monthBounds(month);
  const q = useAdminQuery<RatesResponse>(['rates', s.id, month], `/v1/admin/services/${s.id}/rates`, { from, to });
  const save = useAdminMutation<ReturnType<typeof ratesPayload>>((body) => ({ path: `/v1/admin/services/${s.id}/rates`, method: 'PUT', body }), { invalidate: [['rates', s.id]] });
  const base = q.data?.basePriceMinor ?? s.priceMinor;
  const currency = q.data?.currency ?? s.currency;
  const overrides = useMemo(() => overridesFrom(q.data), [q.data]);
  const grid = monthGrid(month);
  const prices = effectivePrices(dateRange(from, to), base, overrides);

  const apply = async (priceMinor: number | null) => {
    if (selected.length === 0) return setError(t('selectFirst'));
    if (priceMinor !== null && !Number.isFinite(priceMinor)) return setError(t('priceInvalid'));
    const body = ratesPayload(selected, priceMinor);
    if (!ratesSchema.safeParse(body).success) return setError(t('priceInvalid'));
    setError(null);
    try {
      await save.mutateAsync(body);
      toast.show(priceMinor === null ? t('cleared', { count: selected.length }) : t('set', { count: selected.length, price: formatMoney(priceMinor, currency) }));
      setSelected([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('failed'));
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Card>
        <CardBody>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <Button variant="ghost" className="w-11 px-0" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t('prevMonth')}>
                <ChevronLeft size={18} aria-hidden="true" />
              </Button>
              <h2 className="min-w-40 text-center text-lg font-semibold" aria-live="polite">
                {DateTime.fromISO(`${month}-01`).toFormat('LLLL yyyy')}
              </h2>
              <Button variant="ghost" className="w-11 px-0" onClick={() => setMonth(shiftMonth(month, 1))} aria-label={t('nextMonth')}>
                <ChevronRight size={18} aria-hidden="true" />
              </Button>
            </div>
            <p className="text-sm text-ink-muted">{t('base', { price: formatMoney(base, currency) })}</p>
          </div>
          {q.isPending ? (
            <Skeleton className="h-80" />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <div role="group" aria-label={t('calendarLabel')} className="grid grid-cols-7 gap-1">
              {[1, 2, 3, 4, 5, 6, 7].map((wd) => (
                <div key={wd} aria-hidden="true" className="pb-1 text-center text-xs font-semibold uppercase text-ink-subtle">
                  {tw(String(wd))}
                </div>
              ))}
              {grid.map((c) => {
                if (!c.inMonth) return <div key={c.date} aria-hidden="true" />;
                const p = prices.get(c.date)!;
                const on = selected.includes(c.date);
                const past = c.date < today;
                return (
                  <button
                    key={c.date}
                    type="button"
                    aria-pressed={on}
                    disabled={!editable}
                    onClick={(e) => {
                      const r = applyClick(selected, anchor, c.date, e.shiftKey);
                      setSelected(r.selected);
                      setAnchor(r.anchor);
                    }}
                    aria-label={`${DateTime.fromISO(c.date).toFormat('cccc d LLLL')}: ${formatMoney(p.price, currency)}${p.overridden ? `, ${t('custom')}` : ''}${on ? `, ${t('selected')}` : ''}`}
                    className={cn(
                      'flex min-h-16 flex-col items-start justify-between rounded-xl border p-1.5 text-left text-xs transition-colors sm:p-2',
                      on ? 'border-brand bg-brand text-brand-ink' : p.overridden ? 'border-accent/50 bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
                      past && !on && 'opacity-60',
                    )}
                  >
                    <span className="font-semibold">{DateTime.fromISO(c.date).day}</span>
                    <span className={cn('tabular text-[11px] sm:text-xs', p.overridden ? 'font-bold' : 'font-normal')}>
                      {formatMoney(p.price, currency).replace(/\.00$/, '')}
                    </span>
                    {p.overridden && <span className={cn('text-[10px] uppercase', on ? '' : 'text-accent')}>{t('customShort')}</span>}
                  </button>
                );
              })}
            </div>
          )}
          <p className="mt-3 text-xs text-ink-muted">{t('help')}</p>
        </CardBody>
      </Card>

      {editable && (
        <Card className="self-start">
          <CardBody className="flex flex-col gap-4">
            <p className="text-sm font-semibold" aria-live="polite">
              {t('selectedCount', { count: selected.length })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setSelected([...new Set([...selected, ...weekendsInMonth(month)])].sort())}>
                {t('selectWeekends')}
              </Button>
              <Button variant="secondary" size="sm" className="min-h-11" onClick={() => setSelected(dateRange(from, to))}>
                {t('selectMonth')}
              </Button>
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setSelected([])} disabled={selected.length === 0}>
                {t('clearSelection')}
              </Button>
            </div>
            {error && (
              <Alert tone="danger" live>
                {error}
              </Alert>
            )}
            <Input label={t('price', { currency })} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} hint={t('priceHint')} />
            <Button onClick={() => apply(majorToMinor(price))} loading={save.isPending && save.variables?.rates[0]?.priceMinor !== null} disabled={selected.length === 0}>
              {t('setPrice')}
            </Button>
            <Button variant="ghost" onClick={() => apply(null)} disabled={selected.length === 0} loading={save.isPending && save.variables?.rates[0]?.priceMinor === null}>
              {t('reset')}
            </Button>
            <ul className="flex flex-col gap-1 text-xs text-ink-muted">
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="h-3 w-3 rounded border border-line bg-surface" /> {t('legendBase')}
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="h-3 w-3 rounded border border-accent/50 bg-accent-soft" /> {t('legendCustom')}
              </li>
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="h-3 w-3 rounded bg-brand" /> {t('legendSelected')}
              </li>
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
