import { NextRequest, NextResponse } from 'next/server';
import { getUserFromToken } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/security/validation';
import { ACCESS_COOKIE } from '@/lib/auth/cookies';

// The only host ad images in conversations come from; the proxy contacts nothing else.
const ALLOWED_IMAGE_HOSTS: readonly string[] = ['img.kleinanzeigen.de'];

const RASTER_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']);

/** Transparent 1×1 PNG instead of an error, so expired or deleted ad images (common in old conversations) leave no console noise. */
function placeholderImage(): NextResponse {
  const placeholder = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
  return new NextResponse(placeholder, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' },
  });
}

/**
 * Proxy for Kleinanzeigen ad images.
 * Avoids CORS/mixed-content issues by serving images through our domain.
 * Auth via httpOnly kb_token cookie (sent automatically by browser) or Authorization header.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const imageUrl = searchParams.get('url');

    // Strict check: https, default port and a listed host. The fetch URL is rebuilt from the listed host plus
    // path and query, so a request cannot choose where the server connects.
    let target: string | null = null;
    try {
      const parsed = new URL(imageUrl!);
      const host = ALLOWED_IMAGE_HOSTS.find((h) => h === parsed.hostname);
      if (host && parsed.protocol === 'https:' && parsed.port === '') {
        target = `https://${host}${parsed.pathname}${parsed.search}`;
      }
    } catch { /* invalid URL */ }
    if (!target) {
      return new NextResponse(null, { status: 400 });
    }

    // Authenticate via httpOnly access cookie or Authorization header
    const jwtToken =
      request.cookies.get(ACCESS_COOKIE)?.value ??
      request.headers.get('authorization')?.slice(7) ??
      null;

    if (!jwtToken) {
      return new NextResponse(null, { status: 401 });
    }

    // Live-user validation (existence + token_version) instead of trusting JWT claims
    getUserFromToken(jwtToken);

    // Never follow redirects: a redirect could leave the allowed host (SSRF). A 3xx is not ok → placeholder.
    const response = await fetch(target, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) return placeholderImage();

    // Only raster images pass through: an SVG or HTML answer served from our origin could run script.
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || 'image/jpeg';
    if (!RASTER_TYPES.has(contentType)) return placeholderImage();
    const buffer = await response.arrayBuffer();

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (error) {
    // An expired or revoked session is a 401; anything else stays a bare 500 (the body is an image slot)
    if (error instanceof ApiError) return new NextResponse(null, { status: error.statusCode });
    console.error('[api] Message image proxy failed:', error);
    return new NextResponse(null, { status: 500 });
  }
}
