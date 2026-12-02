/**
 * The plan picked in step 1 of Get started, remembered until the payment step (same browser tab only).
 * It is only a preselection: the payment step re-checks it and the server works out every amount.
 */
export interface OnboardingChoice {
  industry?: string;
  planId?: string;
}

const KEY = 'tanco.onboarding';

export function saveChoice(c: OnboardingChoice) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ industry: c.industry?.slice(0, 40), planId: c.planId?.slice(0, 64) }));
  } catch {
    // Private mode or storage disabled: the URL still carries the choice.
  }
}

export function loadChoice(): OnboardingChoice {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as OnboardingChoice;
    return { industry: typeof v.industry === 'string' ? v.industry : undefined, planId: typeof v.planId === 'string' ? v.planId : undefined };
  } catch {
    return {};
  }
}
