'use client';
import { AuthGate } from '@/components/app/auth-gate';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <AuthGate>{children}</AuthGate>;
}
