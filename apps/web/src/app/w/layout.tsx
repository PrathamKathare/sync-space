'use client';
import { AuthGate } from '@/components/app/auth-gate';
import { useGlobalRealtime } from '@/lib/realtime';

function Realtime({ children }: { children: React.ReactNode }) {
  useGlobalRealtime();
  return <>{children}</>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate>
      <Realtime>{children}</Realtime>
    </AuthGate>
  );
}
