import { INTAKE_FIELD_TYPES, type IntakeField, type IntakeFieldType } from '@tanco/shared';

/**
 * Reducer for the intake-form builder (Services → Forms tab). Pure so it is unit-tested.
 * A field's `key` follows its label until the user edits the key by hand (`keyTouched`).
 */
export type DraftField = IntakeField & { uid: string; keyTouched?: boolean };

export type IntakeAction =
  | { type: 'add'; fieldType?: IntakeFieldType; label?: string }
  | { type: 'update'; uid: string; patch: Partial<Omit<DraftField, 'uid'>> }
  | { type: 'remove'; uid: string }
  | { type: 'move'; uid: string; delta: -1 | 1 }
  | { type: 'reset'; fields: IntakeField[] };

let seq = 0;
const uid = () => `f${Date.now().toString(36)}${(seq++).toString(36)}`;

export function slugKey(label: string): string {
  const base = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40);
  return base || 'field';
}

function uniqueKey(fields: readonly DraftField[], wanted: string, selfUid?: string): string {
  const taken = new Set(fields.filter((f) => f.uid !== selfUid).map((f) => f.key));
  if (!taken.has(wanted)) return wanted;
  for (let i = 2; ; i++) {
    const k = `${wanted.slice(0, 37)}_${i}`;
    if (!taken.has(k)) return k;
  }
}

export function toDrafts(fields: readonly IntakeField[]): DraftField[] {
  return fields.map((f) => ({ ...f, uid: uid(), keyTouched: true }));
}

export function fromDrafts(fields: readonly DraftField[]): IntakeField[] {
  return fields.map((f) => {
    const out: IntakeField = { key: f.key, label: f.label.trim(), type: f.type, required: !!f.required };
    if (f.type === 'select') out.options = (f.options ?? []).map((o) => o.trim()).filter(Boolean);
    if (f.help?.trim()) out.help = f.help.trim();
    return out;
  });
}

export function intakeReducer(state: DraftField[], action: IntakeAction): DraftField[] {
  switch (action.type) {
    case 'add': {
      if (state.length >= 20) return state;
      const label = action.label ?? 'New question';
      const type = action.fieldType && INTAKE_FIELD_TYPES.includes(action.fieldType) ? action.fieldType : 'text';
      const field: DraftField = { uid: uid(), key: uniqueKey(state, slugKey(label)), label, type, required: false, ...(type === 'select' ? { options: ['Option 1'] } : {}) };
      return [...state, field];
    }
    case 'update':
      return state.map((f) => {
        if (f.uid !== action.uid) return f;
        const next: DraftField = { ...f, ...action.patch };
        if (action.patch.key !== undefined) next.keyTouched = true;
        else if (action.patch.label !== undefined && !f.keyTouched) next.key = uniqueKey(state, slugKey(action.patch.label), f.uid);
        if (action.patch.type && action.patch.type !== 'select') delete next.options;
        if (action.patch.type === 'select' && !(next.options && next.options.length)) next.options = ['Option 1'];
        return next;
      });
    case 'remove':
      return state.filter((f) => f.uid !== action.uid);
    case 'move': {
      const i = state.findIndex((f) => f.uid === action.uid);
      const j = i + action.delta;
      if (i < 0 || j < 0 || j >= state.length) return state;
      const next = [...state];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    }
    case 'reset':
      return toDrafts(action.fields);
  }
}
