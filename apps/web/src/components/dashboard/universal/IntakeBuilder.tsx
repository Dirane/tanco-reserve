'use client';
import { useEffect, useReducer, useRef } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { INTAKE_FIELD_TYPES, type IntakeField, type IntakeFieldType } from '@tanco/shared';
import { Button, Checkbox, EmptyState, Input, Select, Textarea } from '@/components/ui';
import { useDT } from './i18n';
import { fromDrafts, intakeReducer, toDrafts } from './intake';

/** Form builder for a service's intake fields (spec §14 Forms tab). */
export function IntakeBuilder({ value, onChange, error, disabled }: { value: IntakeField[]; onChange: (v: IntakeField[]) => void; error?: string; disabled?: boolean }) {
  const t = useDT('dashboard.intake');
  const [fields, dispatch] = useReducer(intakeReducer, value, toDrafts);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onChange(fromDrafts(fields));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- propagate builder state upward only when it changes
  }, [fields]);

  // A newly added question gets focus with its placeholder label selected, so typing replaces it.
  const focusNew = useRef(false);
  useEffect(() => {
    if (!focusNew.current || !fields.length) return;
    focusNew.current = false;
    const el = document.getElementById(`intake-label-${fields[fields.length - 1]!.uid}`) as HTMLInputElement | null;
    el?.focus();
    el?.select();
  }, [fields]);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted">{t('intro')}</p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      {fields.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong">
          <EmptyState title={t('emptyTitle')} description={t('emptyBody')} />
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {fields.map((f, i) => (
            <li key={f.uid} className="rounded-2xl border border-line bg-canvas p-4">
              <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
                <legend className="sr-only">{t('fieldN', { n: i + 1, label: f.label })}</legend>
                <Input id={`intake-label-${f.uid}`} label={t('label')} value={f.label} maxLength={80} onChange={(e) => dispatch({ type: 'update', uid: f.uid, patch: { label: e.target.value } })} error={!f.label.trim() ? t('labelRequired') : undefined} />
                <Select label={t('type')} value={f.type} onChange={(e) => dispatch({ type: 'update', uid: f.uid, patch: { type: e.target.value as IntakeFieldType } })}>
                  {INTAKE_FIELD_TYPES.map((ty) => (
                    <option key={ty} value={ty}>
                      {t(`types.${ty}`)}
                    </option>
                  ))}
                </Select>
                <Input
                  label={t('key')}
                  hint={t('keyHint')}
                  value={f.key}
                  maxLength={40}
                  onChange={(e) => dispatch({ type: 'update', uid: f.uid, patch: { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') } })}
                  error={!/^[a-z][a-z0-9_]{0,39}$/.test(f.key) ? t('keyInvalid') : fields.some((o) => o.uid !== f.uid && o.key === f.key) ? t('keyDuplicate') : undefined}
                />
                <Input label={t('help')} optional={t('optional')} value={f.help ?? ''} maxLength={200} onChange={(e) => dispatch({ type: 'update', uid: f.uid, patch: { help: e.target.value } })} />
                {f.type === 'select' && (
                  <Textarea
                    wrapperClassName="sm:col-span-2"
                    label={t('options')}
                    hint={t('optionsHint')}
                    rows={3}
                    value={(f.options ?? []).join('\n')}
                    onChange={(e) => dispatch({ type: 'update', uid: f.uid, patch: { options: e.target.value.split('\n').slice(0, 30) } })}
                    error={(f.options ?? []).filter((o) => o.trim()).length === 0 ? t('optionsRequired') : undefined}
                  />
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
                  <Checkbox label={t('required')} checked={!!f.required} onChange={(e) => dispatch({ type: 'update', uid: f.uid, patch: { required: e.target.checked } })} />
                  <div className="flex gap-1">
                    <Button variant="ghost" className="w-11 px-0" disabled={i === 0} onClick={() => dispatch({ type: 'move', uid: f.uid, delta: -1 })} aria-label={t('moveUp', { label: f.label })}>
                      <ArrowUp size={16} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" className="w-11 px-0" disabled={i === fields.length - 1} onClick={() => dispatch({ type: 'move', uid: f.uid, delta: 1 })} aria-label={t('moveDown', { label: f.label })}>
                      <ArrowDown size={16} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" className="w-11 px-0 text-danger" onClick={() => dispatch({ type: 'remove', uid: f.uid })} aria-label={t('remove', { label: f.label })}>
                      <Trash2 size={16} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
      )}
      {!disabled && (
        <div>
          <Button variant="secondary" onClick={() => { dispatch({ type: 'add', label: t('newQuestion') }); focusNew.current = true; }} disabled={fields.length >= 20}>
            <Plus size={16} aria-hidden="true" />
            {t('add')}
          </Button>
          {fields.length >= 20 && <p className="mt-1 text-xs text-ink-muted">{t('max')}</p>}
        </div>
      )}
    </div>
  );
}
