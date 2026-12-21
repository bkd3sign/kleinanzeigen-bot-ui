// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { setImmediate as nextTick } from 'timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordReputation } from '../history';
import { CATEGORIES } from '../storage-labels';
import { categoryOf, forgetSizes, measureSharedNow, measureWorkspaceNow, refreshSize, cachedSize, isMeasuring } from '../workspace-size';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wssize-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  forgetSizes();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Write a file of `size` bytes and return that size. */
function put(ws: string, rel: string, size: number): number {
  const file = path.join(ws, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(size, 1));
  return size;
}

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('workspace size, %s', (_layout, workspaceOf) => {
  let ws: string;
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  it('splits the ad categories into ad files and images, other categories carry no split', async () => {
    for (const rel of ['ads/a/ad_1.yaml', 'ads/a/img1.jpg', 'ads/a/img2.PNG', 'ads/a/notes.txt', 'ads/b/ad_2.yml', 'downloaded-ads/c/ad_3.yaml', 'downloaded-ads/c/p.gif', 'archive/x/old.yaml']) put(ws, rel, 3);
    const size = await measureWorkspaceNow(ws);
    expect(size.categories.ads.parts).toEqual({ ads: 2, images: 2 });
    expect(size.categories.ads.files).toBe(5);
    expect(size.categories.downloaded.parts).toEqual({ ads: 1, images: 1 });
    expect(size.categories.archive.parts).toBeUndefined();
  });

  it('category sums equal the folder total: every byte lands in exactly one category', async () => {
    let written = 0;
    for (const [rel, size] of [
      ['ads/ad_1/ad_1.yaml', 120],
      ['ads/ad_1/img1.jpg', 5000],
      ['downloaded-ads/ad_2/ad_2.yaml', 300],
      ['downloaded-ads/drafts/9/ad_9.yaml.draft', 80],
      ['.offline-drafts/abc/draft.json', 40],
      ['archive/downloads/old/old.yaml', 60],
      ['.cache/thumbs/a.jpg', 700],
      ['.cache/other/b.bin', 11],
      ['.temp/browser-profile/Default/Cookies', 2048],
      ['.temp/ka-login-profile/x', 13],
      ['.temp/diagnostics/shot.png', 900],
      ['.temp/scratch.txt', 7],
      ['kleinanzeigen-bot.log', 333],
      ['config.yaml', 21],
      ['.data/settings.json', 50],
      ['.data/reputation/2026-12.json', 70],
    ] as const) written += put(ws, rel, size);

    const size = await measureWorkspaceNow(ws);
    const sum = CATEGORIES.reduce((n, c) => n + size.categories[c].bytes, 0);
    expect(size.bytes).toBe(written);
    expect(sum).toBe(written);
    expect(CATEGORIES.reduce((n, c) => n + size.categories[c].files, 0)).toBe(size.files);
    expect(size.categories.ads.bytes).toBe(5120);
    expect(size.categories.downloaded.bytes).toBe(300);
    expect(size.categories.drafts.bytes).toBe(120);
    expect(size.categories.archive.bytes).toBe(60);
    expect(size.categories.thumbs.bytes).toBe(700);
    expect(size.categories.browser.bytes).toBe(2061);
    expect(size.categories.diagnostics.bytes).toBe(900);
    expect(size.categories.logs.bytes).toBe(333);
    expect(size.categories.history.bytes).toBe(120);
    expect(size.categories.other.bytes).toBe(11 + 7 + 21);
  });

  it('lists the folders of the categories the app does not clean, never file names', async () => {
    put(ws, 'downloaded-ads/ad_2/secret-title.yaml', 10);
    put(ws, '.temp/diagnostics/login_failure_x.png', 10);
    const size = await measureWorkspaceNow(ws);
    expect(size.categories.downloaded.folders).toEqual(['downloaded-ads']);
    expect(size.categories.diagnostics.folders).toEqual(['.temp/diagnostics']);
    expect(JSON.stringify(size)).not.toContain('secret-title');
    expect(JSON.stringify(size)).not.toContain('login_failure');
  });

  it('reports size, oldest entry, last write and version per dataset', async () => {
    await recordReputation(ws, { ratingCount: 4 }, new Date('2026-10-05T10:00:00.000Z'));
    await recordReputation(ws, { ratingCount: 5 }, new Date('2026-12-05T10:00:00.000Z'));
    const size = await measureWorkspaceNow(ws);
    const reputation = size.datasets.find(d => d.name === 'reputation');
    expect(reputation).toMatchObject({ oldest: '2026-10-05', version: 1 });
    expect(reputation!.bytes).toBeGreaterThan(0);
    expect(reputation!.files).toBeGreaterThanOrEqual(3);
    expect(size.oldest).toBe('2026-10-05');
  });

  it('an empty workspace measures to zero', async () => {
    const size = await measureWorkspaceNow(ws);
    expect(size.bytes).toBe(0);
    expect(CATEGORIES.every(c => size.categories[c].files === 0)).toBe(true);
  });
});

