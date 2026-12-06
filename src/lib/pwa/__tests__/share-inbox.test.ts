import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installMemoryStorage } from './push-fakes';
import { installFakeShareCache, removeFakeShareCache } from './share-fakes';
import { claimShares, deleteOwnedShares, deleteShare, pendingSharedId, readShare, rememberPendingShare, setShareViewer, summarizeShare, takePendingShare, takeShareError } from '../share-inbox';

beforeEach(() => { installMemoryStorage(); });
afterEach(removeFakeShareCache);

describe('share inbox', () => {
  it('reads photos in order with their names, and text with the link on its own line', async () => {
    installFakeShareCache([
      { path: '/share-inbox/a1/1', body: 'B', type: 'image/png', fileName: 'zweites.png' },
      { path: '/share-inbox/a1/0', body: 'A', type: 'image/heic', fileName: 'IMG 1.heic' },
      { path: '/share-inbox/a1/meta', json: { title: ' Fahrrad ', text: 'Fast neu', url: 'https://example.com/x' } },
      { path: '/share-inbox/other/0', body: 'Z', type: 'image/jpeg' },
    ]);
    const share = await readShare('a1');
    expect(share.files.map((f) => f.name)).toEqual(['IMG 1.heic', 'zweites.png']);
    expect(share.files[0].type).toBe('image/heic');
    expect(share.meta).toEqual({ title: 'Fahrrad', text: 'Fast neu\nhttps://example.com/x' });
  });

  it('title is cut to 65 characters', async () => {
    installFakeShareCache([{ path: '/share-inbox/a1/meta', json: { title: 'x'.repeat(100) } }]);
    expect((await readShare('a1')).meta.title).toHaveLength(65);
  });

  it('summary counts photos and text without deleting anything', async () => {
    const map = installFakeShareCache([
      { path: '/share-inbox/a1/0', body: 'A', type: 'image/jpeg' },
      { path: '/share-inbox/a1/meta', json: { text: 'hallo' } },
    ]);
    expect(await summarizeShare('a1')).toEqual({ count: 1, hasText: true });
    expect(map.size).toBe(2);
    expect(await summarizeShare('unknown')).toEqual({ count: 0, hasText: false });
  });

  it('deleteShare removes only that share', async () => {
    const map = installFakeShareCache([
      { path: '/share-inbox/a1/0', body: 'A' },
      { path: '/share-inbox/a1/meta', json: {} },
      { path: '/share-inbox/b2/0', body: 'B' },
    ]);
    await deleteShare('a1');
    expect([...map.keys()]).toEqual(['/share-inbox/b2/0']);
  });

  it('pendingSharedId returns the newest unexpired share', async () => {
    installFakeShareCache([
      { path: '/share-inbox/old/0', createdAt: Date.now() - 40 * 60 * 1000 },
      { path: '/share-inbox/first/0', createdAt: Date.now() - 5000 },
      { path: '/share-inbox/second/0', createdAt: Date.now() - 1000 },
    ]);
    expect(await pendingSharedId()).toBe('second');
  });

  it('pendingSharedId is null for an empty or expired inbox, and without a cache API', async () => {
    installFakeShareCache([{ path: '/share-inbox/old/0', createdAt: 1 }]);
    expect(await pendingSharedId()).toBeNull();
    removeFakeShareCache();
    expect(await pendingSharedId()).toBeNull();
    expect(await readShare('x')).toEqual({ files: [], meta: { title: '', text: '' } });
  });
});

describe('retention', () => {
  const old = Date.now() - 31 * 60 * 1000;

  it('an expired share is never read or shown, and is deleted on the spot', async () => {
    const map = installFakeShareCache([
      { path: '/share-inbox/e1/0', body: 'A', type: 'image/jpeg', createdAt: old },
      { path: '/share-inbox/e1/meta', json: { text: 'alt' }, createdAt: old },
    ]);
    expect(await summarizeShare('e1')).toEqual({ count: 0, hasText: false });
    expect(map.size).toBe(0);
    installFakeShareCache([{ path: '/share-inbox/e1/0', body: 'A', createdAt: old }]);
    expect(await readShare('e1')).toEqual({ files: [], meta: { title: '', text: '' } });
  });

  it('pendingSharedId deletes expired entries instead of only skipping them', async () => {
    const map = installFakeShareCache([
      { path: '/share-inbox/old/0', createdAt: old },
      { path: '/share-inbox/new/0' },
    ]);
    expect(await pendingSharedId()).toBe('new');
    expect([...map.keys()]).toEqual(['/share-inbox/new/0']);
  });
});

