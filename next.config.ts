import type { NextConfig } from 'next';
import { version } from './package.json';

// Same value in every process that loads this config (build workers, `next start`): version plus the
// commit/build id the build passes in. Only the client bundle reads it (cache name of the worker).
const buildId = `${version}-${process.env.BUILD_ID ?? 'dev'}`;
const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
    NEXT_PUBLIC_BUILD_ID: buildId,
  },
  experimental: {
    // Middleware runs on /api/*; Next buffers at most 10 MB of a body for it and truncates the rest.
    // Must stay above MAX_UPLOAD_SIZE plus multipart overhead and equal to nginx's client_max_body_size.
    middlewareClientMaxBodySize: '25mb',
  },
  serverExternalPackages: ['ws'],
  sassOptions: {
    silenceDeprecations: ['legacy-js-api'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-XSS-Protection', value: '0' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
        ],
      },
      {
        source: '/data/category_attributes.json',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },
};

export default nextConfig;
