import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { cancelJob, jobs } from '@/lib/bot/jobs';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { jobId } = await context.params;
    const job = jobs.get(jobId);

    if (!job) {
      return NextResponse.json({ detail: 'Auftrag nicht gefunden' }, { status: 404 });
    }

    // Non-admin can only cancel their own jobs
    if (user.role !== 'admin' && job.user_id !== user.id) {
      return NextResponse.json({ detail: 'Keine Berechtigung' }, { status: 403 });
    }

    // running, queued, AND waiting_for_user are cancellable. A paused (waiting_for_user) job
    // holds a live process + the queue slot, so it must be cancellable — otherwise the queue
    // stays blocked behind it forever.
    if (job.status !== 'running' && job.status !== 'queued' && job.status !== 'waiting_for_user') {
      return NextResponse.json({ detail: 'Auftrag läuft nicht' }, { status: 400 });
    }

    const cancelled = cancelJob(jobId);
    if (!cancelled) {
      return NextResponse.json({ detail: 'Auftrag konnte nicht abgebrochen werden' }, { status: 500 });
    }

    return NextResponse.json({ status: 'ok', message: 'Auftrag abgebrochen' });
  } catch (error) {
    return handleApiError(error);
  }
}