describe('ownership', () => {
  it("user A's share never reaches user B", async () => {
    const map = installFakeShareCache([{ path: '/share-inbox/a1/0', body: 'A' }, { path: '/share-inbox/a1/meta', json: { text: 'privat' } }]);
    setShareViewer('userA');
    await claimShares('userA');
    // A's session ends without a clean logout; B signs in
    setShareViewer('userB');
    expect(await pendingSharedId()).toBeNull();
    expect(map.size).toBe(0);
  });

  it('B cannot read it by id either', async () => {
    installFakeShareCache([{ path: '/share-inbox/a1/0', body: 'A' }]);
    setShareViewer('userA');
    await claimShares('userA');
    setShareViewer('userB');
    expect(await summarizeShare('a1')).toEqual({ count: 0, hasText: false });
  });

  it('the owner keeps reading it', async () => {
    installFakeShareCache([{ path: '/share-inbox/a1/0', body: 'A' }]);
    setShareViewer('userA');
    await claimShares('userA');
    expect(await summarizeShare('a1')).toEqual({ count: 1, hasText: false });
  });

  it('a share that arrived logged out has no owner and reaches whoever signs in', async () => {
    installFakeShareCache([{ path: '/share-inbox/l1/0', body: 'A' }]);
    setShareViewer('userB');
    expect(await summarizeShare('l1')).toEqual({ count: 1, hasText: false });
  });

  it('a session end deletes the owned shares and their pending id, not the unowned ones', async () => {
    vi.stubGlobal('sessionStorage', installMemoryStorage());
    const map = installFakeShareCache([{ path: '/share-inbox/a1/0' }]);
    setShareViewer('userA');
    await claimShares('userA');
    map.set('/share-inbox/l1/0', map.get('/share-inbox/a1/0')!); // arrives afterwards, no owner
    sessionStorage.setItem('pwa-pending-share', 'a1');
    await deleteOwnedShares();
    expect([...map.keys()]).toEqual(['/share-inbox/l1/0']);
    expect(sessionStorage.getItem('pwa-pending-share')).toBeNull();
  });
});

describe('pending share across the login redirect', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', installMemoryStorage());
    window.history.replaceState(null, '', '/');
  });

  it('share id survives the login redirect', () => {
    window.history.replaceState(null, '', '/ads/new?shared=abc123');
    rememberPendingShare();
    window.history.replaceState(null, '', '/login');
    expect(takePendingShare()).toBe('abc123');
    expect(takePendingShare()).toBeNull();
  });

  it('only a share link on /ads/new is remembered', () => {
    window.history.replaceState(null, '', '/ads?shared=abc123');
    rememberPendingShare();
    window.history.replaceState(null, '', '/ads/new');
    rememberPendingShare();
    expect(takePendingShare()).toBeNull();
  });
});

describe('refused share', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/'); });

  it('gives the German reason and removes it from the address, keeping other parameters', () => {
    window.history.replaceState(null, '', '/ads/new?shareError=too-large&x=1');
    expect(takeShareError()).toContain('zu groß');
    expect(window.location.pathname + window.location.search).toBe('/ads/new?x=1');
    expect(takeShareError()).toBeNull();
  });

  it('knows the text reason; an unknown code or none is quiet', () => {
    window.history.replaceState(null, '', '/ads/new?shareError=text-too-long');
    expect(takeShareError()).toContain('zu lang');
    window.history.replaceState(null, '', '/ads/new?shareError=bogus');
    expect(takeShareError()).toBeNull();
    expect(takeShareError()).toBeNull();
  });
});
