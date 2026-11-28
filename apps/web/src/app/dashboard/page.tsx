import { Suspense } from 'react';
import { TodayView } from '@/components/dashboard/TodayView';

export const metadata = { title: 'Today' };

export default function TodayPage() {
  return (
    <Suspense>
      <TodayView />
    </Suspense>
  );
}
