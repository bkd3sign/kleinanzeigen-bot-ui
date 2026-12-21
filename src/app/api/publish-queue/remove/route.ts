import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { readJsonBody } from '@/lib/api/request-body';
import { getCurrentUser } from '@/lib/auth/middleware';
import { removeFromQueue } from '@/lib/publish-throttle/store';

const bodySchema = z.object({ files: z.array(z.string().min(1)).min(1, 'Keine Anzeigen angegeben').max(1000) });

/** Takes single ads out of the waiting list; a later plan run queues them again when they are still due. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const { files } = bodySchema.parse(await readJsonBody(request));
    return NextResponse.json({ ok: true, removed: await removeFromQueue(user.workspace, files) });
  } catch (error) {
    return handleApiError(error);
  }
}
