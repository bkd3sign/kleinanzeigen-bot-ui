import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { buyerActivity } from '@/lib/messaging/buyer-activity';

/**
 * When buyers write: the last message times of the conversations whose last message came from the
 * buyer, raw timestamps only. A busy or refused session answers its honest state instead of zeros.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    return NextResponse.json(await buyerActivity(user.workspace));
  } catch (error) {
    return handleApiError(error);
  }
}
