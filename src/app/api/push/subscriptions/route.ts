import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import {
  readSubscriptions,
  removeEndpointFromOtherWorkspaces,
  removeSubscription,
  updateSubscription,
  upsertSubscription,
} from '@/lib/push/store';
import { isPushDisabled } from '@/lib/push/vapid';
import { isAllowedPushEndpoint } from '@/lib/push/endpoint';
import {
  ADMIN_ONLY_PUSH_TYPES,
  DEFAULT_BADGE_SOURCES,
  DEFAULT_PUSH_PREFS,
  DEFAULT_QUOTA_WARN,
  DEFAULT_QUIET_HOURS,
  PUSH_TYPES,
  type PushSubscriptionRecord,
} from '@/lib/push/types';

const DISABLED = () => NextResponse.json({ detail: 'Push ist deaktiviert' }, { status: 403 });

// The server later posts to this URL: only the real browser push services are accepted (SSRF guard).
const endpointSchema = z
  .string({ message: 'Endpunkt fehlt' })
  .url('Ungültiger Endpunkt')
  .refine(isAllowedPushEndpoint, 'Ungültiger Endpunkt');

const subscribeSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({
    p256dh: z.string().min(1, 'Schlüssel fehlt'),
    auth: z.string().min(1, 'Schlüssel fehlt'),
  }),
  label: z.string().trim().min(1, 'Gerätename fehlt').max(80, 'Gerätename ist zu lang'),
  tz: z.string().optional(),
  replaces: z.string().max(2048).optional(),
});

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit im Format HH:MM');
const timeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Ungültige Zeitzone');

const prefsSchema = z.object(Object.fromEntries(PUSH_TYPES.map((t) => [t, z.boolean().optional()]))).strict();

const patchSchema = z.object({
  endpoint: endpointSchema,
  prefs: prefsSchema.optional(),
  quiet: z.object({ enabled: z.boolean(), from: hhmm, to: hhmm, tz: timeZone }).strict().optional(),
  badge: z.object({ messages: z.boolean(), reviews: z.boolean(), actions: z.boolean() }).strict().optional(),
  quota_warn: z.object({ enabled: z.boolean(), percent: z.union([z.literal(80), z.literal(90), z.literal(95), z.literal(100)]) }).strict().optional(),
});

const deleteSchema = z.object({ endpoint: z.string().min(1, 'Endpunkt fehlt') });

/** Browser-set Origin header (request.url is not used: behind the reverse proxy it is the internal address). */
function secureOrigin(request: NextRequest): string | null {
  const raw = request.headers.get('origin');
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) return url.origin;
  } catch {
    // not a URL
  }
  return null;
}

function publicRecord(rec: PushSubscriptionRecord) {
  const { keys: _keys, ...rest } = rec;
  return rest;
}

async function readBody(request: NextRequest): Promise<unknown> {
  return request.json().catch(() => null);
}

function invalid(error: z.ZodError) {
  return NextResponse.json({ detail: error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
}

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (isPushDisabled()) return DISABLED();
    return NextResponse.json(readSubscriptions(user.workspace).map(publicRecord));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (isPushDisabled()) return DISABLED();
    const parsed = subscribeSchema.safeParse(await readBody(request));
    if (!parsed.success) return invalid(parsed.error);
    const origin = secureOrigin(request);
    if (!origin) return NextResponse.json({ detail: 'Benachrichtigungen brauchen HTTPS' }, { status: 400 });

    const { endpoint, keys, label, tz, replaces } = parsed.data;
    const all = readSubscriptions(user.workspace);
    const existing = all.find((r) => r.endpoint === endpoint);
    // Browser-initiated renewal: the settings of the old subscription (same user only) carry over.
    const old = replaces && replaces !== endpoint ? all.find((r) => r.endpoint === replaces) : undefined;
    const source = existing ?? old;
    const prefs = { ...DEFAULT_PUSH_PREFS };
    if (user.role !== 'admin') for (const type of ADMIN_ONLY_PUSH_TYPES) prefs[type] = false;
    const deviceTz = tz && timeZone.safeParse(tz).success ? tz : 'UTC';
    const record: PushSubscriptionRecord = {
      endpoint,
      keys,
      label,
      origin,
      created_at: source?.created_at ?? new Date().toISOString(),
      prefs: source?.prefs ?? prefs,
      quiet: source?.quiet ?? { ...DEFAULT_QUIET_HOURS, tz: deviceTz },
      badge: source?.badge ?? { ...DEFAULT_BADGE_SOURCES },
      quota_warn: source?.quota_warn ?? { ...DEFAULT_QUOTA_WARN },
    };
    upsertSubscription(user.workspace, record);
    if (old) removeSubscription(user.workspace, old.endpoint);
    removeEndpointFromOtherWorkspaces(endpoint, user.workspace);
    return NextResponse.json(publicRecord(record));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (isPushDisabled()) return DISABLED();
    const parsed = patchSchema.safeParse(await readBody(request));
    if (!parsed.success) return invalid(parsed.error);
    const { endpoint, prefs, quiet, badge, quota_warn } = parsed.data;
    if (user.role !== 'admin' && prefs && ADMIN_ONLY_PUSH_TYPES.some((t) => t in prefs)) {
      return NextResponse.json({ detail: 'Diese Benachrichtigung ist nur für Administratoren' }, { status: 403 });
    }
    const updated = updateSubscription(user.workspace, endpoint, { prefs, quiet, badge, quota_warn });
    if (!updated) return NextResponse.json({ detail: 'Gerät nicht gefunden' }, { status: 404 });
    return NextResponse.json(publicRecord(updated));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (isPushDisabled()) return DISABLED();
    const parsed = deleteSchema.safeParse(await readBody(request));
    if (!parsed.success) return invalid(parsed.error);
    return NextResponse.json({ removed: removeSubscription(user.workspace, parsed.data.endpoint) });
  } catch (error) {
    return handleApiError(error);
  }
}
