import { BookingLookupService } from './booking-lookup.service';
import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminCatalogService } from './admin-catalog.service';
import { AdminScheduleService } from './admin-schedule.service';
import { AdminUniversalController } from './admin-universal.controller';
import { ServiceAvailabilityCache } from './booking.util';
import { InventoryService } from './inventory.service';
import { PublicServicesController } from './public-services.controller';
import { ServiceAvailabilityService } from './service-availability.service';
import { ServiceBookingService } from './service-booking.service';
import { TenantResolver } from './tenant-resolver.service';
import { UniversalContextService } from './universal-context.service';
import { WaitlistOfferService } from './waitlist-offer.service';
import { WaitlistService } from './waitlist.service';

/**
 * Universal booking domain (docs/universal-design.md §2–§7): services, resources, sessions,
 * stays, rentals, approvals and the waitlist. Global so the restaurant public/admin modules can
 * dispatch service-shaped requests here without a circular import. Re-exports PaymentsModule so
 * admin status changes can refund.
 */
@Global()
@Module({
  imports: [AuthModule, PaymentsModule],
  controllers: [PublicServicesController, AdminUniversalController],
  providers: [
    TenantResolver,
    UniversalContextService,
    InventoryService,
    ServiceAvailabilityCache,
    ServiceAvailabilityService,
    ServiceBookingService,
    WaitlistOfferService,
    WaitlistService,
    AdminCatalogService,
    AdminScheduleService,
    BookingLookupService,
  ],
  exports: [
    TenantResolver,
    UniversalContextService,
    InventoryService,
    ServiceAvailabilityCache,
    ServiceBookingService,
    WaitlistOfferService,
    WaitlistService,
    PaymentsModule,
  ],
})
export class BookingModule {}
