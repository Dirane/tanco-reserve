import type { Metadata } from 'next';
import { SignupForm } from '@/components/dashboard/universal/SignupForm';

export const metadata: Metadata = { title: 'Create a business account', robots: { index: false } };

export default function SignupPage() {
  return <SignupForm />;
}
