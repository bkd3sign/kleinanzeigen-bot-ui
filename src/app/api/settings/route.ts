import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser, requireAdmin } from '@/lib/auth/middleware';
import { SETTINGS } from '@/lib/store/registry';
import { getSetting, getSettingRevision, setSetting } from '@/lib/store/settings';
import { ApiError } from '@/lib/security/validation';

const clientKeys = SETTINGS.filter(s => s.client);

const patchSchema = z.object({
  key: z.string({ error: 'Einstellung fehlt' }),
  value: z.unknown(),
  expectedRevision: z.number({ error: 'Ungültige Version' }).int('Ungültige Version').nonnegative('Ungültige Version').optional(),
});

/** The caller's own keys plus the installation-wide ones (those are read-only for non-admins). */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const settings: Record<string, { value: unknown; revision: number; revisioned: boolean; scope: string }> = {};
    for (const entry of clientKeys) {
      settings[entry.key] = {
        value: getSetting(user.workspace, entry.key),
        revision: getSettingRevision(user.workspace, entry.key),
        revisioned: entry.revisioned === true,
        scope: entry.scope,
      };
    }
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Write one key. A stale `expectedRevision` answers 409; global keys are for admins. */
export async function PATCH(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const body = await request.json().catch(() => ({}));
    const parsed = patchSchema.parse(body);
    const entry = clientKeys.find(s => s.key === parsed.key);
    if (!entry) throw new ApiError(400, 'Unbekannte Einstellung');
    if (entry.scope === 'global') requireAdmin(user);
    if (parsed.expectedRevision !== undefined && !entry.revisioned) throw new ApiError(400, 'Einstellung hat keine Version');
    const { revision } = await setSetting(user.workspace, entry.key, parsed.value, parsed.expectedRevision);
    return NextResponse.json({ value: getSetting(user.workspace, entry.key), revision });
  } catch (error) {
    return handleApiError(error);
  }
}
