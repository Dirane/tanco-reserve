import type { Metadata } from 'next';
import { PlatformConsole } from '@/components/platform/PlatformConsole';

export const metadata: Metadata = { title: 'Platform console · Tanco Reserve', robots: { index: false } };

export default function PlatformPage() {
  return <PlatformConsole />;
}
