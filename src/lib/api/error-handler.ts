import { GatewayBlockedError } from '@/lib/messaging/protection';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { ApiError } from '@/lib/security/validation';
import { StaleRevisionError } from '@/lib/store/types';
import { STALE_REVISION_TEXT } from './stale-revision';

/**
 * Convert caught errors to proper HTTP responses.
 * ApiError instances (statusCode property) get their status code, bad client input gets 400,
 * everything else a 500 with `fallbackDetail` as its only text.
 */
export function handleApiError(error: unknown, fallbackDetail = 'Interner Serverfehler'): NextResponse {
  if (error instanceof ApiError) {
    // The client words a busy browser differently from a refusal (and shows when the retry runs).
    if (error instanceof GatewayBlockedError) {
      const blocked = { reason: error.reason, owner: error.owner, retryAt: error.retryAt };
      return NextResponse.json({ detail: error.message, blocked }, { status: error.statusCode });
    }
    return NextResponse.json({ detail: error.message }, { status: error.statusCode });
  }
  // A revisioned setting was changed from another device since this client read it
  if (error instanceof StaleRevisionError) {
    return NextResponse.json({ detail: STALE_REVISION_TEXT, revision: error.actual }, { status: 409 });
  }
  // Bad input from the client: a failed schema parse (an unparseable body arrives as an ApiError 400)
  if (error instanceof ZodError) {
    return NextResponse.json({ detail: error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
  }
  // The cause (paths, e-mail addresses in file names, library text) stays in the server log
  console.error('[api] Unhandled error:', error);
  return NextResponse.json({ detail: fallbackDetail }, { status: 500 });
}
