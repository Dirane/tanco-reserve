import { CONSENT_VERSION } from '@tanco/shared';
import { apiFetch, newIdempotencyKey } from '@/lib/api';
import type { ServiceConfirmResponse, ServiceHold, UniversalCatalog } from '@/lib/types-public';
import type { ServiceGuestDetails } from '../ServiceDetailsForm';
import { bookingBody } from './bodies';

/** POST /v1/public/booking-holds (service shape). A fresh Idempotency-Key per attempt. */
export function createServiceHold(tenant: string, serviceId: string, body: Record<string, string | number>) {
  return apiFetch<ServiceHold>('/v1/public/booking-holds', {
    method: 'POST',
    idempotencyKey: newIdempotencyKey(),
    body: { tenant, service_id: serviceId, ...body },
  });
}

export function confirmServiceBooking(catalog: UniversalCatalog | null, holdToken: string, d: ServiceGuestDetails, idempotencyKey: string) {
  return apiFetch<ServiceConfirmResponse>('/v1/public/bookings', {
    method: 'POST',
    idempotencyKey,
    body: bookingBody(holdToken, d, catalog?.policy?.consent_version ?? CONSENT_VERSION),
  });
}
