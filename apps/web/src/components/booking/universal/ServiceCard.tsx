'use client';
import { ArrowRight, BadgeCheck, CalendarClock, Clock, CreditCard, MonitorSmartphone, Moon, Users } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import type { PublicService } from '@/lib/types-public';
import { Badge, LinkButton } from '@/components/ui';
import { usePublicT } from './lib/i18n';
import { useServiceLabels } from './lib/useLabels';

export function ServiceBadges({ service }: { service: PublicService }) {
  const t = usePublicT('svc.badges');
  const s = service;
  const badges: { key: string; tone: 'warning' | 'info' | 'accent' | 'neutral'; icon: typeof CreditCard; text: string }[] = [];
  if (s.payment_mode === 'DEPOSIT' && (s.deposit_percent || s.deposit_minor)) {
    badges.push({
      key: 'deposit',
      tone: 'warning',
      icon: CreditCard,
      text: s.deposit_percent ? t('depositPercent', { percent: s.deposit_percent }) : t('depositAmount', { amount: formatMoney(s.deposit_minor ?? 0, s.price.currency) }),
    });
  }
  if (s.payment_mode === 'FULL_PREPAY' && s.price.amount_minor > 0) badges.push({ key: 'prepay', tone: 'warning', icon: CreditCard, text: t('prepay') });
  if (s.payment_mode === 'PAY_ON_ARRIVAL' && s.price.amount_minor > 0) badges.push({ key: 'arrival', tone: 'neutral', icon: CreditCard, text: t('payOnArrival') });
  if (s.requires_approval) badges.push({ key: 'approval', tone: 'info', icon: BadgeCheck, text: t('approval') });
  if (s.fulfillment === 'VIRTUAL') badges.push({ key: 'virtual', tone: 'accent', icon: MonitorSmartphone, text: t('virtual') });
  if (!badges.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t('label')}>
      {badges.map((b) => (
        <li key={b.key}>
          <Badge tone={b.tone}>
            <b.icon size={12} aria-hidden="true" />
            {b.text}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

const MODEL_ICON = { TIME_SLOT: Clock, CAPACITY_SESSION: Users, RESOURCE_WINDOW: CalendarClock, NIGHTLY_STAY: Moon } as const;

export function ServiceCard({ service, href, headingLevel = 3 }: { service: PublicService; href: string; headingLevel?: 2 | 3 }) {
  const t = usePublicT('svc.catalog');
  const labels = useServiceLabels();
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const Icon = MODEL_ICON[service.model] ?? Clock;
  const headingId = `svc-${service.id}`;
  const meta =
    service.model === 'NIGHTLY_STAY'
      ? t('checkInOut', { checkIn: service.check_in_time, checkOut: service.check_out_time })
      : service.model === 'RESOURCE_WINDOW'
        ? t('minimum', { duration: labels.duration(service.duration_minutes) })
        : service.model === 'CAPACITY_SESSION'
          ? t('classLength', { duration: labels.duration(service.duration_minutes) })
          : labels.duration(service.duration_minutes);
  return (
    <article aria-labelledby={headingId} className="flex h-full flex-col gap-3 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Icon size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <H id={headingId} className="text-[17px] font-semibold leading-snug text-ink">
            {service.name}
          </H>
          <p className="tabular mt-0.5 text-[15px] font-medium text-ink">{labels.priceLine(service)}</p>
          <p className="text-[13px] text-ink-muted">{meta}</p>
        </div>
      </div>
      {service.description && <p className="line-clamp-3 text-sm leading-relaxed text-ink-muted">{service.description}</p>}
      <ServiceBadges service={service} />
      <div className="mt-auto pt-1">
        <LinkButton href={href} variant="accent" block aria-label={t('bookService', { name: service.name })}>
          {service.requires_approval ? t('request') : t('book')}
          <ArrowRight size={17} aria-hidden="true" />
        </LinkButton>
      </div>
    </article>
  );
}
