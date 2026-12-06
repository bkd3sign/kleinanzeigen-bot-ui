import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { checkCompatibility, checkUpstreamCompatibility } from '@/lib/bot/compatibility';
import { isBotChannel } from '@/lib/bot/bot-channel';

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user || user.role !== 'admin') {
      return NextResponse.json({ detail: 'Administratorrechte erforderlich' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('mode');
    const version = searchParams.get('version') || 'latest';
    const channel = searchParams.get('channel') ?? 'latest';

    if (mode === 'upstream') {
      if (!isBotChannel(channel)) {
        return NextResponse.json({ detail: 'Ungültiger Kanal – erlaubt sind „latest“ und „preview“' }, { status: 400 });
      }
      const result = await checkUpstreamCompatibility(version, channel);
      return NextResponse.json(result);
    }

    const result = checkCompatibility();
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
