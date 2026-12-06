import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { adminUserUpdateSchema } from '@/validation/schemas';
import { getCurrentUser, requireAdmin } from '@/lib/auth/middleware';
import { loadUsers, saveUsers } from '@/lib/yaml/users';
import path from 'path';
import { rm } from 'fs/promises';
import { cancelJobsForUser } from '@/lib/bot/jobs';
import { loadSchedules, removeSchedule } from '@/lib/bot/scheduler';
import { stopResponder } from '@/lib/messaging/responder';
import { stopSession } from '@/lib/messaging/gateway';
import { stopVncLogin } from '@/lib/vnc/lifecycle';
import { readJsonBody } from '@/lib/api/request-body';

interface RouteContext {
  params: Promise<{ userId: string }>;
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    requireAdmin(user);

    const { userId } = await context.params;
    const body = await readJsonBody(request);
    const parsed = adminUserUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const data = await loadUsers();
    if (!data) {
      return NextResponse.json({ detail: 'Nutzerverwaltung nicht gefunden' }, { status: 500 });
    }

    const target = data.users?.find((u) => u.id === userId);
    if (!target) {
      return NextResponse.json({ detail: 'Nutzer nicht gefunden' }, { status: 404 });
    }

    // Protect owner (first user) from role changes
    if (data.users?.[0]?.id === userId && parsed.data.role !== undefined && parsed.data.role !== 'admin') {
      return NextResponse.json({ detail: 'Die Rolle des Inhabers kann nicht geändert werden' }, { status: 403 });
    }

    if (parsed.data.role !== undefined) {
      target.role = parsed.data.role;
    }
    if (parsed.data.display_name !== undefined) {
      target.display_name = parsed.data.display_name;
    }

    await saveUsers(data);
    return NextResponse.json({ status: 'ok' });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    requireAdmin(user);

    const { userId } = await context.params;

    if (userId === user.id) {
      return NextResponse.json({ detail: 'Du kannst dich nicht selbst löschen' }, { status: 400 });
    }

    const data = await loadUsers();
    if (!data) {
      return NextResponse.json({ detail: 'Nutzerverwaltung nicht gefunden' }, { status: 500 });
    }

    const target = data.users?.find((u) => u.id === userId);
    if (!target) {
      return NextResponse.json({ detail: 'Nutzer nicht gefunden' }, { status: 404 });
    }

    // Protect owner (first user)
    if (data.users?.[0]?.id === userId) {
      return NextResponse.json({ detail: 'Der Inhaber kann nicht gelöscht werden' }, { status: 403 });
    }

    // Delete users/<userId>/ directly: getUserWorkspace() returns BOT_DIR once only one user is left.
    const botDir = process.env.BOT_DIR ?? process.cwd();
    const ws = path.join(botDir, 'users', userId);

    // Save first: the user's tokens stop working immediately, so no new jobs can be queued
    data.users = data.users.filter((u) => u.id !== userId);
    await saveUsers(data);

    // Stop everything still running for the user before the workspace disappears.
    // VNC first: its teardown may re-adopt a messaging session, which stopSession then removes.
    await stopVncLogin(ws).catch(() => { /* no VNC session for this workspace */ });
    cancelJobsForUser(userId, ws);
    for (const schedule of loadSchedules()) {
      if (schedule.created_by === userId) removeSchedule(schedule.id);
    }
    stopResponder(ws);
    stopSession(ws);

    try {
      await rm(ws, { recursive: true, force: true });
    } catch {
      // Workspace may not exist (single-user mode or never created)
    }

    return NextResponse.json({ status: 'ok', message: `Nutzer ${userId} gelöscht` });
  } catch (error) {
    return handleApiError(error);
  }
}
