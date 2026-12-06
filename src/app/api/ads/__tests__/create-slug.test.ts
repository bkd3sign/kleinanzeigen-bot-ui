import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { NextRequest } from 'next/server';

let root: string;
const currentUser = { id: 'u', workspace: '' };

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: vi.fn(async () => currentUser) }));
// No catalog: the category's required attributes are not part of what this test is about.
vi.mock('@/lib/ads/normalize-attributes', async (orig) => ({
  ...(await orig<typeof import('@/lib/ads/normalize-attributes')>()),
  loadCatAttrsData: () => null,
}));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'adcreate-test-'));
  process.env.BOT_DIR = root;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

async function create(title: string) {
  const { POST } = await import('../route');
  return POST(new NextRequest('http://localhost/api/ads', {
    method: 'POST',
    body: JSON.stringify({
      type: 'OFFER', title, description: 'Gut erhalten, nur Abholung.', shipping_type: 'PICKUP',
      price: 20, price_type: 'FIXED', category: '161/173',
      contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin',
    }),
  }));
}

describe.each([
  ['single-user (workspace === BOT_DIR)', () => root],
  ['multi-user (workspace !== BOT_DIR)', () => path.join(root, 'users', 'a')],
])('POST /api/ads — folder name — %s', (_label, workspace) => {
  it('keeps umlauts readable in the folder name', async () => {
    currentUser.workspace = workspace();
    const res = await create('Ölgemälde im Goldrahmen');
    expect(res.status).toBe(200);
    expect((await res.json()).file).toBe('ads/ad_oelgemaelde_im_goldrahmen/ad_oelgemaelde_im_goldrahmen.yaml');
  });

  it('creates a second ad with the same title instead of answering 409', async () => {
    currentUser.workspace = workspace();
    const first = await create('Kinderfahrrad 20 Zoll');
    const second = await create('Kinderfahrrad 20 Zoll');
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await first.json()).file).toBe('ads/ad_kinderfahrrad_20_zoll/ad_kinderfahrrad_20_zoll.yaml');
    expect((await second.json()).file).toBe('ads/ad_kinderfahrrad_20_zoll_2/ad_kinderfahrrad_20_zoll_2.yaml');
  });

  it('a title without Latin letters no longer ends up as ad_.yaml', async () => {
    currentUser.workspace = workspace();
    const res = await create('Детский велосипед синий');
    expect(res.status).toBe(200);
    expect((await res.json()).file).toBe('ads/ad_anzeige/ad_anzeige.yaml');
  });
});
