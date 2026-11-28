import { Suspense } from 'react';
import { TimelineView } from '@/components/dashboard/TimelineView';

export const metadata = { title: 'Timeline' };

export default function TimelinePage() {
  return (
    <Suspense>
      <TimelineView />
    </Suspense>
  );
}
