'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { setSessionExpiredHandler } from '@/lib/api';
import { useAuth } from '@/lib/auth-store';
import { Spinner } from '@/components/ui/misc';

/**
 * Client-side guard for app routes. The API enforces every permission; this only decides what to
 * render: restore the session from the refresh cookie, or send the user to /login.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status, bootstrap, clear } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      clear();
      router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    });
  }, [clear, router]);

  useEffect(() => {
    if (status === 'anonymous') {
      // Drop a stale session hint so the /login proxy redirect cannot loop back here.
      document.cookie = 'ss_session=; Max-Age=0; path=/';
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, router, pathname]);

  if (status !== 'authenticated') {
    return (
      <div className="flex h-dvh items-center justify-center text-muted-foreground">
        <Spinner className="size-6" />
      </div>
    );
  }
  return <>{children}</>;
}
