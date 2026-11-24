'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { loginSchema, registerSchema } from '@syncspace/shared';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Spinner } from '@/components/ui/misc';
import { errorMessage } from '@/lib/api';
import { login, register } from '@/lib/auth-store';

const OAUTH_ERRORS: Record<string, string> = {
  google_not_configured: 'Google sign-in is not configured on this server.',
  oauth_email_unverified: 'Your Google email address is not verified.',
};

function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/w';
}

function Form({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [google, setGoogle] = useState(false);
  const next = safeNext(params.get('next'));

  useEffect(() => {
    const e = params.get('error');
    if (e) setError(OAUTH_ERRORS[e] ?? 'Sign-in failed. Please try again.');
    fetch('/api/auth/providers')
      .then((r) => r.json())
      .then((p: { google: boolean }) => setGoogle(p.google))
      .catch(() => undefined);
  }, [params]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const parsed = (mode === 'login' ? loginSchema : registerSchema).safeParse(data);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid input');
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (mode === 'login') await login(data.email!, data.password!);
      else await register(data.name!, data.email!, data.password!);
      router.replace(next);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {mode === 'login'
            ? 'Sign in to continue to your workspaces.'
            : 'Start collaborating in under a minute.'}
        </p>
      </div>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {mode === 'register' && (
          <div className="space-y-1.5">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" autoComplete="name" required placeholder="Ada Lovelace" />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="you@company.com"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            placeholder={mode === 'register' ? 'At least 8 characters, incl. a number' : ''}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending && <Spinner />}
          {mode === 'login' ? 'Sign in' : 'Create account'}
        </Button>
      </form>
      {google && (
        <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <Button variant="outline" className="w-full" asChild>
            <a href="/api/auth/google">Continue with Google</a>
          </Button>
        </>
      )}
      <p className="text-center text-sm text-muted-foreground">
        {mode === 'login' ? (
          <>
            New here?{' '}
            <Link
              className="font-medium text-primary hover:underline"
              href={`/register?next=${encodeURIComponent(next)}`}
            >
              Create an account
            </Link>
          </>
        ) : (
          <>
            Already have an account?{' '}
            <Link
              className="font-medium text-primary hover:underline"
              href={`/login?next=${encodeURIComponent(next)}`}
            >
              Sign in
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  return (
    <Suspense>
      <Form mode={mode} />
    </Suspense>
  );
}
