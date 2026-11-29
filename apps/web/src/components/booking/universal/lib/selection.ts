import type { Quote, ServiceModel } from '@tanco/shared';

/**
 * What a picker has chosen. The flow turns it into a hold (`holdBody`) or, on the manage page,
 * a reschedule (`rescheduleBody`). `quote` is the server quote when the API returned one,
 * otherwise a client preview from the shared pricing rules.
 */
export interface Selection {
  model: ServiceModel;
  key: string;
  holdBody: Record<string, string | number>;
  rescheduleBody: Record<string, string | number>;
  quote: Quote | null;
  quantity: number;
  /** Human summary rows for the sticky summary. */
  when: string;
  detail?: string;
  staff?: string | null;
  /** One sentence for the aria-live announcement. */
  announce: string;
}
