import { Module } from '@nestjs/common';
import { IdempotencyService } from '../common/idempotency';
import { PaymentsModule } from '../payments/payments.module';
import { AvailabilityCache } from './availability-cache';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';

/** Diner-facing API: catalog, availability, holds, bookings, manage links, .ics. */
@Module({
  imports: [PaymentsModule],
  controllers: [PublicController],
  providers: [PublicService, AvailabilityCache, IdempotencyService],
  exports: [PublicService, AvailabilityCache, IdempotencyService],
})
export class PublicModule {}
