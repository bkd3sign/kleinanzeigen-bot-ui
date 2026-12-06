// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  DRAFT_SYNC_TAG,
  UPLOAD_DRAFTS_MESSAGE,
  countDrafts,
  deleteDraft,
  draftBytes,
  DRAFTS_CHANGED_EVENT,
  listDrafts,
  requestDraftSync,
  saveDraft,
  uploadDraftsNow,
  DRAFT_DB,
  DRAFT_DB_VERSION,
  DRAFT_STORE,
  type DraftInput,
} from '../draft-store';
import { draftUploadToast, OFFLINE_MESSAGE } from '../draft-upload-toast';

const input = (overrides: Partial<DraftInput> = {}): DraftInput => ({
  ownerId: 'u1',
  title: 'Fahrrad',
  price: 80,
  priceType: 'NEGOTIABLE',
  description: 'Gut erhalten',
  images: [],
  ...overrides,
});

beforeEach(() => {
  // A fresh database per test; only Date is faked (fake-indexeddb runs on real timers).
  globalThis.indexedDB = new IDBFactory();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('draft store', () => {
  it('save and list round-trip incl. image blobs', async () => {
    const saved = await saveDraft(input({ images: [new Blob(['aaa'], { type: 'image/jpeg' }), new Blob(['bbbb'], { type: 'image/jpeg' })] }));
    expect(saved.state).toBe('pending');

    const [read] = await listDrafts('u1');
    expect(read).toMatchObject({ id: saved.id, title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: 'Gut erhalten', state: 'pending' });
    expect(read.images).toHaveLength(2);
    expect(read.images[0].type).toBe('image/jpeg');
    expect(await read.images[0].text()).toBe('aaa');
    expect(await read.images[1].text()).toBe('bbbb');
    expect(draftBytes(read.images)).toBe(7);
  });

  it('lists only drafts of the last user', async () => {
    await saveDraft(input({ title: 'mine', ownerId: 'u1' }));
    await saveDraft(input({ title: 'theirs', ownerId: 'u2' }));
    expect((await listDrafts('u1')).map((d) => d.title)).toEqual(['mine']);
    expect((await listDrafts('u2')).map((d) => d.title)).toEqual(['theirs']);
    expect(await listDrafts('nobody')).toEqual([]);
    expect(await countDrafts('u1')).toBe(1);
  });

  it('update keeps id and createdAt', async () => {
    const first = await saveDraft(input());
    vi.setSystemTime(new Date('2026-11-28T10:00:05Z'));
    const second = await saveDraft(input({ id: first.id, title: 'Fahrrad, rot' }));
    expect(second.id).toBe(first.id);
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt > first.updatedAt).toBe(true);
    const all = await listDrafts('u1');
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe('Fahrrad, rot');
  });

  it('delete removes draft', async () => {
    const a = await saveDraft(input({ title: 'a' }));
    await saveDraft(input({ title: 'b' }));
    await deleteDraft(a.id);
    expect((await listDrafts('u1')).map((d) => d.title)).toEqual(['b']);
    await expect(deleteDraft('missing')).resolves.toBeUndefined();
  });

  it('lists the oldest draft first', async () => {
    await saveDraft(input({ title: 'first' }));
    vi.setSystemTime(new Date('2026-11-28T10:00:05Z'));
    await saveDraft(input({ title: 'second' }));
    expect((await listDrafts('u1')).map((d) => d.title)).toEqual(['first', 'second']);
  });
});

describe('requestDraftSync', () => {
  it('registers background sync when the browser has it', async () => {
    const register = vi.fn(async () => undefined);
    const postMessage = vi.fn();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ sync: { register }, active: { postMessage } }) } });
    await requestDraftSync();
    expect(register).toHaveBeenCalledWith(DRAFT_SYNC_TAG);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('posts UPLOAD_DRAFTS to the worker without background sync', async () => {
    const postMessage = vi.fn();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage } }) } });
    await requestDraftSync();
    expect(postMessage).toHaveBeenCalledWith({ type: UPLOAD_DRAFTS_MESSAGE });
  });

  it('never throws: refused sync, no registration, no worker support', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ sync: { register: async () => { throw new Error('denied'); } } }) } });
    await expect(requestDraftSync()).resolves.toBeUndefined();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => undefined } });
    await expect(requestDraftSync()).resolves.toBeUndefined();
    vi.stubGlobal('navigator', {});
    await expect(requestDraftSync()).resolves.toBeUndefined();
  });
});

