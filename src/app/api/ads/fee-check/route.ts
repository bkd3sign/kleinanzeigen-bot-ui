import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/error-handler';
import { mayCallKleinanzeigen } from '@/lib/auth/rate-limiter';
import { buildAdList } from '@/lib/ads/ad-list';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { checkAdFee } from '@/lib/ka/fee-check';
import { toNFC } from '@/lib/images/normalize';

const bodySchema = z.object({
  category: z.string().max(200).nullable().optional(),
  price: z.number().nonnegative().max(100_000_000).nullable().optional(),
  /** The edited ad's file: left out of the counts (it is the one being posted). */
  file: z.string().max(500).optional(),
});

// What posting the form's ad new would cost on Kleinanzeigen. Always 200: `notice: null` = free or unknown
// (the form shows nothing then, also when the check failed).
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    const catalog = loadCatAttrsData();
    if (!parsed.success || !catalog) return NextResponse.json({ notice: null });
    const { category, price, file } = parsed.data;
    const input = { category, price, file: file ? toNFC(file) : undefined };
    const items = buildAdList(user.workspace, { migrate: false }).ads.map((ad) => ad.item);
    // A cached answer costs no budget; a miss spends the limiter shared with price-suggest and resolve-category, and
    // with none left the rule answers (no 429: the form just shows the rule's notice).
    const notice = await checkAdFee(user.workspace, catalog, items, input, undefined, () => mayCallKleinanzeigen(user.id));
    return NextResponse.json({ notice });
  } catch (error) {
    return handleApiError(error);
  }
}
