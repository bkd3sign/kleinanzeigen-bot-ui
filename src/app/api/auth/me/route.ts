import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { initMessaging } from '@/lib/messaging/gateway';

// Auto-start messaging sessions on first auth check (guaranteed early load)
initMessaging();

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    return NextResponse.json({
      id: user.id,
      email: user.email,
      role: user.role,
      display_name: user.display_name,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
