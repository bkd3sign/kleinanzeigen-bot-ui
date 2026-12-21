import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { loadDashboard, saveDashboard } from '@/lib/dashboard/layout-store';
import { dashboardLayoutSchema } from '@/validation/schemas';

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    return NextResponse.json(loadDashboard(user.workspace));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const body = await request.json().catch(() => ({}));
    const parsed = dashboardLayoutSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }
    return NextResponse.json(await saveDashboard(user.workspace, parsed.data.layout, parsed.data.seen_widgets, parsed.data.expectedRevision));
  } catch (error) {
    return handleApiError(error);
  }
}
