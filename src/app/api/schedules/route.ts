import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import {
  loadSchedules,
  updateSchedule,
  addSchedule,
  removeSchedule,
  triggerSchedule,
  validateCron,
  pickScheduleUpdates,
} from '@/lib/bot/scheduler';
import { validateBotCommand } from '@/lib/security/validation';
import { getUserLabelMap } from '@/lib/yaml/users';
import type { Schedule } from '@/types/bot';
import { readJsonBody } from '@/lib/api/request-body';
import { isPublishCommand, scheduleBodySchema } from '@/lib/bot/schedule-max-ads';
import { isSystemSchedule } from '@/lib/bot/schedule-system';

/**
 * Attach a display-ready `created_by_label` (current email) to each schedule,
 * resolved from the frozen creator id. The 'system' sentinel and unknown ids
 * pass through unchanged; created_by stays the stable internal key.
 */
function withCreatorLabels(list: Schedule[]): Schedule[] {
  const labels = getUserLabelMap();
  return list.map((s) => ({
    ...s,
    created_by_label: s.created_by ? (labels[s.created_by] ?? s.created_by) : undefined,
    system: isSystemSchedule(s),
  }));
}

/**
 * GET /api/schedules — schedules for the current user: system defaults without a personal copy, plus own custom and
 * personal-copy schedules. Other users' schedules are never listed.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const schedules = loadSchedules();
    const { searchParams } = new URL(request.url);
    const view = searchParams.get('view');

    // ?view=active — active custom schedules for the "Anstehend" tab: own ones, admins see all
    if (view === 'active') {
      const active = schedules.filter(
        (s) => s.enabled && !isSystemSchedule(s) && (user.role === 'admin' || s.created_by === user.id),
      );
      return NextResponse.json({ schedules: withCreatorLabels(active) });
    }

    // Default: own schedules + unforked system defaults
    const mySchedules = schedules.filter((s) => s.created_by === user.id);
    const myForkedIds = new Set(mySchedules.map((s) => s.forked_from).filter(Boolean));
    const visible = [
      ...schedules.filter((s) => isSystemSchedule(s) && !myForkedIds.has(s.id)),
      ...mySchedules,
    ];
    return NextResponse.json({ schedules: withCreatorLabels(visible) });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PUT /api/schedules — update a schedule. Body: { id, enabled?, cron?, name?, command?, max_ads? }
 * `max_ads` (whole number >= 1, null/'' clears) is kept for publish commands only.
 * Editing a system schedule creates a personal copy; every other schedule is edited in place by its creator or an admin.
 */
