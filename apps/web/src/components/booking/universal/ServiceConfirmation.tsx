'use client';
import { CalendarPlus, CheckCircle2, CreditCard, Hourglass, Settings2 } from 'lucide-react';
import { buildUrl } from '@/lib/api';
import type { PublicServiceBooking, ServiceModel, UniversalCatalog } from '@/lib/types-public';
import { Alert, LinkButton } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import { useCatalog } from '../hooks';
import { ServiceBookingCard, StatusTimeline } from './ServiceBookingCard';
import { usePublicT } from './lib/i18n';

/** Confirmation for service bookings: CONFIRMED, PENDING_PAYMENT (polling) and PENDING_APPROVAL (request received). */
export function ServiceConfirmation({ token, booking }: { token: string; booking: PublicServiceBooking & { model: ServiceModel } }) {
  const t = usePublicT('svc.confirmed');
  const { href } = useEmbed();
  const catalog = useCatalog(booking.restaurant.slug);
  const service = (catalog.data as UniversalCatalog | undefined)?.services?.find((s) => s.id === booking.service?.id);
  const approval = !!service?.requires_approval || booking.status === 'PENDING_APPROVAL';
  const first = booking.guest_name?.split(' ')[0] ?? booking.guest_name;
  const state = booking.status === 'PENDING_APPROVAL' ? 'approval' : booking.status === 'PENDING_PAYMENT' ? 'payment' : booking.status === 'CONFIRMED' ? 'confirmed' : 'other';
  const Icon = state === 'approval' ? Hourglass : state === 'payment' ? CreditCard : CheckCircle2;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-soft text-accent">
          <Icon size={34} aria-hidden="true" />
        </span>
        <h1 className="font-display text-3xl font-semibold" tabIndex={-1}>
          {t(`title_${state}`)}
        </h1>
        <p className="max-w-md text-ink-muted">{t(`body_${state}`, { name: first ?? '' })}</p>
      </div>
      {state === 'payment' && (
        <Alert tone="warning" live>
          {t('pendingAlert')}
        </Alert>
      )}
      {state === 'approval' && (
        <Alert tone="info" title={t('approvalAlertTitle')}>
          {t('approvalAlert')}
        </Alert>
      )}
      <ServiceBookingCard booking={booking} />
      <StatusTimeline booking={booking} approval={approval} />
      <div className="grid gap-3 sm:grid-cols-2">
        <LinkButton href={buildUrl(`/v1/public/bookings/${encodeURIComponent(token)}/ics`)} variant="accent" size="lg" external download>
          <CalendarPlus size={18} aria-hidden="true" />
          {t('addToCalendar')}
        </LinkButton>
        <LinkButton href={href(`/manage/${encodeURIComponent(token)}`)} variant="secondary" size="lg">
          <Settings2 size={18} aria-hidden="true" />
          {t('manage')}
        </LinkButton>
      </div>
      <p className="text-center text-sm text-ink-muted">{t('emailNote')}</p>
    </div>
  );
}
