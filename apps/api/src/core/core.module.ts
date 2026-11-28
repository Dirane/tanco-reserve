import { Global, Module } from '@nestjs/common';
import { AllocationService } from './allocation.service';
import { AuditService } from './audit.service';
import { BookingContextService } from './booking-context.service';
import { OutboxService } from './outbox.service';
import { ReservationStateService } from './reservation-state.service';

@Global()
@Module({
  providers: [AllocationService, AuditService, OutboxService, ReservationStateService, BookingContextService],
  exports: [AllocationService, AuditService, OutboxService, ReservationStateService, BookingContextService],
})
export class CoreModule {}
