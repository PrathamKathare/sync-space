import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: 'syncspace_' });

export const httpDuration = new client.Histogram({
  name: 'syncspace_http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const socketConnections = new client.Gauge({
  name: 'syncspace_socket_connections',
  help: 'Open Socket.IO connections on this instance',
  registers: [registry],
});

export const docsLoaded = new client.Gauge({
  name: 'syncspace_yjs_docs_loaded',
  help: 'Yjs documents held in memory on this instance',
  registers: [registry],
});

export const yjsUpdates = new client.Counter({
  name: 'syncspace_yjs_updates_total',
  help: 'Yjs updates received from clients',
  labelNames: ['source'],
  registers: [registry],
});

export const yjsFlushDuration = new client.Histogram({
  name: 'syncspace_yjs_flush_duration_seconds',
  help: 'Time to persist buffered Yjs updates',
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 1],
  registers: [registry],
});

export const yjsRejected = new client.Counter({
  name: 'syncspace_yjs_rejected_total',
  help: 'Yjs write messages rejected for insufficient permission',
  registers: [registry],
});
