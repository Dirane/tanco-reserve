'use client';
import type { RefObject } from 'react';
import type { IntakeField } from '@tanco/shared';
import { Checkbox, Input, Select, Textarea } from '@/components/ui';
import type { IntakeValues } from './lib/intake';
import { usePublicT } from './lib/i18n';

/** Renders a service's intake (custom) fields; labels sit above controls, required ones are marked. */
export function IntakeFields({
  fields,
  values,
  errors,
  onChange,
  refs,
}: {
  fields: IntakeField[];
  values: IntakeValues;
  errors: Record<string, string | undefined>;
  onChange: (key: string, value: string | boolean) => void;
  refs: RefObject<Record<string, HTMLElement | null>>;
}) {
  const t = usePublicT('svc.intake');
  if (!fields.length) return null;
  const setRef = (key: string) => (el: HTMLElement | null) => {
    if (refs.current) refs.current[key] = el;
  };
  return (
    <fieldset className="flex flex-col gap-5 rounded-2xl border border-line p-4">
      <legend className="px-1 text-base font-semibold">{t('heading')}</legend>
      {fields.map((f) => {
        const label = (
          <>
            {f.label}
            {f.required && (
              <>
                <span aria-hidden="true" className="ml-0.5 text-danger">
                  *
                </span>
                <span className="sr-only"> ({t('required')})</span>
              </>
            )}
          </>
        );
        const common = {
          name: `custom_${f.key}`,
          required: f.required,
          'aria-required': f.required || undefined,
          error: errors[f.key],
          hint: f.help,
          optional: f.required ? undefined : t('optional'),
        };
        const v = values[f.key];
        switch (f.type) {
          case 'textarea':
            return (
              <Textarea
                key={f.key}
                ref={setRef(f.key)}
                label={label}
                maxLength={1000}
                value={typeof v === 'string' ? v : ''}
                onChange={(e) => onChange(f.key, e.target.value)}
                {...common}
              />
            );
          case 'select':
            return (
              <Select key={f.key} ref={setRef(f.key)} label={label} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange(f.key, e.target.value)} {...common}>
                <option value="">{t('choose')}</option>
                {(f.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </Select>
            );
          case 'checkbox':
            return (
              <Checkbox
                key={f.key}
                ref={setRef(f.key)}
                label={label}
                name={common.name}
                required={f.required}
                aria-required={f.required || undefined}
                checked={v === true}
                onChange={(e) => onChange(f.key, e.target.checked)}
                error={errors[f.key]}
                hint={f.help}
              />
            );
          case 'number':
            return (
              <Input
                key={f.key}
                ref={setRef(f.key)}
                label={label}
                type="text"
                inputMode="decimal"
                value={typeof v === 'string' ? v : ''}
                onChange={(e) => onChange(f.key, e.target.value)}
                {...common}
              />
            );
          case 'date':
            return (
              <Input key={f.key} ref={setRef(f.key)} label={label} type="date" value={typeof v === 'string' ? v : ''} onChange={(e) => onChange(f.key, e.target.value)} {...common} />
            );
          default:
            return (
              <Input key={f.key} ref={setRef(f.key)} label={label} maxLength={200} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange(f.key, e.target.value)} {...common} />
            );
        }
      })}
    </fieldset>
  );
}
