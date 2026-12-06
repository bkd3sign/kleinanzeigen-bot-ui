import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { loadUsers } from '@/lib/yaml/users';
import { locationsLimiter, getClientIp } from '@/lib/auth/rate-limiter';

interface KleinanzeigeLocation {
  id: number;
  name: string;
  zipCode: string;
}

interface CacheEntry {
  locations: KleinanzeigeLocation[];
  expires: number;
}

const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
// Failed or empty lookups are kept briefly so a repeated PLZ does not hit Kleinanzeigen again.
const MISS_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;

// In-memory cache: PLZ → location list (populated at runtime)
const locationCache = new Map<string, CacheEntry>();

function remember(zipCode: string, locations: KleinanzeigeLocation[], ttl: number): void {
  if (locationCache.size >= MAX_CACHE_ENTRIES) locationCache.clear();
  locationCache.set(zipCode, { locations, expires: Date.now() + ttl });
}

/**
 * PLZ lookup via Kleinanzeigen. Signed-in users only once the app has users; the setup page
 * (no users yet) may call it anonymously. Every real lookup counts against a per-caller limit,
 * so nobody can make the server's IP query Kleinanzeigen in bulk.
 */
export async function GET(request: NextRequest) {
  try {
    const hasUsers = (loadUsers()?.users.length ?? 0) > 0;
    const caller = hasUsers ? `user:${(await getCurrentUser(request)).id}` : `ip:${getClientIp(request)}`;

    const { searchParams } = new URL(request.url);
    const zipCode = searchParams.get('zipCode')?.trim();
    if (!zipCode || !/^\d{5}$/.test(zipCode)) {
      return NextResponse.json({ detail: 'Gültige 5-stellige Postleitzahl erforderlich' }, { status: 400 });
    }

    const cached = locationCache.get(zipCode);
    if (cached && cached.expires > Date.now()) {
      return NextResponse.json({ locations: cached.locations });
    }

    locationsLimiter.check(caller);

    let locations: KleinanzeigeLocation[] = [];
    let ttl = MISS_TTL_MS;
    try {
      const res = await fetch(
        `https://www.kleinanzeigen.de/p-orte-der-plz.json?zipCode=${zipCode}`,
        {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; kleinanzeigen-bot-ui/1.0)' },
          signal: AbortSignal.timeout(6000),
        },
      );

      if (res.ok) {
        const raw = await res.json() as Array<{ id: number; name: string; lat: number; lng: number; zipCode: string }>;
        locations = raw.map(({ id, name, zipCode: zc }) => ({ id, name, zipCode: zc }));
        if (locations.length > 0) ttl = FOUND_TTL_MS;
      }
    } catch {
      // External API unreachable — fall back to free-text input in the UI
    }
    remember(zipCode, locations, ttl);

    return NextResponse.json({ locations });
  } catch (error) {
    return handleApiError(error);
  }
}
