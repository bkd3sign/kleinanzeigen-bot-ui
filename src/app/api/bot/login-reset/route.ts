import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { LoginResetBlockedError, resetKleinanzeigenLogin } from '@/lib/vnc/login-reset';

const BodySchema = z.object({ restart: z.boolean().optional() });

/**
 * Reset the Kleinanzeigen login of the user's workspace (saved session + the browser's login
 * state, not the profile). `restart: true` opens a fresh login window afterwards.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const body = BodySchema.safeParse(await request.json().catch(() => ({})));
    if (!body.success) {
      return NextResponse.json({ detail: 'Ungültige Anfrage.' }, { status: 400 });
    }

    const session = await resetKleinanzeigenLogin(user.workspace, { restart: body.data.restart === true });
    return NextResponse.json({ ok: true, ...(session ? { token: session.token, status: session.status } : {}) });
  } catch (error) {
    if (error instanceof LoginResetBlockedError) {
      return NextResponse.json({ detail: error.message }, { status: 409 });
    }
    return handleApiError(error);
  }
}