describe('uploadDraftsNow', () => {
  it('is unavailable without a controlling worker', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => undefined } });
    expect(await uploadDraftsNow()).toEqual({ uploaded: 0, failed: 0, unavailable: true });
    vi.stubGlobal('navigator', {});
    expect(await uploadDraftsNow()).toEqual({ uploaded: 0, failed: 0, unavailable: true });
  });

  it('resolves with the worker reply on the message port', async () => {
    const postMessage = vi.fn((message: { type: string }, ports: MessagePort[]) => {
      expect(message.type).toBe(UPLOAD_DRAFTS_MESSAGE);
      ports[0].postMessage({ uploaded: 2, failed: 1 });
    });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage } }) } });
    expect(await uploadDraftsNow()).toEqual({ uploaded: 2, failed: 1 });
  });

  it('passes needsLogin through and the toast asks to sign in, not "nothing to upload"', async () => {
    const postMessage = vi.fn((_message: { type: string }, ports: MessagePort[]) => {
      ports[0].postMessage({ uploaded: 0, failed: 0, needsLogin: true });
    });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage } }) } });
    const result = await uploadDraftsNow();
    expect(result).toEqual({ uploaded: 0, failed: 0, needsLogin: true });
    expect(draftUploadToast(result)).toEqual({ type: 'info', message: 'Zum Hochladen der Offline-Entwürfe bitte anmelden' });
  });

  it('passes offline through, the toast says the drafts stay on the device', async () => {
    const postMessage = vi.fn((_message: { type: string }, ports: MessagePort[]) => {
      ports[0].postMessage({ uploaded: 0, failed: 0, offline: true });
    });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage } }) } });
    const result = await uploadDraftsNow();
    expect(result).toEqual({ uploaded: 0, failed: 0, offline: true });
    expect(draftUploadToast(result)).toEqual({ type: 'info', message: OFFLINE_MESSAGE });
    expect(OFFLINE_MESSAGE).toContain('Keine Verbindung');
  });

  it('announces every finished pass so the device count is recounted', async () => {
    const events = new EventTarget();
    vi.stubGlobal('window', events);
    const seen = vi.fn();
    events.addEventListener(DRAFTS_CHANGED_EVENT, seen);
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage: (_m: unknown, ports: MessagePort[]) => ports[0].postMessage({ uploaded: 1, failed: 0 }) } }) } });
    await uploadDraftsNow();
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe('draft ids', () => {
  it('falls back to a valid UUID v4 without crypto.randomUUID', async () => {
    let seed = 1;
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = (seed += 37) & 0xff; return a; } });
    const a = await saveDraft(input());
    const b = await saveDraft(input());
    for (const id of [a.id, b.id]) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a.id).not.toBe(b.id);
  });
});

describe('every ad field is stored', () => {
  it('round-trips the full field set', async () => {
    const fields = {
      type: 'WANTED' as const,
      category: '210/217/damen',
      special_attributes: { condition_s: 'ok' },
      shipping_type: 'SHIPPING' as const,
      shipping_options: ['DHL_5'],
      sell_directly: true,
      republication_interval: 14,
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 5, min_price: 10, delay_reposts: 0, delay_days: 0, on_update: false },
      contact_name: 'Max',
      contact_zipcode: '10115',
      contact_location: 'Berlin',
      contact_street: 'Hauptstraße 1',
      contact_phone: '0301234',
      description_prefix: 'Hallo',
      description_suffix: 'Gruß',
    };
    await saveDraft(input(fields));
    const [read] = await listDrafts('u1');
    expect(read).toMatchObject({ ...fields, title: 'Fahrrad' });
  });

  it('saving again replaces the fields instead of merging them with the old record', async () => {
    const first = await saveDraft(input({ category: '1/2', contact_name: 'Max' }));
    await saveDraft(input({ id: first.id, title: 'neu' }));
    const [read] = await listDrafts('u1');
    expect(read).toMatchObject({ title: 'neu' });
    expect(read.category).toBeUndefined();
    expect(read.contact_name).toBeUndefined();
  });
});

describe('drafts written before the full form (database stays at v1)', () => {
  const LEGACY = {
    id: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f', ownerId: 'u1', createdAt: '2026-11-28T09:00:00.000Z', updatedAt: '2026-11-28T09:00:00.000Z',
    title: 'Alt', price: 80, priceType: 'NEGOTIABLE', description: 'Offline geschrieben', images: [new Blob(['aaa'], { type: 'image/jpeg' })],
    uploadedImages: [0], state: 'failed', error: 'HTTP 500',
  };

  /** A device that still holds the database of the title/price/description-only form. */
  async function seedV1(records: unknown[]): Promise<void> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DRAFT_DB, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(DRAFT_STORE, { keyPath: 'id' }); };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readwrite');
      for (const record of records) tx.objectStore(DRAFT_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  it('keeps every old draft readable as it is', async () => {
    await seedV1([LEGACY, { ...LEGACY, id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', title: 'Zweites', state: 'pending', error: undefined }]);
    const drafts = await listDrafts('u1');
    expect(drafts.map((d) => d.title)).toEqual(['Alt', 'Zweites']);
    const [first] = drafts;
    expect(first).toMatchObject({ price: 80, priceType: 'NEGOTIABLE', description: 'Offline geschrieben', state: 'failed', error: 'HTTP 500' });
    expect(first.category).toBeUndefined();
    expect(await first.images[0].text()).toBe('aaa');
  });

  it('an old draft can be saved again with the new fields (the dead field goes with the new record)', async () => {
    await seedV1([LEGACY]);
    await saveDraft(input({ id: LEGACY.id, title: 'Alt, jetzt mit Kategorie', category: '1/2' }));
    const [read] = await listDrafts('u1');
    expect(read).toMatchObject({ id: LEGACY.id, title: 'Alt, jetzt mit Kategorie', category: '1/2', createdAt: LEGACY.createdAt });
    expect(read).not.toHaveProperty('uploadedImages');
  });

  it('the layout stays at version 1', () => {
    expect(DRAFT_DB_VERSION).toBe(1);
  });
});
