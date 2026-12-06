import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { GET } from '../route';

const { currentUser } = vi.hoisted(() => ({ currentUser: { workspace: '' } }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace }),
}));

interface ListedTemplate { slug: string; catalog_issues?: { kind: string }[] }

let root: string;

const writeTemplate = (slug: string, data: Record<string, unknown>) => {
  const dir = path.join(root, 'ads', 'templates', `tpl_${slug}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `tpl_${slug}.yaml`), yaml.dump({ _template_name: slug, ...data }), 'utf-8');
};

const list = async (): Promise<Record<string, ListedTemplate>> => {
  const res = await GET(new NextRequest('http://localhost/api/templates'));
  const { templates } = await res.json() as { templates: ListedTemplate[] };
  return Object.fromEntries(templates.map((t) => [t.slug, t]));
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tpl-issues-'));
  process.env.BOT_DIR = root;
  currentUser.workspace = root;
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('GET /api/templates catalog issues', () => {
  it('template with a removed category shows Veraltet', async () => {
    writeTemplate('alt', { category: '999/999' });
    expect((await list()).alt.catalog_issues).toEqual([{ kind: 'category-missing' }]);
  });

  it('template without a required field has no issue: it is partial on purpose', async () => {
    writeTemplate('auto', { category: '210/216/bmw/3er', special_attributes: {} });
    expect((await list()).auto.catalog_issues).toEqual([]);
  });

  it('template with an attribute the category no longer has is outdated', async () => {
    writeTemplate('zubehoer', { category: '161/173/apple', special_attributes: { device_equipment_s: 'x' } });
    expect((await list()).zubehoer.catalog_issues).toContainEqual(expect.objectContaining({ kind: 'attribute-gone', key: 'device_equipment_s' }));
  });
});
