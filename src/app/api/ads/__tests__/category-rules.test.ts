import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { POST } from '../route';
import { PUT as putByFile } from '../by-file/[...filename]/route';
import { POST as postTemplate } from '@/app/api/templates/route';

const { currentUser } = vi.hoisted(() => ({ currentUser: { workspace: '' } }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace }),
}));

// 130/283/entlaufen: no price, no Versand, no „Direkt kaufen“; 130/138/aquarium: offers only; 231/286: Versand but no „Direkt kaufen“.
const ENTLAUFEN = '130/283/entlaufen';
const AQUARIUM = '130/138/aquarium';
const TICKETS = '231/286';
const FILE = 'ads/ad_x/ad_x.yaml';
let root: string;

const read = (rel = FILE) => yaml.load(fs.readFileSync(path.join(root, rel), 'utf-8')) as Record<string, unknown>;
const seed = (data: object, rel = FILE) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), yaml.dump(data), 'utf-8');
};
const putFile = (body: object) => putByFile(
  new NextRequest(`http://localhost/api/ads/by-file/${FILE}`, { method: 'PUT', body: JSON.stringify(body) }),
  { params: Promise.resolve({ filename: FILE.split('/') }) },
);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'category-rules-'));
  process.env.BOT_DIR = root;
  currentUser.workspace = root;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('PUT /api/ads/by-file keeps what the category forbids out of the file', () => {
  const base = { title: 'Katze', description: 'Eine Katze', active: true, type: 'OFFER', price: 20, price_type: 'FIXED', shipping_type: 'PICKUP' };

  it('no price and no Versand: NOT_APPLICABLE, no price, no package options', async () => {
    seed({ ...base, category: ENTLAUFEN });
    const res = await putFile({ category: ENTLAUFEN, price_type: 'FIXED', price: 20, shipping_type: 'SHIPPING', shipping_options: ['DHL_2'], sell_directly: true });
    expect(res.status).toBe(200);
    const ad = read();
    expect(ad).toMatchObject({ price_type: 'NOT_APPLICABLE', shipping_type: 'NOT_APPLICABLE', sell_directly: false });
    expect(ad).not.toHaveProperty('price');
    expect(ad).not.toHaveProperty('shipping_options');
  });

  it('no „Direkt kaufen“: sell_directly false, Versand stays', async () => {
    seed({ ...base, category: TICKETS, shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] });
    expect((await putFile({ sell_directly: true })).status).toBe(200);
    expect(read()).toMatchObject({ sell_directly: false, shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] });
  });

  it('offers only: a wanted ad becomes an offer', async () => {
    seed({ ...base, category: AQUARIUM });
    expect((await putFile({ type: 'WANTED' })).status).toBe(200);
    expect(read().type).toBe('OFFER');
  });

  it('a price reduction is switched off where there is no price', async () => {
    seed({ ...base, category: ENTLAUFEN, auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 5 } });
    expect((await putFile({ price_type: 'FIXED' })).status).toBe(200);
    expect(read().auto_price_reduction).toMatchObject({ enabled: false });
  });

  it('an update that touches none of those fields leaves the ad alone (the active toggle)', async () => {
    seed({ ...base, category: ENTLAUFEN, shipping_type: 'SHIPPING' });
    expect((await putFile({ title: 'Neuer Titel' })).status).toBe(200);
    expect(read()).toMatchObject({ title: 'Neuer Titel', price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING' });
  });

  it('a category with all of it keeps the values', async () => {
    seed({ ...base, category: '161/173/apple', shipping_type: 'SHIPPING' });
    expect((await putFile({ price_type: 'FIXED', price: 30, shipping_type: 'SHIPPING', shipping_options: ['DHL_2'], sell_directly: true })).status).toBe(200);
    expect(read()).toMatchObject({ price: 30, price_type: 'FIXED', shipping_type: 'SHIPPING', sell_directly: true });
  });
});

describe('POST /api/ads', () => {
  const create = (body: object) => POST(new NextRequest('http://localhost/api/ads', { method: 'POST', body: JSON.stringify(body) }));
  const form = {
    title: 'Katze entlaufen', description: 'Eine graue Katze ist entlaufen.', category: ENTLAUFEN, type: 'WANTED',
    price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING', shipping_options: ['DHL_2'], sell_directly: true,
    special_attributes: { art_s: 'entlaufen' }, images: [], active: true, republication_interval: 7,
  };

  it('stores a new ad without price, Versand, direct buy', async () => {
    const res = await create(form);
    expect(res.status).toBeLessThan(300);
    const ad = read('ads/ad_katze_entlaufen/ad_katze_entlaufen.yaml');
    expect(ad).toMatchObject({ price_type: 'NOT_APPLICABLE', shipping_type: 'NOT_APPLICABLE', sell_directly: false });
    expect(ad).not.toHaveProperty('price');
    expect(ad).not.toHaveProperty('shipping_options');
  });

  it('completes a parent category with its picker value', async () => {
    const res = await create({ ...form, category: '161/405', type: 'OFFER', special_attributes: { typ_s: 'smartwatches', condition_s: 'new', marke_s: 'apple', farbe_s: 'blau', versand_s: 'nein' }, shipping_type: 'PICKUP', shipping_options: undefined, sell_directly: false });
    expect(res.status).toBeLessThan(300);
    expect(read('ads/ad_katze_entlaufen/ad_katze_entlaufen.yaml').category).toBe('161/405/smartwatches');
  });

  it('an offer-only category stores an offer', async () => {
    const res = await create({ ...form, category: AQUARIUM, special_attributes: {}, shipping_type: 'PICKUP', shipping_options: undefined, sell_directly: false });
    expect(res.status).toBeLessThan(300);
    expect(read('ads/ad_katze_entlaufen/ad_katze_entlaufen.yaml').type).toBe('OFFER');
  });
});

describe('POST /api/templates', () => {
  it('applies the same rules to a template that carries a category', async () => {
    const res = await postTemplate(new NextRequest('http://localhost/api/templates', {
      method: 'POST',
      body: JSON.stringify({ name: 'Tier', ad_data: { category: ENTLAUFEN, price_type: 'FIXED', price: 20, shipping_type: 'SHIPPING', sell_directly: true } }),
    }));
    expect(res.status).toBe(200);
    const tpl = read('ads/templates/tpl_tier/tpl_tier.yaml');
    expect(tpl).toMatchObject({ price_type: 'NOT_APPLICABLE', shipping_type: 'NOT_APPLICABLE', sell_directly: false });
    expect(tpl).not.toHaveProperty('price');
  });
});
