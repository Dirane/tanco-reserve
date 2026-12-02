import type { Metadata } from 'next';
import { GetStarted } from '@/components/onboarding/GetStarted';

export const metadata: Metadata = { title: 'Get started: choose your plan' };

export default function GetStartedPage() {
  return <GetStarted />;
}
