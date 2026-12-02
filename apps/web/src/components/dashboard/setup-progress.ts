/**
 * Setup progress, derived from what the business has actually saved (not from which wizard page is open),
 * so "Finish setup" in the top bar, the wizard's progress bar and its starting step always agree.
 */
export const RESTAURANT_STEPS = ['details', 'size', 'review', 'rules', 'plan', 'live'] as const;
export const INDUSTRY_STEPS = ['template', 'details', 'review', 'plan', 'live'] as const;
export type RestaurantStep = (typeof RESTAURANT_STEPS)[number];
export type IndustryStep = (typeof INDUSTRY_STEPS)[number];

export interface SetupFacts {
  status: string;
  address?: string | null;
  phone?: string | null;
  setup?: Partial<Record<'hasTables' | 'hasPeriods' | 'hasRules' | 'hasServices' | 'hasResources' | 'hasBookableService' | 'hasPlan', boolean>> | null;
}

export interface SetupProgress<S extends string> {
  steps: readonly S[];
  done: Record<S, boolean>;
  doneCount: number;
  total: number;
  /** First step that still needs work; the last step once everything else is done. */
  next: S;
}

const hasDetails = (f: SetupFacts) => !!(f.address?.trim() && f.phone?.trim());

function build<S extends string>(steps: readonly S[], done: Record<S, boolean>): SetupProgress<S> {
  const doneCount = steps.filter((s) => done[s]).length;
  const next = steps.find((s) => !done[s]) ?? steps[steps.length - 1]!;
  return { steps, done, doneCount, total: steps.length, next };
}

/** `completed` adds steps finished in this visit (e.g. "Next" on a review page) to what the data shows. */
export function restaurantProgress(f: SetupFacts, completed: Iterable<string> = []): SetupProgress<RestaurantStep> {
  const c = new Set(completed);
  const s = f.setup ?? {};
  return build(RESTAURANT_STEPS, {
    details: hasDetails(f) || c.has('details'),
    size: !!s.hasTables || c.has('size'),
    review: (!!s.hasTables && !!s.hasPeriods) || c.has('review'),
    rules: !!s.hasRules || c.has('rules'),
    // Only a confirmed payment completes this step (never "Next").
    plan: !!s.hasPlan,
    live: f.status === 'LIVE',
  });
}

export function industryProgress(f: SetupFacts, completed: Iterable<string> = []): SetupProgress<IndustryStep> {
  const c = new Set(completed);
  const s = f.setup ?? {};
  return build(INDUSTRY_STEPS, {
    template: !!s.hasServices || c.has('template'),
    details: hasDetails(f) || c.has('details'),
    review: !!s.hasBookableService || c.has('review'),
    plan: !!s.hasPlan,
    live: f.status === 'LIVE',
  });
}
