import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { templateUpdateSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { readAd, writeAd, fitAdToCategory } from '@/lib/yaml/ads';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { getTemplatesDir, findTemplateFile } from '@/lib/yaml/templates';
import path from 'path';
import fs from 'fs';

interface RouteContext {
  params: Promise<{ slug: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { slug } = await context.params;
    const templatesDir = getTemplatesDir(user.workspace);
    const filePath = findTemplateFile(templatesDir, slug);

    if (!filePath) {
      return NextResponse.json({ detail: `Vorlage „${slug}“ nicht gefunden` }, { status: 404 });
    }

    const data = readAd(filePath);
    const adData: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      if (!k.startsWith('_')) adData[k] = v;
    }

    return NextResponse.json({
      slug,
      name: data._template_name ?? slug,
      description: data._template_description ?? '',
      locked_fields: data._locked_fields ?? [],
      source_ad_file: data._source_ad_file ?? null,
      ad_data: adData,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { slug } = await context.params;
    const templatesDir = getTemplatesDir(user.workspace);
    const filePath = findTemplateFile(templatesDir, slug);

    if (!filePath) {
      return NextResponse.json({ detail: `Vorlage „${slug}“ nicht gefunden` }, { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = templateUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const updates = parsed.data;
    const data = readAd(filePath);

    if (updates.name !== undefined) {
      data._template_name = updates.name;
    }
    if (updates.description !== undefined) {
      data._template_description = updates.description;
    }
    if (updates.locked_fields !== undefined) {
      data._locked_fields = updates.locked_fields;
    }
    if (updates.ad_data !== undefined) {
      // Remove old non-meta keys, then merge new ad_data
      for (const k of Object.keys(data)) {
        if (!k.startsWith('_')) delete data[k];
      }
      Object.assign(data, updates.ad_data);
    }

    if (updates.ad_data !== undefined) fitAdToCategory(data, loadCatAttrsData());
    writeAd(filePath, data);

    return NextResponse.json({ message: 'Vorlage aktualisiert', slug });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { slug } = await context.params;
    const templatesDir = getTemplatesDir(user.workspace);
    const filePath = findTemplateFile(templatesDir, slug);

    if (!filePath) {
      return NextResponse.json({ detail: `Vorlage „${slug}“ nicht gefunden` }, { status: 404 });
    }

    // Dir-based template: remove entire directory (includes images)
    const tplDir = path.join(templatesDir, `tpl_${slug}`);
    if (fs.existsSync(tplDir) && fs.statSync(tplDir).isDirectory()) {
      fs.rmSync(tplDir, { recursive: true, force: true });
    } else {
      fs.unlinkSync(filePath);
    }

    return NextResponse.json({ message: 'Vorlage gelöscht', slug });
  } catch (error) {
    return handleApiError(error);
  }
}
