'use client';
import { formatMoney } from '@/lib/format';
import type { PublicService, ServiceModel } from '@/lib/types-public';
import { splitDuration } from './duration';
import { usePublicT } from './i18n';
import { priceLabel } from './price';

/** Localised labels shared by every service screen (durations, prices, quantities). */
export function useServiceLabels() {
  const t = usePublicT('svc.labels');

  const duration = (minutes: number): string => {
    const { days, hours, minutes: m } = splitDuration(minutes);
    if (days) return t('days', { count: days });
    if (hours && m) return t('hoursMinutes', { hours, minutes: m });
    if (hours) return t('hours', { count: hours });
    return t('minutes', { count: m });
  };

  const price = (s: Pick<PublicService, 'price' | 'duration_minutes'>): string => {
    const p = priceLabel(s);
    switch (p.kind) {
      case 'free':
        return t('free');
      case 'flat':
        return formatMoney(p.amount, p.currency);
      case 'perPerson':
        return t('perPerson', { price: formatMoney(p.amount, p.currency) });
      case 'perHour':
        return t('perHour', { price: formatMoney(p.amount, p.currency) });
      case 'perDay':
        return t('perDay', { price: formatMoney(p.amount, p.currency) });
      case 'perMinutes':
        return t('perMinutes', { price: formatMoney(p.amount, p.currency), duration: duration(p.minutes) });
      case 'perNight':
        return t('perNight', { price: formatMoney(p.amount, p.currency) });
    }
  };

  /** "$45 · 60 min", "from $120 / night", "$15 / hour". */
  const priceLine = (s: PublicService): string => {
    if (s.model === 'NIGHTLY_STAY' || s.price.unit === 'PER_UNIT_TIME') return price(s);
    return `${price(s)} · ${duration(s.duration_minutes)}`;
  };

  const quantity = (model: ServiceModel, n: number): string => {
    switch (model) {
      case 'CAPACITY_SESSION':
        return t('seats', { count: n });
      case 'NIGHTLY_STAY':
        return t('rooms', { count: n });
      case 'RESOURCE_WINDOW':
        return t('units', { count: n });
      default:
        return t('people', { count: n });
    }
  };

  return { duration, price, priceLine, quantity };
}
