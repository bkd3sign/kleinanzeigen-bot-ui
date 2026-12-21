import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { adCreateSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { writeAd, assertAttributesComplete, fitAdToCategory } from '@/lib/yaml/ads';
import { readMergedConfig } from '@/lib/yaml/config';
import { resolveDownloadDir, archiveInactiveAdFolders, mergeDraftPairs } from '@/lib/bot/hooks';
import { toNFC } from '@/lib/images/normalize';
import { getTemplatesDir } from '@/lib/yaml/templates';
import { loadCatAttrsData, translateAttrValues } from '@/lib/ads/normalize-attributes';
import { completeAdCategory } from '@/lib/ads/category-completion';
import { buildAdList } from '@/lib/ads/ad-list';
import { markQueued } from '@/lib/publish-throttle/mark-queued';
import { copyAppDraftImages, findAppDraft, retireAppDraft } from '@/lib/ads/app-drafts';
import { adSlug } from '@/lib/ads/slug';
import path from 'path';
import { isSafeFileName, isSafeSlug } from '@/lib/security/validation';
import { readJsonBody } from '@/lib/api/request-body';

const backfilledWorkspaces = new Set<string>();

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const ws = user.workspace;
    if (!backfilledWorkspaces.has(ws)) {
      backfilledWorkspaces.add(ws);
      await archiveInactiveAdFolders(ws);
    }
    await mergeDraftPairs(ws);
    const { ads, legacyNotes } = buildAdList(ws, { migrate: true });
    markQueued(ws, ads);
    const items = ads.map((a) => a.item);
    return NextResponse.json({ ads: items, total: items.length, legacy_notes: legacyNotes });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await readJsonBody(request);
    // Extract template slug / app draft before Zod validation (not part of schema)
    const templateSlug = typeof body._template_slug === 'string' ? body._template_slug : null;
    if (templateSlug !== null && !isSafeSlug(templateSlug)) {
      return NextResponse.json({ detail: 'Ungültiger Vorlagenname' }, { status: 400 });
    }
    const appDraftFile = typeof body._app_draft === 'string' ? body._app_draft : null;
    delete body._template_slug;
    delete body._app_draft;
    const parsed = adCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const ad = parsed.data;
    // Same rule as an update that sets the category: required fields must be filled before anything is written.
    assertAttributesComplete(ad, loadCatAttrsData());
    const ws = user.workspace;
    // Resolve before writing anything: an unknown/foreign path fails with 403/404.
    const appDraft = appDraftFile ? findAppDraft(ws, resolveDownloadDir(ws), appDraftFile) : null;

    // Fill missing contact fields from config ad_defaults
    if (!ad.contact_name || !ad.contact_zipcode || !ad.contact_location) {
      const config = readMergedConfig(ws);
      const defaults = (config?.ad_defaults as Record<string, unknown>)?.contact as Record<string, string> | undefined;
      if (defaults) {
        if (!ad.contact_name) ad.contact_name = defaults.name ?? '';
        if (!ad.contact_zipcode) ad.contact_zipcode = defaults.zipcode ?? '';
        if (!ad.contact_location) ad.contact_location = defaults.location ?? '';
      }
    }

    // Free folder name for this title (_2, _3, … for repeats), claimed by a non-recursive mkdir so concurrent creates cannot share one.
    const baseSlug = adSlug(ad.title);
    const adsDir = path.join(ws, 'ads');
    const { mkdir } = await import('fs/promises');
    await mkdir(adsDir, { recursive: true });
    let slug = baseSlug;
    let adDir = '';
    for (let n = 1; ; n++) {
      slug = n === 1 ? baseSlug : `${baseSlug}_${n}`;
      adDir = path.join(adsDir, `ad_${slug}`);
      try {
        await mkdir(adDir);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 1000) throw err;
      }
    }
    const filename = `ad_${slug}.yaml`;
    const filePath = path.join(adDir, filename);

    // Build ad data
    const data: Record<string, unknown> = {
      active: ad.active,
      type: ad.type,
      title: ad.title,
      description: ad.description,
      category: ad.category,
      price: ad.price,
      price_type: ad.price_type,
      shipping_type: ad.shipping_type,
      sell_directly: ad.sell_directly,
      images: ad.images,
      contact: {
        name: ad.contact_name,
        zipcode: ad.contact_zipcode,
        location: ad.contact_location,
        street: ad.contact_street,
        phone: ad.contact_phone,
      },
    };

    if (ad.description_prefix) data.description_prefix = ad.description_prefix;
    if (ad.description_suffix) data.description_suffix = ad.description_suffix;
    if (ad.special_attributes && Object.keys(ad.special_attributes).length > 0) {
      // Strip category prefix from keys (e.g. "kleidung_herren.art_s" → "art_s")
      let attrs = Object.fromEntries(
        Object.entries(ad.special_attributes).map(([k, v]) => [k.includes('.') ? k.split('.').pop()! : k, String(v)]),
      );
      const catData = loadCatAttrsData();
      if (catData && ad.category) attrs = translateAttrValues(attrs, String(ad.category), catData);
      data.special_attributes = attrs;
    }
    if (ad.auto_price_reduction) {
      data.auto_price_reduction = ad.auto_price_reduction;
    }
    // Legacy field: only persisted if a non-null value is present (downloaded
    // legacy ads). New/edited ads strip it (migration to shipping_options).
    if (ad.shipping_costs != null) data.shipping_costs = ad.shipping_costs;
    if (ad.shipping_options && ad.shipping_options.length > 0) data.shipping_options = ad.shipping_options;
    if (ad.republication_interval != null) {
      data.republication_interval = ad.republication_interval;
    }

    completeAdCategory(data, loadCatAttrsData());
    fitAdToCategory(data, loadCatAttrsData());
    await writeAd(filePath, data);

    // Copy images from template dir to new ad dir
    if (templateSlug && (data.images as string[])?.length > 0) {
      const { existsSync, copyFileSync } = await import('fs');
      const tplImagesDir = path.join(getTemplatesDir(ws), `tpl_${templateSlug}`);
      if (existsSync(tplImagesDir)) {
        for (const imgName of data.images as string[]) {
          // Template images are flat files; anything with a path part could escape tplImagesDir/adDir.
          if (!isSafeFileName(imgName)) continue;
          const src = path.join(tplImagesDir, imgName);
          const dest = path.join(adDir, imgName);
          try {
            if (existsSync(src) && !existsSync(dest)) copyFileSync(src, dest);
          } catch { /* skip unreadable files */ }
        }
      }
    }

    // Imported app draft: copy its images over, then retire it (folder marker stays).
    if (appDraft) {
      copyAppDraftImages(appDraft.path, adDir, (data.images as string[] | undefined) ?? []);
      retireAppDraft(appDraft.path, toNFC(path.relative(ws, filePath)));
    }

    return NextResponse.json({
      message: 'Anzeige erstellt',
      file: toNFC(path.relative(ws, filePath)),
      data,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
