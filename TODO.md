# TODO / limitations / technical debt

## Requires external accounts (prepared, not executed)
- [ ] Deploy: create Vercel + Railway (or VPS) projects, managed Postgres/Redis, set secrets (see `docs/DEPLOYMENT.md`).
- [ ] Google OAuth: create OAuth client, set `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI` (flow implemented; not exercised against Google).
- [ ] SMTP provider for invitation emails (`SMTP_URL`); until then links are logged and shown in the UI.
- [ ] S3/Supabase bucket for uploads in multi-host deployments (driver implemented; tested only with the local driver).
- [ ] Sentry DSN for error tracking.

## Known limitations
- Comments are anchored by quoted text, not CRDT relative positions: if the text is edited, "show in document" may not find it (ADR-011).
- No password-reset / email-verification flow (would need SMTP).
- Access tokens are stateless JWTs: a revoked session's access token remains valid for ≤ 15 min.
- Live role downgrades on an open socket are applied within ≤ 60 s (background re-check) unless triggered by a share change (immediate).
- Whiteboard renders SVG; very large boards (10k+ shapes) would need canvas rendering and viewport culling.
- Whiteboard has no multi-select / resize handles / image shapes.
- Kanban board ordering uses invalidate-and-refetch after remote changes (simple, slightly chattier than diffs).
- Offline cache (IndexedDB) is per browser profile; cleared on logout or when access is revoked.
- API Docker image is ~0.9 GB (Prisma CLI kept for migrations); could split a slim runtime + separate migrate image.
- Load test generator is single-process; beyond ~150 simulated clients it saturates before the server does.

## Future improvements
- CRDT-anchored inline comments (Yjs relative positions + decorations).
- Slash-command menu and bubble menu in the editor; @mentions inside documents.
- Public read-only share links; page templates; import/export (Markdown, PDF).
- Kanban: card comments, checklists, filters, WIP limits; calendar view.
- Per-document sharding of hot documents across instances; Redis Streams for fan-out back-pressure.
- OpenTelemetry tracing; Grafana dashboard JSON for the exported metrics.
- Distributed load generator (k6 / multiple worker processes).
