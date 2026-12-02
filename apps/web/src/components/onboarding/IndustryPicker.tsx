'use client';
import { INDUSTRIES, type Industry } from '@tanco/shared';
import { cn } from '@/components/ui/cn';
import { useDT } from '@/components/dashboard/universal/i18n';
import { INDUSTRY_ICONS } from '@/components/dashboard/universal/industries';

/** Business type tiles (native radios): used by Get started and the signup form. */
export function IndustryPicker({ value, onChange, legend, error, name = 'industry', wide }: { value: Industry | ''; onChange: (i: Industry) => void; legend: string; error?: string; name?: string; wide?: boolean }) {
  const ti = useDT('dashboard.industries');
  const errorId = `${name}-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined}>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {error && (
        <p id={errorId} role="alert" className="mb-2 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className={cn('grid grid-cols-1 gap-2 min-[400px]:grid-cols-2', wide && 'lg:grid-cols-3')}>
        {INDUSTRIES.map((ind) => {
          const Icon = INDUSTRY_ICONS[ind];
          const on = value === ind;
          return (
            <label
              key={ind}
              className={cn(
                'flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border bg-surface px-3 py-2.5 transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus',
                on ? 'border-brand bg-brand-soft ring-1 ring-brand' : error ? 'border-danger' : 'border-line-strong hover:border-ink-subtle',
              )}
            >
              <input type="radio" name={name} value={ind} checked={on} onChange={() => onChange(ind)} className="sr-only" />
              <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', on ? 'bg-brand text-white' : 'bg-surface-muted text-ink-muted')}>
                <Icon size={18} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold leading-tight">{ti(`${ind}.name`)}</span>
                <span className="mt-0.5 block text-sm leading-tight text-ink-muted">{ti(`${ind}.examples`)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
