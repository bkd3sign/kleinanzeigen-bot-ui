import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { jobs } from '@/lib/bot/jobs';
import { toNFC } from '@/lib/images/normalize';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

/**
 * GET /api/jobs/:jobId/ad-issue?file=<ad file> — the editor's view of one failed ad: only that ad's
 * issue, never the job log. Own jobs only (admins too): issue files are relative to the job's
 * workspace. A missing job or a clean ad answers `{ issue: null }`, so the editor just opens.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { jobId } = await context.params;
    const file = request.nextUrl.searchParams.get('file');
    if (!file) {
      return NextResponse.json({ detail: '„file“ ist erforderlich' }, { status: 400 });
    }

    const job = jobs.get(jobId);
    const own = job && job.user_id === user.id && job.workspace === user.workspace;
    const wanted = toNFC(file);
    const issue = own ? job.ad_issues?.find((i) => i.file === wanted) ?? null : null;
    return NextResponse.json({ issue });
  } catch (error) {
    return handleApiError(error);
  }
}
