'use client';
import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { isApiError, newIdempotencyKey, type ApiError } from '@/lib/api';
import type { ServiceConfirmResponse, UniversalCatalog } from '@/lib/types-public';
import { useEmbed } from '../BookingShell';
import { confirmServiceBooking } from './lib/confirm';
import { usePublicT } from './lib/i18n';
import type { ServiceGuestDetails } from './ServiceDetailsForm';

/**
 * Submits the details for a hold and routes by result:
 * CONFIRMED / PENDING_APPROVAL → confirmation page; PENDING_PAYMENT → checkout (new tab while embedded).
 */
export function useConfirm({
  catalog,
  slug,
  onExpired,
  onTaken,
}: {
  catalog: UniversalCatalog | null;
  slug: string;
  onExpired: () => void;
  onTaken: (e: ApiError) => void;
}) {
  const t = usePublicT('svc.details');
  const router = useRouter();
  const { embed, href } = useEmbed();
  const key = useRef<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [pendingCheckout, setPendingCheckout] = useState<ServiceConfirmResponse | null>(null);

  const reset = useCallback(() => {
    key.current = null;
    setFormError(null);
    setServerErrors({});
  }, []);

  const submit = async (holdToken: string, d: ServiceGuestDetails) => {
    key.current ??= newIdempotencyKey();
    setSubmitting(true);
    setFormError(null);
    setServerErrors({});
    try {
      const res = await confirmServiceBooking(catalog, holdToken, d, key.current);
      if (res.checkout_url) {
        if (embed) {
          setPendingCheckout(res);
          setSubmitting(false);
          return;
        }
        window.location.assign(res.checkout_url);
        return;
      }
      router.push(href(`/${slug}/confirmed?token=${encodeURIComponent(res.manage_token)}`));
    } catch (e) {
      setSubmitting(false);
      if (isApiError(e, 'HOLD_EXPIRED')) return onExpired();
      if (isApiError(e, 'SLOT_UNAVAILABLE')) return onTaken(e);
      if (isApiError(e, 'VALIDATION_ERROR')) {
        setServerErrors(e.fieldErrors());
        setFormError(t('errors.fix'));
        return;
      }
      if (isApiError(e, 'IDEMPOTENCY_CONFLICT')) key.current = null;
      setFormError(e instanceof Error ? e.message : t('errors.generic'));
    }
  };

  return { submit, submitting, formError, serverErrors, pendingCheckout, reset };
}
