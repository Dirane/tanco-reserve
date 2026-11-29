import { PaymentsService } from '../payments/payments.service';
import { InventoryService } from './inventory.service';
import { UniversalContextService } from './universal-context.service';
import { WaitlistOfferService } from './waitlist-offer.service';

/**
 * Booking-domain providers the background worker needs (waitlist offers, refunds on expiry).
 * Kept here so worker.module.ts only spreads one list. Core services come from CoreModule.
 */
export const UniversalWorkerProviders = [PaymentsService, UniversalContextService, InventoryService, WaitlistOfferService];
