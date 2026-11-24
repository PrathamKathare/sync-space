import path from 'node:path';
import type { NextConfig } from 'next';

/** Where the Next.js server forwards /api/* (server-side; never exposed to the browser). */
const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
/** Socket.IO connects directly to the API (WebSockets cannot go through Vercel rewrites). */
/** Empty means same origin (reverse-proxy deployments). */
const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? '';
const isDev = process.env.NODE_ENV !== 'production';

let socketSources = '';
if (SOCKET_URL) {
  const socketOrigin = new URL(SOCKET_URL);
  socketSources = ` ${socketOrigin.origin} ${socketOrigin.protocol === 'https:' ? 'wss' : 'ws'}://${socketOrigin.host}`;
}

const csp = [
  "default-src 'self'",
  // Next.js injects inline bootstrap scripts; eval is only needed by the dev server (HMR).
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${socketSources}${isDev ? ' ws://localhost:* http://localhost:*' : ''}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "object-src 'none'",
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Self-contained server bundle for Docker images (Vercel ignores this).
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  poweredByHeader: false,
  transpilePackages: ['@syncspace/shared', '@syncspace/collab-client'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_INTERNAL_URL}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          ...(isDev
            ? []
            : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
        ],
      },
    ];
  },
};

export default nextConfig;
