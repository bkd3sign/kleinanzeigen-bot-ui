import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { pushTestLimiter } from '@/lib/auth/rate-limiter';
import { sendPush } from '@/lib/push/send';
import { readSubscriptions } from '@/lib/push/store';
import { isPushDisabled } from '@/lib/push/vapid';
import { ApiError } from '@/lib/security/validation';

const bodySchema = z.object({ endpoint: z.string().min(1, 'Endpunkt fehlt') });

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (isPushDisabled()) {
      return NextResponse.json({ detail: 'Push ist deaktiviert' }, { status: 403 });
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }
    try {
      pushTestLimiter.check(user.id);
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 429) {
        return NextResponse.json({ detail: 'Zu viele Testbenachrichtigungen – bitte kurz warten' }, { status: 429 });
      }
      throw error;
    }
    const { endpoint } = parsed.data;
    if (!readSubscriptions(user.workspace).some((r) => r.endpoint === endpoint)) {
      return NextResponse.json({ detail: 'Gerät nicht gefunden' }, { status: 404 });
    }
    // Explicit self-test of this device: ignores type preferences and quiet hours, reports what happened.
    const result = await sendPush(
      user.workspace,
      { type: 'action_required', title: 'Testbenachrichtigung', body: 'Push funktioniert – Mitteilungen kommen auf diesem Gerät an.', url: '/account', tag: 'test' },
      { endpoint, ignorePrefs: true },
    );
    if (result.delivered > 0) return NextResponse.json({ status: 'ok' });
    if (result.gone > 0) {
      return NextResponse.json(
        { detail: 'Dieses Gerät ist beim Push-Dienst nicht mehr registriert und wurde entfernt – bitte Benachrichtigungen neu aktivieren' },
        { status: 410 },
      );
    }
    return NextResponse.json({ detail: 'Der Push-Dienst hat die Testbenachrichtigung nicht angenommen – bitte später erneut versuchen' }, { status: 502 });
  } catch (error) {
    return handleApiError(error);
  }
}
