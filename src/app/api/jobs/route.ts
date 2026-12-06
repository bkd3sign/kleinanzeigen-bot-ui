import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { jobs, withUserLabels } from '@/lib/bot/jobs';

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') ?? '20', 10) || 20, 1), 100);

    let allJobs = Array.from(jobs.values());

    // Non-admin users only see their own jobs
    if (user.role !== 'admin') {
      allJobs = allJobs.filter((j) => j.user_id === user.id);
    }
    // `mine=1`: an admin's own jobs only (the app badge counts the signed-in user's jobs, like the push badge).
    if (searchParams.get('mine') === '1') {
      allJobs = allJobs.filter((j) => j.user_id === user.id);
    }

    if (status) {
      allJobs = allJobs.filter((j) => j.status === status);
    }

    // Sort by started_at descending
    allJobs.sort((a, b) => (b.started_at > a.started_at ? 1 : -1));

    const page = allJobs.slice(0, limit);
    // `summary=1`: lean list for statistics; the log text and per-run details are the large parts of a job.
    const listed = searchParams.get('summary') === '1'
      ? page.map(({ hints: _hints, ad_issues: _adIssues, start_log: _startLog, files: _files, ...rest }) => ({ ...rest, output: '' }))
      : page;

    return NextResponse.json({
      jobs: withUserLabels(listed),
      total: allJobs.length,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