describe('categoryOf', () => {
  it.each([
    ['ads/x/y.jpg', 'ads'],
    ['adsX/y', 'other'],
    ['downloaded-ads/drafts/1/a.draft', 'drafts'],
    ['downloaded-ads/a', 'downloaded'],
    ['.data/a.json', 'history'],
    ['.cache/thumbs/a', 'thumbs'],
    ['.temp/browser-profile/x', 'browser'],
    ['notes.log', 'logs'],
    ['sub/notes.log', 'other'],
  ])('%s → %s', (rel, category) => {
    expect(categoryOf(rel)).toBe(category);
  });
});

describe('background measurement', () => {
  it('size walk of a 5,000-file image folder runs off the request path', async () => {
    const dir = path.join(root, 'ads', 'ad_big');
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 5000; i++) fs.writeFileSync(path.join(dir, `img${i}.jpg`), 'x');

    // The event loop keeps turning while the walk runs: a loop that only yields counts its turns.
    let turns = 0;
    let stop = false;
    const spin = (async () => { while (!stop) { await nextTick(); turns++; } })();
    const started = refreshSize(root);
    // The call returns at once with the walk underway and nothing cached yet.
    expect(isMeasuring(root)).toBe(true);
    expect(cachedSize(root)).toBeNull();
    await started;
    stop = true;
    await spin;

    expect(turns).toBeGreaterThan(5);
    expect(isMeasuring(root)).toBe(false);
    expect(cachedSize(root)).toMatchObject({ files: 5000, bytes: 5000 });
  }, 30_000);

  it('a second request joins the run underway', async () => {
    put(root, 'ads/a.yaml', 3);
    const first = refreshSize(root);
    const second = refreshSize(root);
    await Promise.all([first, second]);
    expect(cachedSize(root)?.files).toBe(1);
  });
});

describe('shared block', () => {
  it('counts the installation files next to the user workspaces, not the workspaces themselves', async () => {
    put(root, 'config.yaml', 10);
    put(root, 'users.yaml', 20);
    put(root, 'kleinanzeigen-bot.log', 30);
    put(root, '.data/catalog.json', 40);
    put(root, '.temp/misc', 5);
    put(root, 'users/anna/ads/a.yaml', 9999);
    put(root, 'bot/kleinanzeigen-bot', 7777);
    const shared = await measureSharedNow(root);
    expect(shared.config).toEqual({ bytes: 30, files: 2 });
    expect(shared.botLog).toEqual({ bytes: 30, files: 1 });
    expect(shared.data).toEqual({ bytes: 40, files: 1 });
    expect(shared.other).toEqual({ bytes: 5, files: 1 });
    expect(shared.botBinaryBytes).toBe(7777);
    expect(shared.freeBytes === null || shared.freeBytes > 0).toBe(true);
  });
});
