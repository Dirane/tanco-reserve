import { describe, expect, it } from 'vitest';
import { intakeFieldsSchema } from '@tanco/shared';
import { fromDrafts, intakeReducer, slugKey, toDrafts, type DraftField } from './intake';

const run = (state: DraftField[], ...actions: Parameters<typeof intakeReducer>[1][]) => actions.reduce(intakeReducer, state);

describe('intake builder reducer', () => {
  it('slugifies labels into valid keys', () => {
    expect(slugKey('Date of birth')).toBe('date_of_birth');
    expect(slugKey('  Allergies?  ')).toBe('allergies');
    expect(slugKey('2nd phone')).toBe('nd_phone');
    expect(slugKey('Café ñame')).toBe('cafe_name');
    expect(slugKey('!!!')).toBe('field');
  });

  it('adds fields with unique keys that follow the label until edited', () => {
    let s = run([], { type: 'add', label: 'Plate' }, { type: 'add', label: 'Plate' });
    expect(s.map((f) => f.key)).toEqual(['plate', 'plate_2']);
    s = run(s, { type: 'update', uid: s[0]!.uid, patch: { label: 'Licence plate' } });
    expect(s[0]!.key).toBe('licence_plate');
    s = run(s, { type: 'update', uid: s[0]!.uid, patch: { key: 'plate_no' } }, { type: 'update', uid: s[0]!.uid, patch: { label: 'Other' } });
    expect(s[0]!.key).toBe('plate_no');
  });

  it('select fields get options; switching type away drops them', () => {
    let s = run([], { type: 'add', label: 'Size', fieldType: 'select' });
    expect(s[0]!.options).toEqual(['Option 1']);
    s = run(s, { type: 'update', uid: s[0]!.uid, patch: { type: 'text' } });
    expect(s[0]!.options).toBeUndefined();
    s = run(s, { type: 'update', uid: s[0]!.uid, patch: { type: 'select' } });
    expect(s[0]!.options).toEqual(['Option 1']);
  });

  it('reorders and removes; moving past the edge is a no-op', () => {
    let s = run([], { type: 'add', label: 'A' }, { type: 'add', label: 'B' }, { type: 'add', label: 'C' });
    s = run(s, { type: 'move', uid: s[2]!.uid, delta: -1 });
    expect(s.map((f) => f.label)).toEqual(['A', 'C', 'B']);
    expect(run(s, { type: 'move', uid: s[0]!.uid, delta: -1 })).toBe(s);
    s = run(s, { type: 'remove', uid: s[1]!.uid });
    expect(s.map((f) => f.label)).toEqual(['A', 'B']);
  });

  it('caps at 20 questions and round-trips to the shared schema', () => {
    let s: DraftField[] = [];
    for (let i = 0; i < 25; i++) s = intakeReducer(s, { type: 'add', label: `Q ${i}` });
    expect(s).toHaveLength(20);
    const out = fromDrafts(run(toDrafts([{ key: 'size', label: ' Size ', type: 'select', required: true, options: ['S', ' ', 'M '] }])));
    expect(out).toEqual([{ key: 'size', label: 'Size', type: 'select', required: true, options: ['S', 'M'] }]);
    expect(intakeFieldsSchema.safeParse(fromDrafts(s)).success).toBe(true);
  });
});
