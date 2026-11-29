import { quoteFor, type Quote } from '@tanco/shared';
import type { PublicService } from '@/lib/types-public';

/** How a service's list price reads on its card. */
export type PriceLabel =
  | { kind: 'free' }
  | { kind: 'flat'; amount: number; currency: string }
  | { kind: 'perPerson'; amount: number; currency: string }
  | { kind: 'perHour'; amount: number; currency: string }
  | { kind: 'perMinutes'; amount: number; currency: string; minutes: number }
  | { kind: 'perDay'; amount: number; currency: string }
  | { kind: 'perNight'; amount: number; currency: string; from: true };

export function priceLabel(s: Pick<PublicService, 'price' | 'duration_minutes'>): PriceLabel {
  const { amount_minor: amount, currency, unit } = s.price;
  if (amount <= 0 && unit !== 'PER_NIGHT') return { kind: 'free' };
  switch (unit) {
    case 'PER_PERSON':
      return { kind: 'perPerson', amount, currency };
    case 'PER_UNIT_TIME':
      if (s.duration_minutes === 60) return { kind: 'perHour', amount, currency };
      if (s.duration_minutes === 1440) return { kind: 'perDay', amount, currency };
      return { kind: 'perMinutes', amount, currency, minutes: s.duration_minutes };
    case 'PER_NIGHT':
      // Nightly rates can be overridden per date, so the list price is a starting price.
      return { kind: 'perNight', amount, currency, from: true };
    default:
      return { kind: 'flat', amount, currency };
  }
}

/** Client-side preview with the same shared pricing rules the API uses (the server quote always wins). */
export function previewQuote(
  s: PublicService,
  args: { quantity: number; durationMinutes?: number; nightly?: { date: string; priceMinor: number }[] },
): Quote {
  return quoteFor(
    {
      priceMinor: s.price.amount_minor,
      currency: s.price.currency,
      priceUnit: s.price.unit,
      taxRateBps: s.tax_rate_bps ?? 0,
      paymentMode: s.payment_mode,
      depositMinor: s.deposit_minor,
      depositPercent: s.deposit_percent,
      durationMinutes: s.duration_minutes,
    },
    args,
  );
}

export type PaymentTerms =
  | { kind: 'free' }
  | { kind: 'payLater'; total: number }
  | { kind: 'deposit'; now: number; later: number }
  | { kind: 'full'; now: number };

/** "Pay $X now, $Y on arrival" logic from a quote. */
export function paymentTerms(q: Pick<Quote, 'total_minor' | 'due_now_minor' | 'balance_minor'>): PaymentTerms {
  if (q.total_minor <= 0) return { kind: 'free' };
  if (q.due_now_minor <= 0) return { kind: 'payLater', total: q.total_minor };
  const later = q.balance_minor ?? q.total_minor - q.due_now_minor;
  if (later <= 0) return { kind: 'full', now: q.due_now_minor };
  return { kind: 'deposit', now: q.due_now_minor, later };
}

/** Does booking this service take money online before it is confirmed? */
export function requiresPrepayment(s: Pick<PublicService, 'payment_mode' | 'deposit_minor' | 'deposit_percent' | 'price'>): boolean {
  if (s.price.amount_minor <= 0) return false;
  if (s.payment_mode === 'FULL_PREPAY') return true;
  return s.payment_mode === 'DEPOSIT' && ((s.deposit_minor ?? 0) > 0 || (s.deposit_percent ?? 0) > 0);
}
