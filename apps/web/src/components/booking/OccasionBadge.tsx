'use client';
import { useTranslations } from 'next-intl';
import { OCCASIONS, type Occasion } from '@tanco/shared';
import { cn } from '@/components/ui/cn';
import { OCCASION_ICONS } from './OccasionPicker';

const isOccasion = (o: unknown): o is Occasion => typeof o === 'string' && (OCCASIONS as readonly string[]).includes(o);

/** "🎂 Birthday" pill for a booking's special occasion (renders nothing when there is none). */
export function OccasionBadge({ occasion, compact = false, className }: { occasion: string | null | undefined; compact?: boolean; className?: string }) {
  const t = useTranslations('occasion');
  if (!isOccasion(occasion)) return null;
  const Icon = OCCASION_ICONS[occasion];
  const label = t(`options.${occasion}`);
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent', className)}
      {...(compact ? { title: `${t('title')}: ${label}` } : {})}
    >
      <Icon size={13} aria-hidden="true" />
      <span className={compact ? 'sr-only md:not-sr-only' : undefined}>{compact ? label : `${label}`}</span>
      {compact && <span className="sr-only md:hidden">{` (${t('title')})`}</span>}
    </span>
  );
}
