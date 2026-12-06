// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  OFFLINE_DRAFTS_DIR,
  deleteOfflineDraft,
  getOfflineDraft,
  listOfflineDrafts,
  offlineDraftMetaSchema,
  putOfflineDraftImage,
  putOfflineDraftMeta,
  readOfflineDraftImage,
} from '../offline-drafts';
import { adDataFromDraftFields } from '../offline-draft-fields';

const ID = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const ID2 = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 1, 2, 3]);
const GIF = Buffer.from('GIF89a\u0001\u0002\u0003', 'binary');

const meta = (imageCount: number, title = 'Fahrrad') => ({
  createdAt: '2026-11-28T10:00:00.000Z',
  title,
  price: 80,
  priceType: 'NEGOTIABLE' as const,
  description: 'Gut erhalten',
  imageCount,
});

let ws: string;
beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-drafts-')); });
afterEach(() => { fs.rmSync(ws, { recursive: true, force: true }); });

describe('offline draft store', () => {
  it('repeated meta/image PUT with same id replaces, never duplicates', () => {
    putOfflineDraftMeta(ws, ID, meta(1, 'alt'));
    putOfflineDraftImage(ws, ID, 0, JPEG);
    putOfflineDraftMeta(ws, ID, meta(1, 'neu'));
    putOfflineDraftImage(ws, ID, 0, GIF); // other format replaces the jpg instead of sitting next to it
    putOfflineDraftImage(ws, ID, 0, GIF);

    const drafts = listOfflineDrafts(ws);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ id: ID, title: 'neu', complete: true, images: ['img-0.gif'] });
    expect(fs.readdirSync(path.join(ws, OFFLINE_DRAFTS_DIR, ID)).sort()).toEqual(['draft.json', 'img-0.gif']);
  });

  it('incomplete draft listed as complete: false', () => {
    putOfflineDraftMeta(ws, ID, meta(2));
    putOfflineDraftImage(ws, ID, 1, JPEG);
    expect(listOfflineDrafts(ws)[0]).toMatchObject({ complete: false, images: ['', 'img-1.jpg'] });
    putOfflineDraftImage(ws, ID, 0, JPEG);
    expect(listOfflineDrafts(ws)[0].complete).toBe(true);
  });

  it('a draft without photos is complete; photos without a draft.json are not listed', () => {
    putOfflineDraftMeta(ws, ID, meta(0));
    putOfflineDraftImage(ws, ID2, 0, JPEG);
    expect(listOfflineDrafts(ws).map((d) => [d.id, d.complete])).toEqual([[ID, true]]);
  });

  it('rejects non-UUID id', () => {
    for (const bad of ['../etc', 'abc', `${ID}/..`, '']) {
      expect(() => putOfflineDraftMeta(ws, bad, meta(0))).toThrow(/Ungültige Entwurfs-ID/);
      expect(() => putOfflineDraftImage(ws, bad, 0, JPEG)).toThrow(/Ungültige Entwurfs-ID/);
      expect(() => deleteOfflineDraft(ws, bad)).toThrow(/Ungültige Entwurfs-ID/);
    }
    expect(fs.existsSync(path.join(ws, OFFLINE_DRAFTS_DIR))).toBe(false);
  });

  it('rejects invalid image bytes and a bad index', () => {
    expect(() => putOfflineDraftImage(ws, ID, 0, Buffer.from('not an image at all'))).toThrow(/kein gültiges Bild/);
    expect(() => putOfflineDraftImage(ws, ID, -1, JPEG)).toThrow(/Bildindex/);
    expect(() => putOfflineDraftImage(ws, ID, 20, JPEG)).toThrow(/Bildindex/);
    expect(fs.existsSync(path.join(ws, OFFLINE_DRAFTS_DIR, ID))).toBe(false);
  });

  it('workspaces are isolated', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-drafts-other-'));
    try {
      putOfflineDraftMeta(ws, ID, meta(1));
      putOfflineDraftImage(ws, ID, 0, JPEG);
      expect(listOfflineDrafts(other)).toEqual([]);
      expect(readOfflineDraftImage(other, ID, 0)).toBeNull();
      expect(deleteOfflineDraft(other, ID)).toBe(false);
      expect(listOfflineDrafts(ws)).toHaveLength(1);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('reads an image with its mime type and deletes the whole folder', () => {
    putOfflineDraftMeta(ws, ID, meta(1));
    putOfflineDraftImage(ws, ID, 0, JPEG);
    expect(readOfflineDraftImage(ws, ID, 0)).toEqual({ buffer: JPEG, mime: 'image/jpeg' });
    expect(readOfflineDraftImage(ws, ID, 1)).toBeNull();
    expect(deleteOfflineDraft(ws, ID)).toBe(true);
    expect(fs.existsSync(path.join(ws, OFFLINE_DRAFTS_DIR, ID))).toBe(false);
    expect(deleteOfflineDraft(ws, ID)).toBe(false);
  });

  it('lists oldest first and ignores stray entries', () => {
    putOfflineDraftMeta(ws, ID, { ...meta(0), createdAt: '2026-11-28T12:00:00.000Z' });
    putOfflineDraftMeta(ws, ID2, { ...meta(0), createdAt: '2026-11-28T09:00:00.000Z' });
    fs.mkdirSync(path.join(ws, OFFLINE_DRAFTS_DIR, 'stray'));
    expect(listOfflineDrafts(ws).map((d) => d.id)).toEqual([ID2, ID]);
  });
});

