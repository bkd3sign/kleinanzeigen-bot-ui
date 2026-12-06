import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { unsupportedBotCommandMessage } from '@/lib/bot/compatibility';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const unsupported = await unsupportedBotCommandMessage('list');
    if (unsupported) return NextResponse.json({ detail: unsupported }, { status: 409 });

    const body = await request.json().catch(() => ({}));
    const flags = body?.verbose ? '--verbose' : '';
    const job = startJob(`list ${flags}`.trim(), user.workspace, user.id);
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
