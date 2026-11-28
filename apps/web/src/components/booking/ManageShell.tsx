'use client';
import { BookingShell } from './BookingShell';
import { usePublicBooking } from './hooks';
import { ManageBooking } from './ManageBooking';

/** Resolves the restaurant slug from the booking so the page can use the restaurant's accent. */
export function ManageShell({ token, paid, embed, pk }: { token: string; paid: boolean; embed: boolean; pk: string | null }) {
  const q = usePublicBooking(token, { pollWhilePending: paid });
  return (
    <BookingShell embed={embed} pk={pk} slug={q.data?.restaurant.slug ?? null}>
      <ManageBooking token={token} paid={paid} />
    </BookingShell>
  );
}
