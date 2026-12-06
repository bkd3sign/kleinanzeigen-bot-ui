import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { getInstalledBotCommands, getInstalledBotFeatures } from '@/lib/bot/compatibility';

/** Commands/features the installed bot binary supports — lets the UI hide ones an older bot lacks. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const [commands, features] = await Promise.all([getInstalledBotCommands(), getInstalledBotFeatures()]);
    return NextResponse.json({ commands, features });
  } catch (error) {
    return handleApiError(error);
  }
}
