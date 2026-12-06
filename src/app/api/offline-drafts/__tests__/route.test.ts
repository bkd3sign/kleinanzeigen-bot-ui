// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { MAX_UPLOAD_SIZE } from '@/lib/images/upload';
import { putOfflineDraftImage, putOfflineDraftMeta } from '@/lib/ads/offline-drafts';

const ID = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
let workspace: string;
let otherWorkspace: string;
let signedIn: { id: string; workspace: string } | null;

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: vi.fn(async () => signedIn),
}));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 1, 2, 3]);
const meta = (imageCount = 1) => ({ createdAt: '2026-11-28T10:00:00.000Z', title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE' as const, description: 'Gut', imageCount });

type NextInit = ConstructorParameters<typeof NextRequest>[1];
const req = (url: string, init?: NextInit) => new NextRequest(`http://localhost${url}`, init);
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const putJson = (url: string, body: unknown) => req(url, { method: 'PUT', body: JSON.stringify(body) });
const putImage = (n: number, data: Buffer) => req(`/api/offline-drafts/${ID}/images/${n}`, { method: 'PUT', body: new Uint8Array(data) });

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-api-'));
  otherWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-api-other-'));
  signedIn = { id: 'u1', workspace };
});
afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(otherWorkspace, { recursive: true, force: true });
});

