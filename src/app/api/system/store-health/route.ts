import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { storeHealthFor } from '@/lib/store/health';

/** Store problems for the about dialog: an admin sees the whole installation, a user only their own workspace. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    return NextResponse.json(storeHealthFor(user));
  } catch (error) {
    return handleApiError(error);
  }
}
