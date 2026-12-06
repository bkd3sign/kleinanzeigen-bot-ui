import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { isValidCategoryArg } from '@/lib/bot/category-arg';
import { readCategoryFields } from '@/lib/bot/category-fields';

/** The fields the last `fields` run of the caller's workspace read for `?category=`; 404 before one ran. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const category = request.nextUrl.searchParams.get('category')?.trim() ?? '';
    if (!isValidCategoryArg(category)) {
      return NextResponse.json({ detail: 'Ungültige Kategorie' }, { status: 400 });
    }
    const entry = readCategoryFields(user.workspace, category);
    if (!entry) return NextResponse.json({ detail: 'Noch keine Merkmale geladen' }, { status: 404 });
    return NextResponse.json(entry);
  } catch (error) {
    return handleApiError(error);
  }
}
