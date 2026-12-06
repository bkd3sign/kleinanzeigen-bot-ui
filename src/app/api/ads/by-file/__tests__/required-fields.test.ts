import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { PUT } from '../[...filename]/route';

const { currentUser } = vi.hoisted(() => ({ currentUser: { workspace: '' } }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace }),
}));

const FILE = 'ads/ad_flat/ad_flat.yaml';
let root: string;

const put = (body: object) => PUT(
  new NextRequest(`http://localhost/api/ads/by-file/${FILE}`, { method: 'PUT', body: JSON.stringify(body) }),
  { params: Promise.resolve({ filename: FILE.split('/') }) },
);
const stored = () => yaml.load(fs.readFileSync(path.join(root, FILE), 'utf-8')) as Record<string, unknown>;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'required-fields-'));
  process.env.BOT_DIR = root;
  currentUser.workspace = root;
  fs.mkdirSync(path.dirname(path.join(root, FILE)), { recursive: true });
  // An older ad: category with required fields, none of them filled.
  fs.writeFileSync(path.join(root, FILE), yaml.dump({
    title: 'Wohnung', active: true, category: '195/196', price: 100, price_type: 'FIXED', shipping_type: 'PICKUP', special_attributes: {},
  }), 'utf-8');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('PUT /api/ads/by-file required attributes', () => {
  it('api rejects attribute save without required field with 422', async () => {
    const res = await put({ category: '195/196', special_attributes: { qm_d: '65' } });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ detail: 'Pflichtfeld fehlt: Zimmer' });
    expect(stored().special_attributes).toEqual({});
  });

  it('saves the attributes once every required field is filled', async () => {
    const res = await put({ category: '195/196', special_attributes: { qm_d: '65', zimmer_d: '2' } });
    expect(res.status).toBe(200);
    expect(stored().special_attributes).toEqual({ qm_d: '65', zimmer_d: '2' });
  });

  it('price bulk edit on an ad missing a required field passes', async () => {
    const res = await put({ price: 90, shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] });
    expect(res.status).toBe(200);
    expect(stored().price).toBe(90);
  });

  it('an editor save of an older incomplete ad with only the price changed saves', async () => {
    const res = await put({ category: '195/196', special_attributes: {}, price: 95, shipping_type: 'PICKUP' });
    expect(res.status).toBe(200);
    expect(stored().price).toBe(95);
  });

  it('changing one attribute of that ad is blocked until the required fields are filled', async () => {
    const res = await put({ category: '195/196', special_attributes: { qm_d: '65' }, price: 95 });
    expect(res.status).toBe(422);
    expect(stored().price).toBe(100);
  });

  it('an older ad with an orphan attribute and an empty required field: changing only the price saves and drops the orphan', async () => {
    fs.writeFileSync(path.join(root, FILE), yaml.dump({
      title: 'Wohnung', active: true, category: '195/196', price: 100, price_type: 'FIXED', shipping_type: 'PICKUP', special_attributes: { device_equipment_s: 'x' },
    }), 'utf-8');
    const res = await put({ category: '195/196', special_attributes: {}, price: 95, shipping_type: 'PICKUP' });
    expect(res.status).toBe(200);
    expect(stored().price).toBe(95);
    expect(stored().special_attributes).toEqual({});
  });
});