describe('offline draft routes', () => {
  it('401 without user', async () => {
    signedIn = null;
    const list = await import('../route');
    const one = await import('../[id]/route');
    const image = await import('../[id]/images/[n]/route');
    expect((await list.GET(req('/api/offline-drafts'))).status).toBe(401);
    expect((await one.PUT(putJson(`/api/offline-drafts/${ID}`, meta()), ctx({ id: ID }))).status).toBe(401);
    expect((await one.POST(req(`/api/offline-drafts/${ID}`, { method: 'POST' }), ctx({ id: ID }))).status).toBe(401);
    expect((await one.DELETE(req(`/api/offline-drafts/${ID}`, { method: 'DELETE' }), ctx({ id: ID }))).status).toBe(401);
    expect((await image.PUT(putImage(0, JPEG), ctx({ id: ID, n: '0' }))).status).toBe(401);
    expect((await image.GET(req(`/api/offline-drafts/${ID}/images/0`), ctx({ id: ID, n: '0' }))).status).toBe(401);
  });

  it('400 on invalid meta', async () => {
    const { PUT } = await import('../[id]/route');
    for (const bad of [{}, { ...meta(), priceType: 'WHATEVER' }, { ...meta(), imageCount: 99 }, { ...meta(), price: -1 }]) {
      expect((await PUT(putJson(`/api/offline-drafts/${ID}`, bad), ctx({ id: ID }))).status).toBe(400);
    }
    expect((await PUT(req(`/api/offline-drafts/${ID}`, { method: 'PUT', body: 'nope' }), ctx({ id: ID }))).status).toBe(400);
    expect((await PUT(putJson('/api/offline-drafts/not-a-uuid', meta()), ctx({ id: 'not-a-uuid' }))).status).toBe(400);
  });

  it('PUT meta, PUT image, GET lists it complete, POST takes it over, DELETE removes it', async () => {
    const one = await import('../[id]/route');
    const image = await import('../[id]/images/[n]/route');
    const list = await import('../route');
    const first = await one.PUT(putJson(`/api/offline-drafts/${ID}`, meta()), ctx({ id: ID }));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ id: ID, images: [''] }); // slot 0 still missing

    // Not complete yet: listed with complete:false and not adoptable, unless the take-over asks for the photos that are there.
    expect((await (await list.GET(req('/api/offline-drafts'))).json()).drafts[0].complete).toBe(false);
    expect((await one.POST(req(`/api/offline-drafts/${ID}`, { method: 'POST' }), ctx({ id: ID }))).status).toBe(409);
    const partial = await one.POST(req(`/api/offline-drafts/${ID}?partial=1`, { method: 'POST' }), ctx({ id: ID }));
    expect(partial.status).toBe(200);
    expect((await partial.json()).imageUrls).toEqual([]);

    expect((await image.PUT(putImage(0, JPEG), ctx({ id: ID, n: '0' }))).status).toBe(200);
    expect((await (await list.GET(req('/api/offline-drafts'))).json()).drafts[0]).toMatchObject({ id: ID, complete: true, images: ['img-0.jpg'] });

    const taken = await one.POST(req(`/api/offline-drafts/${ID}`, { method: 'POST' }), ctx({ id: ID }));
    expect(await taken.json()).toEqual({
      ad_data: { title: 'Fahrrad', description: 'Gut', price: 80, price_type: 'NEGOTIABLE' },
      imageUrls: [`/api/offline-drafts/${ID}/images/0`],
    });

    const got = await image.GET(req(`/api/offline-drafts/${ID}/images/0`), ctx({ id: ID, n: '0' }));
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await got.arrayBuffer())).toEqual(JPEG);

    expect((await one.DELETE(req(`/api/offline-drafts/${ID}`, { method: 'DELETE' }), ctx({ id: ID }))).status).toBe(200);
    expect((await one.DELETE(req(`/api/offline-drafts/${ID}`, { method: 'DELETE' }), ctx({ id: ID }))).status).toBe(404);
  });

  it('GET lists only own workspace', async () => {
    putOfflineDraftMeta(otherWorkspace, ID, meta(0));
    const { GET } = await import('../route');
    expect((await (await GET(req('/api/offline-drafts'))).json()).drafts).toEqual([]);
  });

  it("image route 404 for other workspace's draft", async () => {
    putOfflineDraftMeta(otherWorkspace, ID, meta(1));
    putOfflineDraftImage(otherWorkspace, ID, 0, JPEG);
    const image = await import('../[id]/images/[n]/route');
    const one = await import('../[id]/route');
    expect((await image.GET(req(`/api/offline-drafts/${ID}/images/0`), ctx({ id: ID, n: '0' }))).status).toBe(404);
    expect((await one.POST(req(`/api/offline-drafts/${ID}`, { method: 'POST' }), ctx({ id: ID }))).status).toBe(404);
    expect((await one.DELETE(req(`/api/offline-drafts/${ID}`, { method: 'DELETE' }), ctx({ id: ID }))).status).toBe(404);
  });

  it('image over MAX_UPLOAD_SIZE → 413 for that image only', async () => {
    const image = await import('../[id]/images/[n]/route');
    const huge = Buffer.concat([JPEG, Buffer.alloc(MAX_UPLOAD_SIZE)]);
    expect((await image.PUT(putImage(0, huge), ctx({ id: ID, n: '0' }))).status).toBe(413);
    expect((await image.PUT(putImage(1, JPEG), ctx({ id: ID, n: '1' }))).status).toBe(200);
    expect(fs.existsSync(path.join(workspace, '.offline-drafts', ID, 'img-0.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(workspace, '.offline-drafts', ID, 'img-1.jpg'))).toBe(true);
  });

  it('image route rejects bad bytes and bad indexes with 400', async () => {
    const image = await import('../[id]/images/[n]/route');
    expect((await image.PUT(putImage(0, Buffer.from('plain text file')), ctx({ id: ID, n: '0' }))).status).toBe(400);
    expect((await image.PUT(putImage(0, JPEG), ctx({ id: ID, n: 'x' }))).status).toBe(400);
    expect((await image.PUT(putImage(0, JPEG), ctx({ id: ID, n: '99' }))).status).toBe(400);
  });
});

describe('offline draft routes: every ad field', () => {
  const full = {
    ...meta(0),
    type: 'OFFER',
    category: '210/217/damen',
    special_attributes: { condition_s: 'ok' },
    shipping_type: 'SHIPPING',
    shipping_options: ['DHL_5'],
    sell_directly: true,
    republication_interval: 14,
    auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 5, min_price: 10, delay_reposts: 0, delay_days: 0, on_update: false },
    contact_name: 'Max',
    contact_zipcode: '10115',
    contact_location: 'Berlin',
    contact_street: 'Hauptstraße 1',
    contact_phone: '0301234',
    description_prefix: 'Hallo!',
    description_suffix: 'Gruß',
  };

  it('PUT stores them and POST hands all of them to the new-ad form', async () => {
    const one = await import('../[id]/route');
    expect((await one.PUT(putJson(`/api/offline-drafts/${ID}`, full), ctx({ id: ID }))).status).toBe(200);
    const taken = await (await one.POST(req(`/api/offline-drafts/${ID}`, { method: 'POST' }), ctx({ id: ID }))).json();
    expect(taken.ad_data).toEqual({
      title: 'Fahrrad', description: 'Gut', price: 80, price_type: 'NEGOTIABLE',
      type: 'OFFER', category: '210/217/damen', special_attributes: { condition_s: 'ok' },
      shipping_type: 'SHIPPING', shipping_options: ['DHL_5'], sell_directly: true, republication_interval: 14,
      auto_price_reduction: full.auto_price_reduction,
      contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin', contact_street: 'Hauptstraße 1', contact_phone: '0301234',
      description_prefix: 'Hallo!', description_suffix: 'Gruß',
    });
  });

  it('400 on an invalid field, nothing is written', async () => {
    const { PUT } = await import('../[id]/route');
    for (const bad of [{ ...full, type: 'BUY' }, { ...full, shipping_type: 'DHL_5' }, { ...full, special_attributes: { a: 1 } }, { ...full, auto_price_reduction: { enabled: 'yes' } }]) {
      expect((await PUT(putJson(`/api/offline-drafts/${ID}`, bad), ctx({ id: ID }))).status).toBe(400);
    }
    expect(fs.existsSync(path.join(workspace, '.offline-drafts', ID))).toBe(false);
  });

  it('unknown fields are ignored, not stored', async () => {
    const { PUT } = await import('../[id]/route');
    expect((await PUT(putJson(`/api/offline-drafts/${ID}`, { ...meta(0), evil: '<script>', images: ['../x'] }), ctx({ id: ID }))).status).toBe(200);
    const written = JSON.parse(fs.readFileSync(path.join(workspace, '.offline-drafts', ID, 'draft.json'), 'utf8'));
    expect(written).not.toHaveProperty('evil');
    expect(written).not.toHaveProperty('images');
  });

  it('PUT of another workspace\'s user never touches this workspace', async () => {
    signedIn = { id: 'u2', workspace: otherWorkspace };
    const { PUT } = await import('../[id]/route');
    expect((await PUT(putJson(`/api/offline-drafts/${ID}`, full), ctx({ id: ID }))).status).toBe(200);
    expect(fs.existsSync(path.join(workspace, '.offline-drafts'))).toBe(false);
    expect(fs.existsSync(path.join(otherWorkspace, '.offline-drafts', ID, 'draft.json'))).toBe(true);
  });
});
