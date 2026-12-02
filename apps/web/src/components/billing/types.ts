import type { PlanInfo } from './PlanCard';

export interface Plan extends PlanInfo {
  industry: string | null;
}
export interface BillingTermInfo {
  months: number;
  discountPercent: number;
  active: boolean;
}
export interface Subscription {
  id: string;
  status: 'TRIALING' | 'ACTIVE' | 'CANCELED';
  plan: Plan;
  priceMinor: number;
  currency: string;
  termMonths: number;
  termDiscountPercent: number;
  /** The whole next renewal (price × months minus discounts). */
  nextBillMinor: number;
  promotion: { code: string; kind: 'PERCENT' | 'AMOUNT'; value: number; discountMinor: number; billsLeft: number | null } | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  trialUsed: boolean;
}
export interface Invoice {
  id: string;
  planName: string;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  discountMinor: number;
  totalMinor: number;
  currency: string;
  promotionCode: string | null;
  status: string;
  paidAt: string | null;
}
export interface BillingOverview {
  industry: string | null;
  subscription: Subscription | null;
  plans: Plan[];
  terms: BillingTermInfo[];
  /** No plan ever: the plan's free days are added to the first paid period. */
  firstSubscription: boolean;
  invoices: Invoice[];
}
export interface Quote {
  planId: string;
  planName: string;
  months: number;
  termDiscountPercent: number;
  priceMinor: number;
  subtotalMinor: number;
  termDiscountMinor: number;
  promoDiscountMinor: number;
  promoMonths: number;
  totalMinor: number;
  perMonthMinor: number;
  bonusDays: number;
  currency: string;
  promotion: { code: string; kind: 'PERCENT' | 'AMOUNT'; value: number; durationMonths: number | null } | null;
  periodStart: string;
  periodEnd: string;
}
export interface Checkout {
  id: string;
  status: 'OPEN' | 'PAID' | 'EXPIRED' | 'FAILED';
  planName: string;
  months: number;
  totalMinor: number;
  currency: string;
  checkoutUrl: string | null;
  paidAt: string | null;
}
