import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { ACCOUNT_CHANGED_PROMPT } from '@/lib/ka/account-prompt';
import { kaAccountPending, resolveKaAccount } from '@/lib/store/ka-account';

const body = z.object({ choice: z.enum(['continue', 'restart']) });

/** Whether another Kleinanzeigen account was seen and the history waits for the user's choice. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const pending = kaAccountPending(user.workspace);
    return NextResponse.json({ pending, ...(pending ? { message: ACCOUNT_CHANGED_PROMPT } : {}) });
  } catch (error) {
    return handleApiError(error);
  }
}

/** `continue` keeps the history, `restart` deletes it; both store the new account. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Ungültige Auswahl' }, { status: 400 });
    const resolved = await resolveKaAccount(user.workspace, parsed.data.choice);
    if (!resolved) return NextResponse.json({ error: 'Keine Entscheidung offen' }, { status: 409 });
    return NextResponse.json({ pending: false });
  } catch (error) {
    return handleApiError(error);
  }
}
