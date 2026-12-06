import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { fieldsOptionsSchema } from '@/validation/schemas';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { buildFlags } from '@/lib/bot/flags';
import { unsupportedBotCommandMessage } from '@/lib/bot/compatibility';

/** Read a category's ad-form fields from Kleinanzeigen (`fields --category=`); the post-job hook stores them per workspace. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = fieldsOptionsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }

    const unsupported = await unsupportedBotCommandMessage('fields');
    if (unsupported) return NextResponse.json({ detail: unsupported }, { status: 409 });

    const { category, verbose } = parsed.data;
    const job = startJob(`fields ${buildFlags({ category, verbose })}`.trim(), user.workspace, user.id);
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
