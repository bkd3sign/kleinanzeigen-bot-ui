import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { templateCreateSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { readAd, writeAd, fitAdToCategory } from '@/lib/yaml/ads';
import { getTemplatesDir, findTemplateFiles, slugFromName } from '@/lib/yaml/templates';
import { resolveImageMatches } from '@/lib/images/resolve';
import { toNFC } from '@/lib/images/normalize';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import { validatePathWithin } from '@/lib/security/validation';
import { catalogIssues } from '@/lib/ads/catalog-check';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import path from 'path';
import fs from 'fs';

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const catalog = loadCatAttrsData();
    const templates = [];
    for (const filePath of findTemplateFiles(user.workspace)) {
      const data = readAd(filePath);
      const slug = path.basename(filePath, '.yaml').replace(/^tpl_/, '');
      templates.push({
        slug,
        name: data._template_name ?? path.basename(filePath, '.yaml'),
        description: data._template_description ?? '',
        locked_fields: data._locked_fields ?? [],
        category: data.category ?? '',
        // Templates are partial on purpose: only what the catalog no longer knows, never an empty required field.
        catalog_issues: catalog ? catalogIssues(data, catalog, { template: true }) : undefined,
        file: toNFC(path.relative(user.workspace, filePath)),
      });
    }

    return NextResponse.json({ templates, total: templates.length });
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

    const body = await request.json().catch(() => ({}));
    const parsed = templateCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const { name, description, locked_fields, ad_data } = parsed.data;
    const slug = slugFromName(name);
    if (!slug) {
      return NextResponse.json({ detail: 'Ungültiger Vorlagenname' }, { status: 400 });
    }

    const templatesDir = getTemplatesDir(user.workspace);
    fs.mkdirSync(templatesDir, { recursive: true });

    // Dir-based template: ads/templates/tpl_{slug}/tpl_{slug}.yaml
    const tplDir = path.join(templatesDir, `tpl_${slug}`);
    const filePath = path.join(tplDir, `tpl_${slug}.yaml`);

    // Also check legacy flat path for conflict
    const legacyPath = path.join(templatesDir, `tpl_${slug}.yaml`);
    if (fs.existsSync(filePath) || fs.existsSync(legacyPath)) {
      return NextResponse.json(
        { detail: `Vorlage „${slug}“ gibt es bereits` },
        { status: 409 },
      );
    }

    // Resolve the source ad's images (globs, subfolders) to files inside its folder
    const sourceAdFile = ad_data._source_ad_file as string | undefined;
    let sourceAdDir = '';
    let sourceImages: string[] = [];
    if (sourceAdFile && Array.isArray(ad_data.images) && (ad_data.images as string[]).length > 0) {
      // _source_ad_file comes from the client: keep it inside the user's workspace (multi-user).
      const sourceAdPath = resolveExistingPath(validatePathWithin(path.join(user.workspace, sourceAdFile), user.workspace));
      if (sourceAdPath) {
        sourceAdDir = path.dirname(sourceAdPath);
        sourceImages = resolveImageMatches(sourceAdDir, ad_data.images as string[]);
      }
    }

    fs.mkdirSync(tplDir, { recursive: true });

    // Template images are flat files (a new ad copies only plain names from the template), so subfolders are
    // flattened. A second file with the same name, one that cannot be read or a symlink pointing out of the ad
    // folder is reported, never copied or overwritten.
    const realAdDir = sourceAdDir ? fs.realpathSync(sourceAdDir) : '';
    const copiedImages: string[] = [];
    const skippedImages: string[] = [];
    for (const src of sourceImages) {
      const fileName = toNFC(path.basename(src));
      const dest = path.join(tplDir, fileName);
      let copied = false;
      if (!fs.existsSync(dest)) {
        try {
          const rel = path.relative(realAdDir, fs.realpathSync(src));
          if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
            fs.copyFileSync(src, dest);
            copied = true;
          }
        } catch { /* unreadable source: reported below */ }
      }
      if (copied) copiedImages.push(fileName);
      else skippedImages.push(toNFC(path.relative(sourceAdDir, src)));
    }

    const data: Record<string, unknown> = {
      _template_name: name,
      _template_description: description,
      _locked_fields: locked_fields,
      ...ad_data,
      // Store the copied file names, not globs
      images: copiedImages,
    };
    fitAdToCategory(data, loadCatAttrsData());
    writeAd(filePath, data);

    return NextResponse.json({
      message: 'Vorlage erstellt',
      skipped_images: skippedImages,
      slug,
      file: toNFC(path.relative(user.workspace, filePath)),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
