import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/error-handler';
import { priceComparisonSchema } from '@/validation/schemas';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { loadPriceComparison } from '@/lib/ka/price';
import { kaLimiter } from '@/lib/auth/rate-limiter';
import type { PriceComparisonResult } from '@/types/price-comparison';

const NOT_ASKED: PriceComparisonResult = { status: 'not-asked' };

// Price comparison of Kleinanzeigen's active offers for the form's title, category and attributes. Always
// answers 200 with a status; the form shows the section only for `ok` and stays silent for every other status.
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const parsed = priceComparisonSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(NOT_ASKED);
    const catalog = loadCatAttrsData();
    if (!catalog) return NextResponse.json(NOT_ASKED);
    kaLimiter.check(user.id);
    return NextResponse.json(await loadPriceComparison(user.workspace, catalog, parsed.data));
  } catch (error) {
    return handleApiError(error);
  }
}
