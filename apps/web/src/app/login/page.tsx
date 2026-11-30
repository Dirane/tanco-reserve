import type { Metadata } from 'next';
import { LoginForm } from '@/components/dashboard/LoginForm';

export const metadata: Metadata = { title: 'Staff sign in' };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const sp = await searchParams;
  const next = typeof sp.next === 'string' && (sp.next.startsWith('/dashboard') || sp.next === '/platform') ? sp.next : '/dashboard';
  return <LoginForm next={next} />;
}
