import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser, requireAdmin, type AuthUser } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/security/validation';
import { botDir } from '@/lib/store/file';
import { clearHistory } from '@/lib/store/history';
import { dataset } from '@/lib/store/dataset';
import { applyRetention, currentRetention, previewRetention } from '@/lib/store/retention-all';
import { accountHistoryEstimates } from '@/lib/store/retention-estimate';
import {
  ACCOUNT_RETENTION_OPTIONS, ADS_RETENTION_OPTIONS, LOW_DISK_BYTES, estimateAdHistoryBytes, isShorter, nextShorter,
} from '@/lib/store/retention-periods';
import { setSetting } from '@/lib/store/settings';
import {
  cachedShared, cachedSize, isMeasuring, isMeasuringShared, measurementFailed, refreshShared, refreshSize, sharedMeasurementFailed,
} from '@/lib/store/workspace-size';
import type { CurrentDoc } from '@/lib/store/ad-stats-dataset';
import { safeLabel } from '@/lib/push/workspaces';
import { getUserWorkspace, loadUsers } from '@/lib/yaml/users';
import { clearHistorySchema } from '@/validation/schemas';

const periods = {
  ads: z.enum(ADS_RETENTION_OPTIONS, { error: 'Ungültiger Zeitraum' }).optional(),
  account: z.enum(ACCOUNT_RETENTION_OPTIONS, { error: 'Ungültiger Zeitraum' }).optional(),
};

const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('refresh') }),
  z.object({ action: z.literal('preview'), ...periods }),
  z.object({ action: z.literal('retention'), ...periods, confirmed: z.boolean().optional() }),
  z.object({ action: z.literal('cleanup') }),
  z.object({
    action: z.literal('clear-history'),
    userId: z.string().min(1).optional(),
    all: z.boolean().optional(),
    confirm: clearHistorySchema.shape.confirm,
  }),
]);

interface StorageUser { id: string; name: string; ws: string }

/**
 * Every user with its workspace; the name is the display name unless it looks like an e-mail address (then the id).
 * Without users in users.yaml (single-user layout) the caller is the only user and its workspace is BOT_DIR.
 */
function storageUsers(caller: AuthUser): StorageUser[] {
  const listed = loadUsers()?.users ?? [];
  if (listed.length === 0) return [{ id: caller.id, name: safeLabel(caller.display_name) ?? caller.id, ws: path.resolve(caller.workspace) }];
  return listed.map(u => ({ id: u.id, name: safeLabel(u.display_name) ?? u.id, ws: path.resolve(getUserWorkspace(u.id)) }));
}

function adCountOf(ws: string): number {
  const doc = dataset<CurrentDoc>('ad-stats', ws).read();
  return doc ? Object.values(doc.ads).filter(a => !a.deleted_at).length : 0;
}

type Shorter = { option: string; entriesRemoved: number; filesRemoved: number } | null;
let shorterCache: { key: string; value: Shorter } | null = null;

/** What the next shorter ad period would free; computed once per measurement of the shared block and period. */
async function shorterPreview(measuredAt: string, current: string): Promise<Shorter> {
  const key = `${measuredAt}|${current}`;
  if (shorterCache?.key === key) return shorterCache.value;
  const next = nextShorter(ADS_RETENTION_OPTIONS, current);
  let value: Shorter = null;
  if (next) {
    const now = new Date();
    const [base, preview] = [await previewRetention(now), await previewRetention(now, { ads: next })];
    value = { option: next, entriesRemoved: preview.entriesRemoved - base.entriesRemoved, filesRemoved: preview.filesRemoved - base.filesRemoved };
  }
  shorterCache = { key, value };
  return value;
}

/** Overview for the admin: sizes and dates per user, never content or file names. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    requireAdmin(user);
    const root = botDir();
    const users = storageUsers(user);
    // A failed measurement is not retried by every poll; an explicit refresh starts a new one.
    for (const u of users) if (!cachedSize(u.ws) && !isMeasuring(u.ws) && !measurementFailed(u.ws)) void refreshSize(u.ws);
    if (!cachedShared(root) && !isMeasuringShared(root) && !sharedMeasurementFailed(root)) void refreshShared(root);

    const retention = currentRetention();
    const adCount = adCountOf(user.workspace);
    const shared = cachedShared(root);
    // In the single-user layout the installation folder is the workspace itself: its files are already counted there.
    const sharedInWorkspace = users.some(u => u.ws === path.resolve(root));
    const low = shared?.freeBytes != null && shared.freeBytes < LOW_DISK_BYTES;
    const shorter = low && shared ? await shorterPreview(shared.measuredAt, retention.ads) : null;
    return NextResponse.json({
      retention,
      adCount,
      estimates: Object.fromEntries(ADS_RETENTION_OPTIONS.map(o => [o, estimateAdHistoryBytes(o, adCount)])),
      accountEstimates: accountHistoryEstimates(cachedSize(path.resolve(user.workspace))),
      users: users.map(u => ({ id: u.id, name: u.name, size: cachedSize(u.ws), measuring: isMeasuring(u.ws), failed: measurementFailed(u.ws) })),
      shared: shared ? { ...shared, ...(sharedInWorkspace ? { config: null, botLog: null, data: null, other: null } : {}) } : null,
      measuringShared: isMeasuringShared(root),
      sharedFailed: sharedMeasurementFailed(root),
      lowDisk: low,
      shorter,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    requireAdmin(user);
    const root = botDir();
    const parsed = postSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? 'Ungültige Eingabe');
    const body = parsed.data;
    const now = new Date();

    switch (body.action) {
      case 'refresh': {
        for (const u of storageUsers(user)) void refreshSize(u.ws);
        void refreshShared(root);
        return NextResponse.json({ measuring: true }, { status: 202 });
      }
      case 'preview': {
        const preview = await previewRetention(now, { ads: body.ads, account: body.account });
        return NextResponse.json({ preview });
      }
      case 'retention': {
        const current = currentRetention();
        const shortening = (body.ads !== undefined && isShorter(current.ads, body.ads))
          || (body.account !== undefined && isShorter(current.account, body.account));
        if (shortening && body.confirmed !== true) {
          const preview = await previewRetention(now, { ads: body.ads, account: body.account });
          return NextResponse.json({ detail: 'Kürzere Aufbewahrung braucht eine Bestätigung', preview }, { status: 409 });
        }
        if (body.ads !== undefined) await setSetting(user.workspace, 'storage.retention.ads', body.ads);
        if (body.account !== undefined) await setSetting(user.workspace, 'storage.retention.account', body.account);
        return NextResponse.json({ retention: currentRetention() });
      }
      case 'cleanup': {
        const totals = await applyRetention(now);
        for (const u of storageUsers(user)) void refreshSize(u.ws);
        void refreshShared(root);
        return NextResponse.json({ removed: totals });
      }
      case 'clear-history': {
        const users = storageUsers(user);
        const targets = body.all ? users : users.filter(u => u.id === body.userId);
        if (targets.length === 0) throw new ApiError(404, 'Nutzer nicht gefunden');
        for (const u of targets) {
          await clearHistory(u.ws);
          void refreshSize(u.ws);
        }
        return NextResponse.json({ cleared: targets.length });
      }
    }
  } catch (error) {
    return handleApiError(error);
  }
}
