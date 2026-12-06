import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { fetchRelease, findReleaseAsset, releaseBuildInfo, botAssetName } from '@/lib/bot/release-asset';
import {
  BOT_CHANNELS, channelUpdateState, defaultChannelChoice, inferInstalledChannel, readInstalledChannel, sha256File,
  type BotChannel, type ChannelUpdateState,
} from '@/lib/bot/bot-channel';
import { BOT_DIR, BOT_CMD } from '@/lib/bot/bot-update';

/**
 * GET /api/bot/channel-status — compares the installed binary's SHA256 with the release asset of both channels
 * (latest, preview); the About dialog shows the channel choice only when a build differs. Admin-only.
 * Failure: 502 `{ detail, reason: 'unreachable' | 'no-asset' }`.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user || user.role !== 'admin') {
      return NextResponse.json({ detail: 'Administratorrechte erforderlich' }, { status: 403 });
    }

    const assetName = botAssetName();
    let releases: unknown[];
    try {
      releases = await Promise.all(BOT_CHANNELS.map((c) => fetchRelease(c, 15_000)));
    } catch {
      return NextResponse.json({ detail: 'GitHub ist nicht erreichbar – die Release-Daten konnten nicht abgerufen werden.', reason: 'unreachable' }, { status: 502 });
    }
    const installedSha = await sha256File(BOT_CMD);
    let shas: Record<BotChannel, string>;
    try {
      shas = Object.fromEntries(BOT_CHANNELS.map((c, i) => [c, findReleaseAsset(releases[i], assetName).sha256])) as Record<BotChannel, string>;
    } catch {
      return NextResponse.json({ detail: `Für diese Plattform gibt es im Release keine geprüfte Datei (${assetName}).`, reason: 'no-asset' }, { status: 502 });
    }
    const installedChannel = inferInstalledChannel(readInstalledChannel(BOT_DIR), installedSha, shas);

    const channels = Object.fromEntries(BOT_CHANNELS.map((c, i) => [c, {
      state: channelUpdateState({ installedChannel, selected: c, installedSha, releaseSha: shas[c] }),
      ...releaseBuildInfo(releases[i]),
    }])) as Record<BotChannel, { state: ChannelUpdateState; commit: string | null; publishedAt: string | null }>;

    return NextResponse.json({
      installedChannel,
      defaultChoice: defaultChannelChoice(installedChannel, { latest: channels.latest.state, preview: channels.preview.state }),
      channels,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
