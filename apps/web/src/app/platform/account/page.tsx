import { Suspense } from 'react';
import { AccountView } from '@/components/dashboard/universal/AccountView';

export const metadata = { title: 'Your account' };

export default function Page() {
  return (
    <Suspense>
      <AccountView home="/platform" />
    </Suspense>
  );
}
