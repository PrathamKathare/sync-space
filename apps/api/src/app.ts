import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { allowedOrigins, env } from './config/env.js';
import { logger } from './lib/logger.js';
import { httpDuration } from './lib/metrics.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { activityRouter } from './modules/activity/activity.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { boardRouter, documentBoardRouter } from './modules/boards/boards.routes.js';
import { commentsRouter, documentCommentsRouter } from './modules/comments/comments.routes.js';
import { documentsRouter, workspaceDocumentsRouter } from './modules/documents/documents.routes.js';
import { filesRouter, workspaceFilesRouter } from './modules/files/files.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { invitationsRouter, workspaceInvitationsRouter } from './modules/invitations/invitations.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { versionsRouter } from './modules/versions/versions.routes.js';
import { workspacesRouter } from './modules/workspaces/workspaces.routes.js';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  // Correct client IPs behind a proxy (rate limiting, audit logs): 'true', 'false', a hop count
  // (e.g. '1' behind one load balancer) or a list of trusted subnets such as 'loopback'.
  const tp = env.TRUST_PROXY;
  app.set('trust proxy', tp === 'true' ? true : tp === 'false' ? false : /^\d+$/.test(tp) ? Number(tp) : tp);

  app.use((req, res, next) => {
    const incoming = req.get('x-request-id');
    req.id = incoming && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', req.id);
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).id ?? randomUUID(),
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/metrics' },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
      },
    }),
  );
  app.use((req, res, next) => {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl}${String(req.route.path)}` : 'unmatched';
      end({ method: req.method, route, status: String(res.statusCode) });
    });
    next();
  });

  app.use(
    helmet({
      // The API serves JSON (and sandboxed file downloads), never HTML pages.
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
      strictTransportSecurity: env.COOKIE_SECURE ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin.replace(/\/$/, ''))),
      credentials: true,
      allowedHeaders: ['content-type', 'authorization', 'x-syncspace-csrf', 'x-request-id'],
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use(healthRouter);

  const api = express.Router();
  api.use(apiLimiter);
  api.use('/auth', authRouter);
  api.use('/workspaces', workspacesRouter);
  api.use('/workspaces/:wid/invitations', workspaceInvitationsRouter);
  api.use('/workspaces/:wid', workspaceDocumentsRouter);
  api.use('/workspaces/:wid/files', workspaceFilesRouter);
  api.use('/workspaces/:wid/activity', activityRouter);
  api.use('/invitations', invitationsRouter);
  api.use('/documents/:id/versions', versionsRouter);
  api.use('/documents/:id/comments', documentCommentsRouter);
  api.use('/documents/:id/board', documentBoardRouter);
  api.use('/documents', documentsRouter);
  api.use('/comments', commentsRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/board', boardRouter);
  api.use('/files', filesRouter);
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
