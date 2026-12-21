import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { readableRevisions } from '@/lib/store/views/registry';

/** The revision of each of the signed-in user's datasets: the browser refetches a view when its revision changed. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    return NextResponse.json(readableRevisions(user.workspace), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleApiError(error);
  }
}
