import { Suspense } from 'react';
import { CalendarView } from '@/components/dashboard/universal/CalendarView';

export const metadata = { title: 'Calendar' };

export default function CalendarPage() {
  return (
    <Suspense>
      <CalendarView />
    </Suspense>
  );
}
