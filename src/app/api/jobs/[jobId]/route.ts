import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { jobs, withUserLabel } from '@/lib/bot/jobs';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { jobId } = await context.params;
    const job = jobs.get(jobId);

    if (!job) {
      return NextResponse.json({ detail: `Auftrag ${jobId} nicht gefunden` }, { status: 404 });
    }

    // Non-admin can only see their own jobs
    if (user.role !== 'admin' && job.user_id !== user.id) {
      return NextResponse.json({ detail: `Auftrag ${jobId} nicht gefunden` }, { status: 404 });
    }

    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
