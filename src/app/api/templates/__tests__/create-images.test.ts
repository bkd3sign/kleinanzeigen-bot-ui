import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';

const currentUser = { id: 'u', email: 'u@example.com', role: 'admin', display_name: 'U', workspace: '' };
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: vi.fn(async () => currentUser) }));
// No catalog: the category's required attributes are not part of what this test is about.
vi.mock('@/lib/ads/normalize-attributes', async (orig) => ({
  ...(await orig<typeof import('@/lib/ads/normalize-attributes')>()),
  loadCatAttrsData: () => null,
}));

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tpl-images-'));
  process.env.BOT_DIR = root;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

/** Source ad folder with the given image files (relative paths, subfolders allowed). */
function writeSourceAd(files: string[]): string {
  const adDir = path.join(currentUser.workspace, 'ads', 'ad_quelle');
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(adDir, file)), { recursive: true });
    fs.writeFileSync(path.join(adDir, file), file);
  }
  fs.writeFileSync(path.join(adDir, 'ad_quelle.yaml'), 'title: Quelle\n');
  return 'ads/ad_quelle/ad_quelle.yaml';
}

async function createTemplate(sourceFile: string, images: string[]) {
  const { POST } = await import('../route');
  const res = await POST(new NextRequest('http://localhost/api/templates', {
    method: 'POST',
    body: JSON.stringify({ name: 'Probe', ad_data: { title: 'Probe', _source_ad_file: sourceFile, images } }),
  }));
  return { status: res.status, body: await res.json() as { skipped_images?: string[] } };
}

const tplDir = () => path.join(currentUser.workspace, 'ads', 'templates', 'tpl_probe');
const tplImages = () => (yaml.load(fs.readFileSync(path.join(tplDir(), 'tpl_probe.yaml'), 'utf-8')) as { images: string[] }).images;

describe.each([
  ['single-user (workspace === BOT_DIR)', () => root],
  ['multi-user (workspace !== BOT_DIR)', () => path.join(root, 'users', 'a')],
])('POST /api/templates images — %s', (_label, workspace) => {
  beforeEach(() => { currentUser.workspace = workspace(); });

  it('copies images from subfolders flat into the template', async () => {
    const { status, body } = await createTemplate(writeSourceAd(['top.jpg', 'pics/sub.jpg']), ['*.jpg', 'pics/*.jpg']);
    expect(status).toBe(200);
    expect(fs.readdirSync(tplDir()).sort()).toEqual(['sub.jpg', 'top.jpg', 'tpl_probe.yaml']);
    expect(tplImages()).toEqual(['top.jpg', 'sub.jpg']);
    expect(body.skipped_images).toEqual([]);
  });

  it('reports a name clash instead of overwriting', async () => {
    const { body } = await createTemplate(writeSourceAd(['a/1.jpg', 'b/1.jpg']), ['a/*.jpg', 'b/*.jpg']);
    expect(fs.readFileSync(path.join(tplDir(), '1.jpg'), 'utf-8')).toBe('a/1.jpg');
    expect(tplImages()).toEqual(['1.jpg']);
    expect(body.skipped_images).toEqual(['b/1.jpg']);
  });

  it('reports an image that cannot be copied and still saves the template', async () => {
    const source = writeSourceAd(['top.jpg']);
    const blocked = path.join(currentUser.workspace, 'ads', 'ad_quelle', 'kaputt.jpg');
    fs.mkdirSync(blocked); // a directory with an image name: globbed, but copyFileSync fails
    const { status, body } = await createTemplate(source, ['*.jpg']);
    expect(status).toBe(200);
    expect(tplImages()).toEqual(['top.jpg']);
    expect(body.skipped_images).toEqual(['kaputt.jpg']);
  });

  it('does not follow a symlink out of the ad folder', async () => {
    const source = writeSourceAd(['top.jpg']);
    const outside = path.join(root, 'fremd.jpg');
    fs.writeFileSync(outside, 'secret');
    fs.symlinkSync(outside, path.join(currentUser.workspace, 'ads', 'ad_quelle', 'link.jpg'));
    const { body } = await createTemplate(source, ['*.jpg']);
    expect(fs.existsSync(path.join(tplDir(), 'link.jpg'))).toBe(false);
    expect(tplImages()).toEqual(['top.jpg']);
    expect(body.skipped_images).toEqual(['link.jpg']);
  });

  it('a new ad from the template gets every template image', async () => {
    await createTemplate(writeSourceAd(['top.jpg', 'pics/sub.jpg']), ['*.jpg', 'pics/*.jpg']);
    const { POST } = await import('@/app/api/ads/route');
    const res = await POST(new NextRequest('http://localhost/api/ads', {
      method: 'POST',
      body: JSON.stringify({
        type: 'OFFER', title: 'Aus der Vorlage erstellt', description: 'Gut erhalten, nur Abholung.', shipping_type: 'PICKUP',
        price: 20, price_type: 'FIXED', category: '161/173', images: tplImages(), _template_slug: 'probe',
        contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin',
      }),
    }));
    expect(res.status).toBe(200);
    const adDir = path.dirname(path.join(currentUser.workspace, (await res.json()).file));
    expect(fs.existsSync(path.join(adDir, 'top.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(adDir, 'sub.jpg'))).toBe(true);
  });
});
