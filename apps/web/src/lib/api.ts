import type { ApiErrorBody, AuthResponse } from '@syncspace/shared';

/**
 * REST client. The access token lives only in memory (never localStorage) — XSS cannot read it from
 * storage, and the httpOnly refresh cookie restores it on reload via /api/auth/refresh.
 */
let accessToken: string | null = null;
const listeners = new Set<(token: string | null) => void>();

export function getAccessToken(): string | null {
  return accessToken;
}
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

/** Reads `exp` from the JWT payload (no verification needed client side: it only schedules a refresh). */
function tokenExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as {
      exp?: number;
    };
    return payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  listeners.forEach((l) => l(token));
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  const exp = token ? tokenExpiry(token) : null;
  if (exp && typeof window !== 'undefined') {
    // Refresh a minute early so sockets reconnect and the image cookie (ss_at) never lapses.
    const delay = Math.max(5_000, exp - Date.now() - 60_000);
    refreshTimer = setTimeout(() => void refreshSession(), delay);
  }
}
export function onAccessToken(l: (token: string | null) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

let refreshing: Promise<AuthResponse | null> | null = null;
let onSessionExpired: (() => void) | null = null;
export function setSessionExpiredHandler(fn: () => void): void {
  onSessionExpired = fn;
}

async function doRefresh(): Promise<AuthResponse | null> {
  const res = await fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
    headers: { 'x-syncspace-csrf': '1' },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as AuthResponse;
  setAccessToken(body.accessToken);
  return body;
}

/**
 * Single-flight refresh. Across tabs, a Web Lock serialises rotations so two tabs never present the
 * same refresh token at once (the server also tolerates a short grace window).
 */
export function refreshSession(): Promise<AuthResponse | null> {
  refreshing ??= (async () => {
    try {
      if (typeof navigator !== 'undefined' && 'locks' in navigator) {
        return await navigator.locks.request('syncspace-refresh', () => doRefresh());
      }
      return await doRefresh();
    } catch {
      return null;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}, retry = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (opts.formData) body = opts.formData;
  else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
    credentials: 'include',
    signal: opts.signal,
  });
  if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
    const refreshed = await refreshSession();
    if (refreshed) return api<T>(path, opts, false);
    onSessionExpired?.();
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const err = (data as ApiErrorBody | undefined)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `Request failed (${res.status})`,
      err?.details,
    );
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}
