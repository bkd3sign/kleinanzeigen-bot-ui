import { NextRequest, NextResponse } from 'next/server';
import { allAdsOptionsSchema } from '@/validation/schemas';
import type { AuthUser } from '@/lib/auth/middleware';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { buildFlags } from '@/lib/bot/flags';
import { validateAdsParam } from '@/lib/security/validation';
import { unsupportedBotCommandMessage } from '@/lib/bot/compatibility';
import { dropQueuedOnlineAds } from '@/lib/publish-throttle/on-delete';

/** Bot commands acting on already-online ads: `--ads=all` or comma-separated IDs. */
export type OnlineAdsCommand = 'extend' | 'delete' | 'reserve' | 'activate' | 'sync-status';

const ALL_ONLY = new Set(['all']);

/**
 * Validate the body and queue an OnlineAdsCommand job. The route must authenticate
 * first (getCurrentUser) and handle thrown ApiErrors.
 */
export async function startOnlineAdsCommand(request: NextRequest, user: AuthUser, command: OnlineAdsCommand): Promise<NextResponse> {
  const body = await request.json().catch(() => ({}));
  const parsed = allAdsOptionsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
      { status: 400 },
    );
  }

  const unsupported = await unsupportedBotCommandMessage(command);
  if (unsupported) return NextResponse.json({ detail: unsupported }, { status: 409 });

  const { ads, verbose } = parsed.data;
  const adsParam = validateAdsParam(ads, ALL_ONLY);
  const flags = buildFlags({ ads: adsParam, verbose });
  const job = startJob(`${command} ${flags}`.trim(), user.workspace, user.id);
  if (command === 'delete') await dropQueuedOnlineAds(user.workspace, adsParam);
  return NextResponse.json(withUserLabel(job));
}
