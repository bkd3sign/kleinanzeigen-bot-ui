import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { RANGES, findView, runView, type Range } from '@/lib/store/views/registry';

const isRange = (v: string): v is Range => Object.hasOwn(RANGES, v);

/** A view of one of the signed-in user's datasets; the workspace is never taken from the request. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ name: string; view: string }> }) {
  try {
    const user = await getCurrentUser(request);
    const { name, view } = await params;
    const def = findView(name, view);
    if (!def) return NextResponse.json({ error: 'Unbekannte Daten' }, { status: 404 });
    const asked = request.nextUrl.searchParams.get('range');
    if (def.range && asked !== null && !isRange(asked)) return NextResponse.json({ error: 'Ungültiger Zeitraum' }, { status: 400 });
    const json = await runView(def, user.workspace, def.range && asked !== null ? (asked as Range) : undefined);
    return new NextResponse(json, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (error) {
    return handleApiError(error);
  }
}
