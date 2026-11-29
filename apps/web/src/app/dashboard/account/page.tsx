import { Suspense } from 'react';
import { AccountView } from '@/components/dashboard/universal/AccountView';

export const metadata = { title: 'Account' };

export default function AccountPage() {
  return (
    <Suspense>
      <AccountView />
    </Suspense>
  );
}
