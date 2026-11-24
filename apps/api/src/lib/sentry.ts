import * as Sentry from '@sentry/node';
import { env } from '../config/env.js';

const enabled = Boolean(env.SENTRY_DSN);

if (enabled) {
  Sentry.init({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV, tracesSampleRate: 0.1 });
}

/** No-op unless SENTRY_DSN is configured. */
export function captureException(err: unknown): void {
  if (enabled) Sentry.captureException(err);
}
