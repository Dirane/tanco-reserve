import { Suspense } from 'react';
import { BookingsView } from '@/components/dashboard/universal/BookingsView';

export const metadata = { title: 'Bookings' };

export default function BookingsPage() {
  return (
    <Suspense>
      <BookingsView />
    </Suspense>
  );
}
