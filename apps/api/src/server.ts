import { createServer, type Server as HttpServer } from 'node:http';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { closeRedis } from './lib/redis.js';
import { createSocketServer, type AppServer } from './realtime/socket.js';
import { collab } from './realtime/yjs/manager.js';

export interface RunningServer {
  http: HttpServer;
  io: AppServer;
  port: number;
  /** Graceful stop: stop accepting, flush collaborative docs, close sockets. */
  close(opts?: { disconnectDb?: boolean }): Promise<void>;
}

export async function startServer(port: number): Promise<RunningServer> {
  const app = createApp();
  const http = createServer(app);
  const io = createSocketServer(http);
  await new Promise<void>((resolve) => http.listen(port, resolve));
  const address = http.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    http,
    io,
    port: actualPort,
    async close(opts = {}) {
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await collab.closeAll();
      if (http.listening) await new Promise<void>((resolve) => http.close(() => resolve()));
      if (opts.disconnectDb) {
        await closeRedis();
        await prisma.$disconnect();
      }
      logger.info('server closed');
    },
  };
}
