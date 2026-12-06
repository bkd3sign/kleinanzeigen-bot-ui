import { readJsonBody } from '@/lib/api/request-body';
import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { findAdByFile, writeAd } from '@/lib/yaml/ads';
import { toNFC } from '@/lib/images/normalize';
import path from 'path';
import { z } from 'zod';

const bodySchema = z.object({
  priceReductions: z.boolean().optional(),
  reposts: z.boolean().optional(),
});

/**
 * Reset bot-managed counters to 0 by hand. The fields are excluded from the content hash, so the
 * ad does not become "changed" and no update job is needed; the bot reads them at the next publish.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ filename: string[] }> }) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { filename } = await context.params;
    const filePath = filename.join('/');
    const body = await readJsonBody(request);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ detail: 'Ungültige Eingabe' }, { status: 400 });
    }
    const { priceReductions, reposts } = parsed.data;
    if (!priceReductions && !reposts) {
      return NextResponse.json({ detail: 'Kein Zähler ausgewählt' }, { status: 400 });
    }

    const result = await findAdByFile(filePath, user.workspace);
    if (!result) {
      return NextResponse.json({ detail: `Datei ${filePath} nicht gefunden` }, { status: 404 });
    }
    const { path: resolvedPath, ad } = result;

    const reset: string[] = [];
    const reductions = typeof ad.price_reduction_count === 'number' ? ad.price_reduction_count : 0;
    const repostCount = typeof ad.repost_count === 'number' ? ad.repost_count : 0;
    if (priceReductions && reductions > 0) {
      ad.price_reduction_count = 0;
      reset.push('Preisreduktionen');
    }
    if (reposts && repostCount > 0) {
      ad.repost_count = 0;
      reset.push('Reposts');
    }
    if (reset.length === 0) {
      return NextResponse.json({ detail: 'Die ausgewählten Zähler stehen bereits auf 0' }, { status: 400 });
    }

    await writeAd(resolvedPath, ad);
    return NextResponse.json({
      message: `${reset.join(' und ')} zurückgesetzt — gilt ab dem nächsten Repost`,
      file: toNFC(path.relative(user.workspace, resolvedPath)),
      data: { price_reduction_count: ad.price_reduction_count ?? 0, repost_count: ad.repost_count ?? 0 },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
