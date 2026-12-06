import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { startOnlineAdsCommand } from '@/lib/bot/ads-command-route';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    return await startOnlineAdsCommand(request, user, 'sync-status');
  } catch (error) {
    return handleApiError(error);
  }
}
