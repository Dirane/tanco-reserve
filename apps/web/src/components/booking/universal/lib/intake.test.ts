import { describe, expect, it } from 'vitest';
import type { IntakeField } from '@tanco/shared';
import { initialIntake, intakeIssues, serverIntakeErrors, toCustomFields } from './intake';

const fields: IntakeField[] = [
  { key: 'vehicle_plate', label: 'Licence plate', type: 'text', required: true },
  { key: 'helmets', label: 'Helmets', type: 'number', required: false },
  { key: 'new_patient', label: 'New patient?', type: 'select', options: ['No', 'Yes'], required: true },
  { key: 'patch_test', label: 'Patch test', type: 'checkbox', required: false },
  { key: 'dob', label: 'Date of birth', type: 'date', required: false },
];

describe('intake fields', () => {
  it('starts empty (checkboxes unticked)', () => {
    expect(initialIntake(fields)).toEqual({ vehicle_plate: '', helmets: '', new_patient: '', patch_test: false, dob: '' });
  });

  it('flags required fields, including whitespace-only text', () => {
    const v = { ...initialIntake(fields), vehicle_plate: '   ' };
    expect(intakeIssues(fields, v)).toEqual({ vehicle_plate: 'required', new_patient: 'required' });
  });

  it('flags type errors', () => {
    const v = { ...initialIntake(fields), vehicle_plate: 'AB12 CDE', new_patient: 'Maybe', helmets: 'two', dob: '12/03/1990' };
    expect(intakeIssues(fields, v)).toEqual({ new_patient: 'option', helmets: 'number', dob: 'date' });
  });

  it('builds custom_fields: trimmed text, parsed numbers, no blanks or unticked boxes', () => {
    const v = { ...initialIntake(fields), vehicle_plate: ' AB12 CDE ', new_patient: 'Yes', helmets: '2', patch_test: true };
    expect(toCustomFields(fields, v)).toEqual({ vehicle_plate: 'AB12 CDE', new_patient: 'Yes', helmets: 2, patch_test: true });
    expect(intakeIssues(fields, v)).toEqual({});
  });

  it('maps server validation paths to field keys', () => {
    expect(serverIntakeErrors({ 'custom_fields.vehicle_plate': 'Licence plate is required', 'guest.email': 'Invalid' })).toEqual({ vehicle_plate: 'Licence plate is required' });
  });
});
