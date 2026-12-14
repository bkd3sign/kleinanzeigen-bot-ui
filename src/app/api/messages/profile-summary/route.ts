import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { kaProfileSummary } from '@/lib/messaging/ka-profile';

/** The account's Kleinanzeigen profile for the account card (cached half an hour, see ka-profile). */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const summary = await kaProfileSummary(user.workspace);
    return NextResponse.json(summary ?? {});
  } catch (error) {
    return handleApiError(error);
  }
}
