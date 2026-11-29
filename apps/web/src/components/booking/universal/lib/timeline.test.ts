import { describe, expect, it } from 'vitest';
import { timelineSteps } from './timeline';

const keys = (s: ReturnType<typeof timelineSteps>) => s.map((x) => `${x.key}:${x.state}`);

describe('status timeline', () => {
  it('plain confirmation', () => {
    expect(keys(timelineSteps('CONFIRMED', { payment: false, approval: false }))).toEqual(['requested:done', 'confirmed:done']);
  });
  it('payment then approval in progress', () => {
    expect(keys(timelineSteps('PENDING_PAYMENT', { payment: true, approval: true }))).toEqual(['requested:done', 'payment:current', 'approval:todo', 'confirmed:todo']);
    expect(keys(timelineSteps('PENDING_APPROVAL', { payment: true, approval: true }))).toEqual(['requested:done', 'payment:done', 'approval:current', 'confirmed:todo']);
  });
  it('approval shows even when the service flag is unknown', () => {
    expect(keys(timelineSteps('PENDING_APPROVAL', { payment: false, approval: false }))).toEqual(['requested:done', 'approval:current', 'confirmed:todo']);
  });
  it('rejected and cancelled end with a failed step', () => {
    expect(keys(timelineSteps('REJECTED', { payment: false, approval: true }))).toEqual(['requested:done', 'rejected:failed']);
    expect(keys(timelineSteps('CANCELLED', { payment: true, approval: false }))).toEqual(['requested:done', 'cancelled:failed']);
    expect(keys(timelineSteps('NO_SHOW', { payment: false, approval: false }))).toEqual(['requested:done', 'confirmed:done', 'noShow:failed']);
  });
  it('checked in and completed', () => {
    expect(keys(timelineSteps('COMPLETED', { payment: false, approval: false }))).toEqual(['requested:done', 'confirmed:done', 'checkedIn:done', 'completed:done']);
  });
});
