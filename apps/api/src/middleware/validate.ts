import type { Request } from 'express';
import type { z } from 'zod';
import { badRequest } from '../lib/errors.js';

function fail(error: z.ZodError): never {
  throw badRequest(
    error.issues[0]?.message ?? 'Invalid request',
    error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

export function body<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const r = schema.safeParse(req.body ?? {});
  if (!r.success) fail(r.error);
  return r.data;
}

export function query<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const r = schema.safeParse(req.query);
  if (!r.success) fail(r.error);
  return r.data;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Route params that must be UUIDs. Malformed IDs are treated as not found. */
export function param(req: Request, name: string): string {
  const v = req.params[name];
  if (typeof v !== 'string' || !UUID.test(v)) throw badRequest(`Invalid ${name}`);
  return v.toLowerCase();
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v);
}
