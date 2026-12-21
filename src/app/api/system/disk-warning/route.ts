import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { botDir } from '@/lib/store/file';
import { LOW_DISK_BYTES } from '@/lib/store/retention-periods';
import { diskSpace } from '@/lib/store/workspace-size';

/** Free disk space for the hint in the about dialog; only an admin ever sees it, everyone else gets "not low" without a lookup. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (user.role !== 'admin') return NextResponse.json({ low: false, freeBytes: null });
    const { freeBytes } = await diskSpace(botDir());
    return NextResponse.json({ low: freeBytes !== null && freeBytes < LOW_DISK_BYTES, freeBytes });
  } catch (error) {
    return handleApiError(error);
  }
}
