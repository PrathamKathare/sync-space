# Operations & monitoring

## Health endpoints
| Endpoint | Meaning | Use for |
|---|---|---|
| `GET /health` | process is alive (no dependency checks) | liveness probe |
| `GET /ready` | Postgres reachable and Redis reachable (or disabled); returns `instanceId`, `docsLoaded` | readiness probe / load-balancer health |
| `GET /metrics` | Prometheus exposition (optionally bearer-protected by `METRICS_TOKEN`) | scraping |

## Key metrics
| Metric | Watch for |
|---|---|
| `syncspace_http_request_duration_seconds{route,status}` | p95 latency, 5xx rate |
| `syncspace_socket_connections` | connections per instance (balance across replicas) |
| `syncspace_yjs_docs_loaded` | documents held in memory per instance |
| `syncspace_yjs_updates_total{source}` | edit throughput |
| `syncspace_yjs_flush_duration_seconds` | Postgres write latency for the collaboration log |
| `syncspace_yjs_rejected_total` | writes rejected for missing permission (spikes = misbehaving or malicious clients) |
| default `syncspace_process_*`, `syncspace_nodejs_eventloop_lag_*` | CPU, memory, event-loop saturation |

Observed locally: 10,400 client updates were persisted with 217 flushes (≈48 updates per write)
thanks to the 400 ms batching.

## Logs
Structured JSON (pino) in production, pretty-printed in development. Every HTTP log line carries
`req.id` (also returned as `x-request-id`); authorization headers, cookies and password/token
fields are redacted. Security-relevant events are additionally stored in the `AuditLog` table:

```sql
SELECT action, "userId", ip, data, "createdAt" FROM "AuditLog" ORDER BY "createdAt" DESC LIMIT 50;
```

Actions include `auth.login`, `auth.login_failed`, `auth.refresh_reuse_detected`,
`auth.password_changed`, `auth.session_revoked`, `workspace.member_role_changed`,
`workspace.member_removed`, `workspace.deleted`, `document.shared`, `document.unshared`,
`document.visibility_changed`, `document.purged`, `document.version_restored`, `file.deleted`.

## Error tracking
Set `SENTRY_DSN`; unhandled errors and rejections are reported (no PII). Client-facing responses
never include stack traces (`{ error: { code: 'INTERNAL', message: 'Something went wrong' } }`).

## Runbook

**An API instance crashes.** Clients reconnect automatically (to any instance) and re-run the Yjs
sync handshake, which re-sends anything the server is missing. Updates received by the crashed
instance were also persisted by every other instance holding the document (ADR-012). Verified by
`apps/api/test/distributed.test.ts` (hard `SIGKILL`).

**Redis is down.** HTTP keeps working — rate limiting fails open (ADR-013) and Redis commands time out after 800 ms, so requests are slower but succeed (verified by stopping Redis under a running API) — but
cross-instance real-time delivery stops: users on different instances stop seeing each other's
edits until Redis returns; then the next sync handshake (on reconnect) converges everything.
`/ready` reports `redis: false` so the load balancer can drain. With a single replica, unset
`REDIS_URL` to run fully in-memory.

**Postgres is down.** `/ready` fails. Collaborative edits continue in memory and are retried by the
flush loop (buffer is kept on failure); REST requests fail with 500.

**Yjs log growing.** Compaction runs every `YJS_COMPACT_THRESHOLD` (100) flushed rows per document
and when the last client leaves. Inspect:
```sql
SELECT "documentId", count(*) FROM "YUpdate" GROUP BY 1 ORDER BY 2 DESC LIMIT 10;
```

**Suspected token theft.** Reuse of a rotated refresh token automatically revokes the session
family and logs `auth.refresh_reuse_detected`. To sign a user out everywhere:
```sql
UPDATE "RefreshToken" SET "revokedAt" = now() WHERE "userId" = '<id>' AND "revokedAt" IS NULL;
```
Access tokens stay valid for at most `ACCESS_TOKEN_TTL_SECONDS` (15 min).

**Rotate the JWT secret.** Change `JWT_ACCESS_SECRET` and restart: all access tokens become
invalid; clients transparently refresh (refresh tokens are opaque DB records, not JWTs).

## Backups
Use the managed Postgres provider's point-in-time recovery. All durable state (including
collaborative document content and version history) is in Postgres; uploads are in object storage.
Redis holds nothing that needs backing up.
