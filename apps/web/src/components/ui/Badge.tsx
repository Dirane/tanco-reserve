'use client';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { FlaskConical } from 'lucide-react';
import type { ReservationStatus } from '@/lib/types';
import { cn } from './cn';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'brand';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-muted text-ink-muted border-line',
  success: 'bg-success-soft text-success border-success/20',
  warning: 'bg-warning-soft text-warning border-warning/20',
  danger: 'bg-danger-soft text-danger border-danger/20',
  info: 'bg-info-soft text-info border-info/20',
  accent: 'bg-accent-soft text-accent border-accent/20',
  brand: 'bg-brand-soft text-brand border-brand/20',
};

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold', tones[tone], className)}>
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export const STATUS_TONE: Record<ReservationStatus, Tone> = {
  HELD: 'neutral',
  PENDING_PAYMENT: 'warning',
  PENDING_APPROVAL: 'accent',
  CONFIRMED: 'info',
  SEATED: 'success',
  CHECKED_IN: 'success',
  REJECTED: 'danger',
  COMPLETED: 'neutral',
  CANCELLED: 'danger',
  NO_SHOW: 'danger',
  EXPIRED: 'neutral',
};

/** Bar colours for the timeline (solid fill + readable text). */
export const STATUS_BAR: Record<ReservationStatus, string> = {
  HELD: 'bg-surface-muted text-ink-muted border-line-strong border-dashed',
  PENDING_PAYMENT: 'bg-warning-soft text-warning border-warning/40',
  CONFIRMED: 'bg-info-soft text-info border-info/40',
  PENDING_APPROVAL: 'bg-accent-soft text-accent border-accent/40 border-dashed',
  SEATED: 'bg-success-soft text-success border-success/40',
  CHECKED_IN: 'bg-success-soft text-success border-success/40',
  REJECTED: 'bg-danger-soft text-danger border-danger/40 line-through',
  COMPLETED: 'bg-surface-muted text-ink-muted border-line-strong',
  CANCELLED: 'bg-danger-soft text-danger border-danger/40 line-through',
  NO_SHOW: 'bg-danger-soft text-danger border-danger/40',
  EXPIRED: 'bg-surface-muted text-ink-subtle border-line',
};

export function StatusChip({ status, className }: { status: ReservationStatus; className?: string }) {
  const t = useTranslations('status');
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'} dot className={className}>
      {t(status)}
    </Badge>
  );
}

export function SimulatedBadge({ large, className }: { large?: boolean; className?: string }) {
  const t = useTranslations('common');
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border-2 border-dashed border-warning bg-warning-soft font-bold uppercase tracking-wider text-warning',
        large ? 'px-3 py-1.5 text-sm' : 'px-2 py-0.5 text-[11px]',
        className,
      )}
      title={t('simulatedHint')}
    >
      <FlaskConical aria-hidden="true" size={large ? 16 : 12} />
      {t('simulated')}
    </span>
  );
}
