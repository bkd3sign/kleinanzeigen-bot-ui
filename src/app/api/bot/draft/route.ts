import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { draftOptionsSchema } from '@/validation/schemas';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { buildFlags } from '@/lib/bot/flags';
import { ApiError } from '@/lib/security/validation';
import { draftRunFiles, validatePublishFiles } from '@/lib/bot/publish-files';
import { unsupportedBotCommandMessage } from '@/lib/bot/compatibility';

// Saves new ads as drafts on Kleinanzeigen. Nothing is published, so no quota or fee stop applies.
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const parsed = draftOptionsSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }
    const { ads, files, verbose } = parsed.data;
    if (ads !== 'new') throw new ApiError(400, 'Entwürfe gibt es nur für neue Anzeigen (ads=new)');

    const unsupported = await unsupportedBotCommandMessage('draft');
    if (unsupported) return NextResponse.json({ detail: unsupported }, { status: 409 });

    // A file the user picked in the menu goes as chosen (the menu asks first when it is already a draft); a run over all new ads skips the
    // ads that already lie as a draft on Kleinanzeigen.
    const runFiles = files ? validatePublishFiles(user.workspace, files, undefined, 'draft') : draftRunFiles(user.workspace, undefined);
    const job = startJob(`draft ${buildFlags({ ads, verbose })}`.trim(), user.workspace, user.id, undefined, false, { files: runFiles });
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
