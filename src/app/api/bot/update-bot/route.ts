import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { withUserLabel } from '@/lib/bot/jobs';
import { isBotChannel } from '@/lib/bot/bot-channel';
import { startBotUpdateJob } from '@/lib/bot/bot-update';

/**
 * POST /api/bot/update-bot — downloads the latest bot binary, verifies SHA256 and replaces the current one.
 * Runs as a tracked job (visible in job history). Admin-only.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user || user.role !== 'admin') {
      return NextResponse.json({ detail: 'Administratorrechte erforderlich' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const channel = body.channel ?? 'latest';

    if (!isBotChannel(channel)) {
      return NextResponse.json({ detail: 'Ungültiger Kanal – erlaubt sind „latest“ und „preview“' }, { status: 400 });
    }

    const { job } = startBotUpdateJob(channel, { userId: user.id, workspace: user.workspace });
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
