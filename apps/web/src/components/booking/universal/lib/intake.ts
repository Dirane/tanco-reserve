import { validateCustomFields, type IntakeField } from '@tanco/shared';

export type IntakeValue = string | boolean;
export type IntakeValues = Record<string, IntakeValue>;
export type IntakeIssue = 'required' | 'number' | 'option' | 'date' | 'invalid';

export function initialIntake(fields: IntakeField[]): IntakeValues {
  return Object.fromEntries(fields.map((f) => [f.key, f.type === 'checkbox' ? false : '']));
}

/** Form values -> API `custom_fields` (numbers parsed, blanks and unticked boxes dropped). */
export function toCustomFields(fields: IntakeField[], values: IntakeValues): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (v === undefined || v === '' || v === false) continue;
    if (f.type === 'number' && typeof v === 'string') {
      const n = Number(v.trim());
      out[f.key] = Number.isFinite(n) && v.trim() !== '' ? n : v;
    } else if (typeof v === 'string') out[f.key] = v.trim();
    else out[f.key] = v;
  }
  return out;
}

/** Client validation with the shared validator; returns an issue kind per field key. */
export function intakeIssues(fields: IntakeField[], values: IntakeValues): Record<string, IntakeIssue> {
  const submitted = toCustomFields(fields, values);
  // A required text field containing only spaces is trimmed to '' and so counts as empty.
  const { issues } = validateCustomFields(fields, submitted);
  const out: Record<string, IntakeIssue> = {};
  for (const issue of issues) {
    const key = issue.path.replace(/^custom_fields\./, '');
    const f = fields.find((x) => x.key === key);
    if (!f) continue;
    const raw = submitted[key];
    if (raw === undefined || raw === '') out[key] = 'required';
    else if (f.type === 'number') out[key] = 'number';
    else if (f.type === 'select') out[key] = 'option';
    else if (f.type === 'date') out[key] = 'date';
    else out[key] = 'invalid';
  }
  return out;
}

/** Server VALIDATION_ERROR field map -> { intakeKey: message } for custom_fields.* paths. */
export function serverIntakeErrors(fieldErrors: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, msg] of Object.entries(fieldErrors)) {
    const m = /^custom_fields\.([a-z][a-z0-9_]*)$/.exec(path);
    if (m) out[m[1]!] = msg;
  }
  return out;
}
