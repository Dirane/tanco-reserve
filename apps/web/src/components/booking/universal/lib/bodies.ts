import type { PublicService, WaitlistEntryPublic } from '@/lib/types-public';
import type { ServiceGuestDetails } from '../ServiceDetailsForm';
import type { WaitlistContext } from '../ServiceSlotPicker';

/** Request bodies for the public API (pure; unit-tested). */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Request body for POST /v1/public/bookings (pure; unit-tested). */
export function bookingBody(holdToken: string, d: ServiceGuestDetails, consentVersion: string) {
  return {
    hold_token: holdToken,
    guest: {
      name: d.name.trim(),
      ...(d.email.trim() ? { email: d.email.trim() } : {}),
      ...(d.phone.trim() ? { phone: d.phone.trim() } : {}),
      marketing_consent: false,
      sms_consent: d.sms,
    },
    ...(d.note.trim() ? { note: d.note.trim() } : {}),
    ...(d.occasion ? { occasion: d.occasion } : {}),
    ...(Object.keys(d.customFields).length ? { custom_fields: d.customFields } : {}),
    policy_accepted: true,
    consent_version: consentVersion,
  };
}

/** Body for POST /v1/public/waitlist (pure; unit-tested). */
export function waitlistBody(
  tenant: string,
  service: Pick<PublicService, 'id'>,
  ctx: WaitlistContext,
  v: { name: string; email: string; phone: string; from: string; to: string; note: string },
) {
  return {
    tenant,
    ...(ctx.sessionId ? { session_id: ctx.sessionId } : { service_id: service.id }),
    date: ctx.date,
    party_size: ctx.quantity,
    ...(HHMM.test(v.from) ? { preferred_from: v.from } : {}),
    ...(HHMM.test(v.to) ? { preferred_to: v.to } : {}),
    guest: { name: v.name.trim(), ...(v.email.trim() ? { email: v.email.trim() } : {}), ...(v.phone.trim() ? { phone: v.phone.trim() } : {}) },
    ...(v.note.trim() ? { note: v.note.trim() } : {}),
  };
}

/** Claim token for an offered entry, from whichever field the API provides. */
export function claimToken(e: Pick<WaitlistEntryPublic, 'offer'>): string | null {
  const m = e.offer?.claim_url ? /\/claim\/([^/?#]+)/.exec(e.offer.claim_url) : null;
  return m ? decodeURIComponent(m[1]!) : null;
}
