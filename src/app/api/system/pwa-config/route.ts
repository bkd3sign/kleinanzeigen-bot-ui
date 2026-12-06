import { NextResponse } from 'next/server';
import { isEnvFlagOn } from '@/lib/push/env-flag';

export const dynamic = 'force-dynamic';

/** Public on purpose: the app asks before login whether the installed-app worker is switched off (PWA_DISABLED). */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { disabled: isEnvFlagOn('PWA_DISABLED') },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
