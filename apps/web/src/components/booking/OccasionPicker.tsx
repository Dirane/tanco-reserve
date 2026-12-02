'use client';
import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { Briefcase, Cake, Heart, PartyPopper, Sparkles, Wine, type LucideIcon } from 'lucide-react';
import { OCCASIONS, type Occasion } from '@tanco/shared';
import { cn } from '@/components/ui/cn';

export const OCCASION_ICONS: Record<Occasion, LucideIcon> = {
  birthday: Cake,
  anniversary: Heart,
  date_night: Wine,
  business: Briefcase,
  celebration: PartyPopper,
  other: Sparkles,
};

/**
 * Optional "special occasion" choice: one tap, no typing. Tapping the chosen one again clears it.
 * Native radio inputs (keyboard and screen readers work as usual), styled as chips.
 */
export function OccasionPicker({ value, onChange }: { value: Occasion | null; onChange: (o: Occasion | null) => void }) {
  const t = useTranslations('occasion');
  const id = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-hint`}>
      <legend className="text-[15px] font-medium text-ink">{t('label')}</legend>
      <p id={`${id}-hint`} className="-mt-1 text-sm text-ink-muted">
        {t('hint')}
      </p>
      <div className="flex flex-wrap gap-2">
        {OCCASIONS.map((o) => {
          const Icon = OCCASION_ICONS[o];
          const on = value === o;
          return (
            <label
              key={o}
              className={cn(
                'relative inline-flex min-h-11 cursor-pointer select-none items-center gap-1.5 rounded-full border px-3.5 text-[15px] font-medium transition-colors',
                'has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
                on ? 'border-accent bg-accent text-accent-ink shadow-sm' : 'border-line-strong bg-surface text-ink hover:border-accent hover:bg-accent-soft',
              )}
            >
              <input
                type="radio"
                name={`${id}-occasion`}
                value={o}
                checked={on}
                onChange={() => onChange(o)}
                onClick={() => on && onChange(null)}
                className="sr-only"
              />
              <Icon size={16} aria-hidden="true" />
              {t(`options.${o}`)}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