export async function PUT(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await readJsonBody(request);
    const id = body?.id;
    // Only the editable fields survive; other stored fields are ignored
    const updates = pickScheduleUpdates(body);

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ detail: 'Zeitplan-ID erforderlich' }, { status: 400 });
    }

    const parsed = scheduleBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }
    // pickScheduleUpdates keeps only a valid cap or null; the parsed value is the one to apply
    if (parsed.data.max_ads === undefined) delete updates.max_ads;
    else updates.max_ads = parsed.data.max_ads;
    // A command that is not publish takes no cap (updateSchedule also clears a stored one when only the command changes)
    if (updates.command !== undefined && !isPublishCommand(updates.command)) delete updates.max_ads;

    if (updates.cron && !validateCron(updates.cron)) {
      return NextResponse.json({ detail: 'Ungültiger Cron-Ausdruck' }, { status: 400 });
    }

    // Validate command against whitelist before saving
    if (updates.command !== undefined) {
      try {
        validateBotCommand(updates.command);
      } catch {
        return NextResponse.json({ detail: 'Ungültiger Bot-Befehl' }, { status: 400 });
      }
    }

    // System schedule → always copy into a personal schedule (admin and user alike)
    const existing = loadSchedules().find((s) => s.id === id);
    if (isSystemSchedule(existing ?? { id })) {
      const original = existing;
      if (!original) {
        return NextResponse.json({ detail: 'Zeitplan nicht gefunden' }, { status: 404 });
      }

      const forkedCommand = updates.command || original.command;
      const forkedMax = isPublishCommand(forkedCommand) ? ('max_ads' in updates ? updates.max_ads : original.max_ads) : undefined;
      const forked = addSchedule({
        name: updates.name || original.name,
        command: forkedCommand,
        cron: updates.cron || original.cron,
        enabled: updates.enabled ?? original.enabled,
        created_by: user.id,
        forked_from: original.id,
        ...(forkedMax ? { max_ads: forkedMax } : {}),
      });

      return NextResponse.json(forked, { status: 201 });
    }

    // Own schedule → must be owner or admin
    if (user.role !== 'admin' && existing?.created_by !== user.id) {
      return NextResponse.json({ detail: 'Keine Berechtigung für diesen Zeitplan' }, { status: 403 });
    }

    const result = updateSchedule(id, updates);
    if (!result) {
      return NextResponse.json({ detail: 'Zeitplan nicht gefunden' }, { status: 404 });
    }

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/schedules — Create a new schedule or trigger an existing one
 * Body: { action: 'trigger', id } — trigger immediately
 * Body: { name, command, cron, enabled, max_ads? } — create new schedule
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await readJsonBody(request);

    // Trigger existing schedule
    if (body.action === 'trigger' && body.id) {
      // System schedules run in the caller's own workspace, so every user may start them;
      // every other schedule only by its creator (or an admin).
      const target = loadSchedules().find((s) => s.id === body.id);
      if (user.role !== 'admin' && !isSystemSchedule(target ?? { id: body.id }) && target?.created_by !== user.id) {
        return NextResponse.json({ detail: 'Keine Berechtigung' }, { status: 403 });
      }

      const jobId = await triggerSchedule(body.id, user.id);
      if (!jobId) {
        return NextResponse.json({ detail: 'Zeitplan nicht gefunden oder sein Workspace existiert nicht mehr' }, { status: 404 });
      }
      return NextResponse.json({ job_id: jobId });
    }

    // Create new schedule
    if (!body.name || !body.command || !body.cron) {
      return NextResponse.json(
        { detail: 'Name, Befehl und Cron-Ausdruck sind erforderlich' },
        { status: 400 },
      );
    }

    if (!validateCron(body.cron)) {
      return NextResponse.json({ detail: 'Ungültiger Cron-Ausdruck' }, { status: 400 });
    }

    try {
      validateBotCommand(body.command);
    } catch {
      return NextResponse.json({ detail: 'Ungültiger Bot-Befehl' }, { status: 400 });
    }

    const parsed = scheduleBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }
    const maxAds = parsed.data.max_ads;
    const schedule = addSchedule({
      name: body.name,
      command: body.command,
      cron: body.cron,
      enabled: body.enabled ?? false,
      created_by: user.id,
      ...(maxAds && isPublishCommand(body.command) ? { max_ads: maxAds } : {}),
    });

    return NextResponse.json(schedule, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * DELETE /api/schedules — Remove a schedule that is not a system schedule
 * Body: { id }
 */
export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await readJsonBody(request);
    if (!body.id) {
      return NextResponse.json({ detail: 'Zeitplan-ID erforderlich' }, { status: 400 });
    }

    // Non-admins can only delete their own custom schedules
    if (user.role !== 'admin') {
      const schedules = loadSchedules();
      const schedule = schedules.find((s) => s.id === body.id);
      if (!schedule || schedule.created_by !== user.id) {
        return NextResponse.json({ detail: 'Keine Berechtigung' }, { status: 403 });
      }
    }

    const removed = removeSchedule(body.id);
    if (!removed) {
      return NextResponse.json(
        { detail: 'Standard-Zeitpläne können nicht gelöscht werden' },
        { status: 400 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error);
  }
}
