import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AdCreateInput } from '@/validation/schemas';

const mocks = vi.hoisted(() => ({ saveDraft: vi.fn(), requestDraftSync: vi.fn(), hasRoomFor: vi.fn() }));

vi.mock('@/lib/pwa/draft-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pwa/draft-store')>()),
  saveDraft: mocks.saveDraft,
  requestDraftSync: mocks.requestDraftSync,
}));
vi.mock('@/lib/pwa/storage', () => ({ hasRoomFor: mocks.hasRoomFor }));

import { rescueAdAsOfflineDraft } from '../offline-rescue';

const ad = {
  type: 'OFFER', title: ' Fahrrad Herren ', description: 'Gut erhalten', price: 80, price_type: 'FIXED', category: '210/217/damen',
  special_attributes: { art_s: 'city' }, shipping_type: 'SHIPPING', shipping_options: ['DHL_5'], sell_directly: false,
  contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin', contact_street: '', contact_phone: '',
  republication_interval: 7, description_prefix: '', description_suffix: '', images: [], active: true,
} as unknown as AdCreateInput;

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: false });
  mocks.saveDraft.mockReset();
  mocks.saveDraft.mockResolvedValue({});
  mocks.requestDraftSync.mockReset();
  mocks.hasRoomFor.mockReset();
  mocks.hasRoomFor.mockResolvedValue(true);
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('rescueAdAsOfflineDraft', () => {
  it('does nothing while online', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    expect(await rescueAdAsOfflineDraft('u1', ad, [])).toEqual({ saved: false });
    expect(mocks.saveDraft).not.toHaveBeenCalled();
  });

  it('saves every ad field (the offline form\'s mapping) with the pending photos, then empties the pending list', async () => {
    const files = [new File(['x'], 'a.jpg', { type: 'image/jpeg' })];
    let saved: Record<string, unknown> | null = null;
    // The pending list is emptied after the save; keep what the store received at call time.
    mocks.saveDraft.mockImplementation(async (input: { images: Blob[] }) => { saved = { ...input, images: [...input.images] }; return {}; });
    expect(await rescueAdAsOfflineDraft('u1', ad, files)).toEqual({ saved: true });
    expect(saved).toEqual({
      ownerId: 'u1', type: 'OFFER', title: 'Fahrrad Herren', description: 'Gut erhalten', price: 80, priceType: 'FIXED', category: '210/217/damen',
      special_attributes: { art_s: 'city' }, shipping_type: 'SHIPPING', shipping_options: ['DHL_5'],
      contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin', republication_interval: 7,
      images: [expect.any(File)],
    });
    expect(files).toEqual([]);
    expect(mocks.requestDraftSync).toHaveBeenCalledTimes(1);
  });

  it('a pickup ad keeps its pickup type (it used to be dropped and came back as shipping)', async () => {
    await rescueAdAsOfflineDraft('u1', { ...ad, shipping_type: 'PICKUP' } as AdCreateInput, []);
    expect(mocks.saveDraft.mock.calls[0][0]).toMatchObject({ shipping_type: 'PICKUP' });
    expect(mocks.saveDraft.mock.calls[0][0]).not.toHaveProperty('shipping_options');
  });

  it('keeps the form content and says why when the device has no room or storing fails', async () => {
    mocks.hasRoomFor.mockResolvedValue(false);
    const files = [new File(['x'], 'a.jpg')];
    expect((await rescueAdAsOfflineDraft('u1', ad, files)).error).toContain('nicht genug Speicherplatz');
    mocks.hasRoomFor.mockResolvedValue(true);
    mocks.saveDraft.mockRejectedValue(new Error('quota'));
    expect((await rescueAdAsOfflineDraft('u1', ad, files)).error).toContain('Deine Eingaben bleiben im Formular');
    expect(files).toHaveLength(1);
  });
});