describe('photo writes are atomic', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('a write that fails half way leaves no slot behind and keeps the previous photo', () => {
    putOfflineDraftMeta(ws, ID, meta(1));
    putOfflineDraftImage(ws, ID, 0, JPEG);
    const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, ...rest) => {
      real(file, Buffer.from(data as Buffer).subarray(0, 4), ...(rest as []));
      throw new Error('ENOSPC');
    });
    expect(() => putOfflineDraftImage(ws, ID, 0, Buffer.concat([JPEG, Buffer.alloc(100)]))).toThrow('ENOSPC');
    vi.restoreAllMocks();
    expect(fs.readdirSync(path.join(ws, OFFLINE_DRAFTS_DIR, ID)).sort()).toEqual(['draft.json', 'img-0.jpg']);
    expect(readOfflineDraftImage(ws, ID, 0)?.buffer).toEqual(JPEG);
  });

  it('a silently truncated write is not reported as a stored photo', () => {
    putOfflineDraftMeta(ws, ID, meta(1));
    const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, ...rest) => {
      real(file, Buffer.from(data as Buffer).subarray(0, 4), ...(rest as []));
    });
    expect(() => putOfflineDraftImage(ws, ID, 0, JPEG)).toThrow(/nicht vollständig/);
    vi.restoreAllMocks();
    expect(listOfflineDrafts(ws)[0]).toMatchObject({ complete: false, images: [''] });
    expect(fs.readdirSync(path.join(ws, OFFLINE_DRAFTS_DIR, ID))).toEqual(['draft.json']);
  });
});

describe('every ad field of a draft', () => {
  const full = {
    ...meta(0),
    type: 'WANTED' as const,
    category: '210/217/damen',
    special_attributes: { condition_s: 'ok', gang_i: '21' },
    shipping_type: 'SHIPPING' as const,
    shipping_options: ['DHL_5', 'Hermes_M'],
    sell_directly: true,
    republication_interval: 14,
    auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE' as const, amount: 5, min_price: 10, delay_reposts: 1, delay_days: 0, on_update: false },
    contact_name: 'Max',
    contact_zipcode: '10115',
    contact_location: 'Berlin',
    contact_street: 'Hauptstraße 1',
    contact_phone: '0301234',
    description_prefix: 'Hallo!',
    description_suffix: 'Gruß',
  };

  it('stores and lists them all', () => {
    putOfflineDraftMeta(ws, ID, full);
    expect(listOfflineDrafts(ws)[0]).toMatchObject({ id: ID, ...full, complete: true });
  });

  it('prefills the new-ad form with all of them', () => {
    putOfflineDraftMeta(ws, ID, full);
    expect(adDataFromDraftFields(getOfflineDraft(ws, ID)!)).toEqual({
      title: 'Fahrrad', description: 'Gut erhalten', price: 80, price_type: 'NEGOTIABLE',
      type: 'WANTED', category: '210/217/damen', special_attributes: { condition_s: 'ok', gang_i: '21' },
      shipping_type: 'SHIPPING', shipping_options: ['DHL_5', 'Hermes_M'], sell_directly: true, republication_interval: 14,
      auto_price_reduction: full.auto_price_reduction,
      contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin', contact_street: 'Hauptstraße 1', contact_phone: '0301234',
      description_prefix: 'Hallo!', description_suffix: 'Gruß',
    });
  });

  it('a draft file written before the full form still lists and prefills', () => {
    const dir = path.join(ws, OFFLINE_DRAFTS_DIR, ID);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'draft.json'), JSON.stringify({ id: ID, createdAt: '2026-11-28T10:00:00.000Z', title: 'Alt', price: 5, priceType: 'FIXED', description: 'x', imageCount: 0 }));
    expect(listOfflineDrafts(ws)[0]).toMatchObject({ title: 'Alt', complete: true });
    expect(adDataFromDraftFields(getOfflineDraft(ws, ID)!)).toEqual({ title: 'Alt', description: 'x', price: 5, price_type: 'FIXED' });
  });
});

describe('offlineDraftMetaSchema', () => {
  it('accepts the full upload body and the old one', () => {
    expect(offlineDraftMetaSchema.safeParse(meta(2)).success).toBe(true);
    expect(offlineDraftMetaSchema.safeParse({ ...meta(0), category: '1/2', shipping_type: 'PICKUP', special_attributes: { a: 'b' }, type: 'OFFER' }).success).toBe(true);
  });

  it('refuses invalid fields, whatever the device sends', () => {
    for (const bad of [
      { ...meta(0), type: 'BUY' },
      { ...meta(0), shipping_type: 'DHL_5' },
      { ...meta(0), special_attributes: { a: ['b'] } },
      { ...meta(0), shipping_options: [1] },
      { ...meta(0), sell_directly: 'yes' },
      { ...meta(0), republication_interval: -1 },
      { ...meta(0), auto_price_reduction: { strategy: 'FIXED' } },
      { ...meta(0), contact_phone: 'x'.repeat(101) },
      { ...meta(0), title: undefined },
    ]) expect(offlineDraftMetaSchema.safeParse(bad).success).toBe(false);
  });

  it('drops unknown fields so nothing else reaches draft.json', () => {
    const parsed = offlineDraftMetaSchema.parse({ ...meta(0), evil: 'x', images: ['../a'], complete: true, id: '../x' });
    putOfflineDraftMeta(ws, ID, parsed);
    const written = JSON.parse(fs.readFileSync(path.join(ws, OFFLINE_DRAFTS_DIR, ID, 'draft.json'), 'utf8'));
    expect(written).not.toHaveProperty('evil');
    expect(written).not.toHaveProperty('images');
    expect(written.id).toBe(ID);
  });
});
