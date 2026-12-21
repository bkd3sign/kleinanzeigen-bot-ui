import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { getVapidKeys, isPushDisabled } from '@/lib/push/vapid';
import { isMultiUser } from '@/lib/yaml/users';

export async function GET(request: NextRequest) {
  try {
    await getCurrentUser(request);
    // multiUser lets the settings page show the „others“ toggle only where other users exist.
    const multiUser = isMultiUser();
    if (isPushDisabled()) {
      return NextResponse.json({ publicKey: null, disabled: true, multiUser });
    }
    return NextResponse.json({ publicKey: (await getVapidKeys()).publicKey, disabled: false, multiUser });
  } catch (error) {
    return handleApiError(error);
  }
}
