import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { captureException } from './lib/sentry.js';
import { startServer } from './server.js';

const server = await startServer(env.PORT);
logger.info(
  { port: server.port, env: env.NODE_ENV, redis: Boolean(env.REDIS_URL) },
  'SyncSpace API listening',
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  const timer = setTimeout(() => {
    logger.error('forced shutdown after timeout');
    process.exit(1);
  }, 15_000);
  try {
    await server.close({ disconnectDb: true });
    clearTimeout(timer);
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'error during shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled rejection');
  captureException(reason);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception');
  captureException(err);
  void shutdown('uncaughtException');
});
