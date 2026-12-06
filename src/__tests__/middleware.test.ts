// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import nextConfig from '../../next.config';

const cacheControl = (path: string) => middleware(new NextRequest(`http://localhost:3000${path}`)).headers.get('Cache-Control');

describe('middleware cache headers', () => {
  it('/sw.js and /sw.js?build=x get no-cache, other .js keep max-age=86400', () => {
    expect(cacheControl('/sw.js')).toBe('no-cache, no-store');
    expect(cacheControl('/sw.js?build=x')).toBe('no-cache, no-store');
    expect(cacheControl('/pwa/sw-main.js')).toBe('public, max-age=86400');
    expect(cacheControl('/other.js')).toBe('public, max-age=86400');
  });

  it('html and the root stay no-cache, api paths get none', () => {
    expect(cacheControl('/offline.html')).toBe('no-cache');
    expect(cacheControl('/')).toBe('no-cache');
    expect(cacheControl('/api/system/ping')).toBeNull();
  });
});

describe('Permissions-Policy', () => {
  it('allows the camera for the app itself, microphone and geolocation stay off', () => {
    const header = middleware(new NextRequest('http://localhost:3000/ads/new')).headers.get('Permissions-Policy');
    expect(header).toBe('camera=(self), microphone=(), geolocation=()');
  });

  it('next.config headers() sends the same value as the middleware (the two must not drift)', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const fromConfig = rules.flatMap((r) => r.headers).find((h) => h.key === 'Permissions-Policy')?.value;
    const fromMiddleware = middleware(new NextRequest('http://localhost:3000/')).headers.get('Permissions-Policy');
    expect(fromConfig).toBe(fromMiddleware);
  });
});
