import type { PaymentMode, PriceUnit } from '../constants';

/**
 * Price quotes (docs/universal-design.md §5). Integer minor units only; the quote is frozen on the
 * reservation so later price edits never change what the customer agreed to.
 */

export interface PricingRules {
  priceMinor: number;
  currency: string;
  priceUnit: PriceUnit;
  taxRateBps: number;
  paymentMode: PaymentMode;
  depositMinor?: number | null;
  depositPercent?: number | null;
  /** Length of one billable unit for PER_UNIT_TIME (the service duration). */
  durationMinutes: number;
  revision?: number;
}

export interface QuoteLine {
  label: string;
  quantity: number;
  unit_minor: number;
  amount_minor: number;
}

export interface Quote {
  currency: string;
  lines: QuoteLine[];
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  /** Charged at booking (deposit or full prepayment). 0 = nothing to pay online. */
  due_now_minor: number;
  /** Balance to pay on arrival / later. */
  balance_minor: number;
  payment_mode: PaymentMode;
  service_revision: number | null;
}

const round = (n: number) => Math.round(n);

export function quoteFor(
  rules: PricingRules,
  args: { quantity: number; durationMinutes?: number; nightly?: { date: string; priceMinor: number }[] },
): Quote {
  const q = Math.max(1, args.quantity);
  const lines: QuoteLine[] = [];
  switch (rules.priceUnit) {
    case 'FLAT':
      lines.push({ label: 'Booking', quantity: 1, unit_minor: rules.priceMinor, amount_minor: rules.priceMinor });
      break;
    case 'PER_PERSON':
      lines.push({ label: q === 1 ? 'Per person' : `${q} people`, quantity: q, unit_minor: rules.priceMinor, amount_minor: rules.priceMinor * q });
      break;
    case 'PER_UNIT_TIME': {
      const units = Math.max(1, Math.ceil((args.durationMinutes ?? rules.durationMinutes) / rules.durationMinutes));
      const n = units * q;
      lines.push({
        label: `${units} × ${rules.durationMinutes} min${q > 1 ? ` × ${q} units` : ''}`,
        quantity: n,
        unit_minor: rules.priceMinor,
        amount_minor: rules.priceMinor * n,
      });
      break;
    }
    case 'PER_NIGHT': {
      // Group consecutive-or-not nights by price: "2 nights × $120".
      const byPrice = new Map<number, number>();
      for (const n of args.nightly ?? []) byPrice.set(n.priceMinor, (byPrice.get(n.priceMinor) ?? 0) + 1);
      for (const [price, nights] of [...byPrice.entries()].sort((a, b) => a[0] - b[0])) {
        const n = nights * q;
        lines.push({
          label: `${nights} night${nights === 1 ? '' : 's'}${q > 1 ? ` × ${q} rooms` : ''}`,
          quantity: n,
          unit_minor: price,
          amount_minor: price * n,
        });
      }
      break;
    }
  }
  const subtotal = lines.reduce((s, l) => s + l.amount_minor, 0);
  const tax = round((subtotal * rules.taxRateBps) / 10_000);
  const total = subtotal + tax;
  let due = 0;
  if (rules.paymentMode === 'FULL_PREPAY') due = total;
  else if (rules.paymentMode === 'DEPOSIT') {
    if (rules.depositPercent) due = round((total * rules.depositPercent) / 100);
    else due = Math.min(total, rules.depositMinor ?? 0);
  }
  return {
    currency: rules.currency,
    lines,
    subtotal_minor: subtotal,
    tax_minor: tax,
    total_minor: total,
    due_now_minor: due,
    balance_minor: total - due,
    payment_mode: rules.paymentMode,
    service_revision: rules.revision ?? null,
  };
}
