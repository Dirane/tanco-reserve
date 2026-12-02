import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PlatformShell } from '@/components/platform/PlatformShell';

export const metadata: Metadata = { title: { default: 'Platform console · Tanco Reserve', template: '%s · Platform console' }, robots: { index: false } };

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}
