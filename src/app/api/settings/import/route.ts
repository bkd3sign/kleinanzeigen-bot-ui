import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { BROWSER_KEYS } from '@/lib/store/browser-keys';
import { SETTINGS } from '@/lib/store/registry';
import { setSettingIfAbsent } from '@/lib/store/settings';

const importSchema = z.object({
  values: z.record(z.string().max(100), z.string().max(2000), { error: 'Ungültige Werte' }),
});

/**
 * One-time hand-over of the browser's account-level keys. A value the server already holds stays (another device came
 * first); a malformed one is not taken. `done` names the keys the browser may delete: stored now or already known.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const body = await request.json().catch(() => ({}));
    const { values } = importSchema.parse(body);
    const done: string[] = [];
    const skipped: string[] = [];
    for (const [storageKey, raw] of Object.entries(values)) {
      const key = BROWSER_KEYS.find(k => k.storageKey === storageKey);
      const entry = key && SETTINGS.find(s => s.key === key.setting);
      const value = key?.parse(raw);
      if (!key || !entry || value === undefined || !entry.schema.safeParse(value).success) {
        skipped.push(storageKey);
        continue;
      }
      // false: a value is there already, which wins over this device's copy
      await setSettingIfAbsent(user.workspace, key.setting, value);
      done.push(storageKey);
    }
    return NextResponse.json({ done, skipped });
  } catch (error) {
    return handleApiError(error);
  }
}
