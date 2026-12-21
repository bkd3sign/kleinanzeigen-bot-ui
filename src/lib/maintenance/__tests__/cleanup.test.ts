import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, writeUsers } from '@/lib/push/__tests__/helpers';
import { seedDataset } from '@/lib/store/__tests__/seed';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }) }));

const ads: { ids: number[]; failFor: string | null } = { ids: [], failFor: null };
vi.mock('@/lib/ads/ad-list', () => ({
  buildAdList: (ws: string) => {
    if (ads.failFor && ws.endsWith(ads.failFor)) throw new Error('broken workspace');
    return { ads: ads.ids.map((id) => ({ item: { id } })), legacyNotes: [] };
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 10, 28, 3, 30, 0);
const OLD_ID = '11111111-1111-4111-8111-111111111111';
const NEW_ID = '22222222-2222-4222-8222-222222222222';

let dir: string;

beforeEach(() => {
  dir = makeTmpBotDir();
  ads.ids = [];
  ads.failFor = null;
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

function age(p: string, days: number): void {
  const t = new Date(NOW.getTime() - days * DAY);
  fs.utimesSync(p, t, t);
}

function writeDraft(ws: string, id: string, imageCount: number, images: number, days: number): string {
  const d = path.join(ws, '.offline-drafts', id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'draft.json'), JSON.stringify({ id, createdAt: '2020-01-01T00:00:00Z', title: 't', price: null, priceType: 'FIXED', description: '', imageCount }));
  for (let n = 0; n < images; n++) fs.writeFileSync(path.join(d, `img-${n}.jpg`), 'x');
  age(d, days);
  return d;
}

describe('purgeOfflineDrafts', () => {
  it('never deletes complete offline drafts, however old', async () => {
    const { purgeOfflineDrafts } = await import('../cleanup');
    const d = writeDraft(dir, OLD_ID, 2, 2, 400);
    expect(purgeOfflineDrafts(dir, NOW)).toBe(0);
    expect(fs.existsSync(d)).toBe(true);
  });

  it('deletes incomplete drafts after 7 days, keeps younger ones', async () => {
    const { purgeOfflineDrafts } = await import('../cleanup');
    const old = writeDraft(dir, OLD_ID, 3, 1, 8);
    const young = writeDraft(dir, NEW_ID, 3, 1, 6);
    expect(purgeOfflineDrafts(dir, NOW)).toBe(1);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(young)).toBe(true);
  });

  it('deletes an old folder whose draft.json is really missing', async () => {
    const { purgeOfflineDrafts } = await import('../cleanup');
    const d = writeDraft(dir, OLD_ID, 2, 1, 9);
    fs.rmSync(path.join(d, 'draft.json'));
    age(d, 9);
    expect(purgeOfflineDrafts(dir, NOW)).toBe(1);
    expect(fs.existsSync(d)).toBe(false);
  });

  it('keeps a draft whose draft.json cannot be read and counts an error', async () => {
    const { purgeOfflineDrafts } = await import('../cleanup');
    const d = writeDraft(dir, OLD_ID, 2, 2, 400);
    const meta = path.join(d, 'draft.json');
    const real = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(p) === meta) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readFileSync);
    const onError = vi.fn();
    expect(purgeOfflineDrafts(dir, NOW, onError)).toBe(0);
    spy.mockRestore();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(d)).toBe(true);
  });

  it('keeps a draft whose draft.json does not parse and counts an error', async () => {
    const { runDailyCleanup } = await import('../cleanup');
    const d = writeDraft(dir, OLD_ID, 2, 2, 400);
    fs.writeFileSync(path.join(d, 'draft.json'), '{"title":"PRIVATE TITLE" broken');
    age(d, 400);
    const report = await runDailyCleanup(NOW);
    expect(report).toMatchObject({ drafts: 0, errors: 1 });
    expect(console.warn).toHaveBeenCalledWith('[cleanup] drafts failed: SyntaxError');
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('PRIVATE TITLE');
    expect(fs.existsSync(d)).toBe(true);
  });
});

describe('pruneThumbnails', () => {
  const thumbs = () => path.join(dir, '.cache', 'thumbs');

  it('deletes thumbnails unused for 30 days, keeps used ones', async () => {
    const { pruneThumbnails } = await import('@/lib/images/thumbnails');
    fs.mkdirSync(thumbs(), { recursive: true });
    fs.writeFileSync(path.join(thumbs(), 'old.jpg'), 'x');
    fs.writeFileSync(path.join(thumbs(), 'used.jpg'), 'x');
    age(path.join(thumbs(), 'old.jpg'), 31);
    age(path.join(thumbs(), 'used.jpg'), 2);
    expect(pruneThumbnails(dir, NOW)).toBe(1);
    expect(fs.readdirSync(thumbs())).toEqual(['used.jpg']);
  });

  it('caps the cache at 500 MB oldest first', async () => {
    const { pruneThumbnails } = await import('@/lib/images/thumbnails');
    fs.mkdirSync(thumbs(), { recursive: true });
    for (const [name, days] of [['a.jpg', 3], ['b.jpg', 2], ['c.jpg', 1]] as const) {
      const f = path.join(thumbs(), name);
      fs.writeFileSync(f, '');
      fs.truncateSync(f, 200 * 1024 * 1024); // sparse
      age(f, days);
    }
    expect(pruneThumbnails(dir, NOW)).toBe(1);
    expect(fs.readdirSync(thumbs()).sort()).toEqual(['b.jpg', 'c.jpg']);
  });
});

describe('prunePushState', () => {
  it('prunes old expiry entries, keeps guiUpdateNotified', async () => {
    const { prunePushState, readPushState } = await import('@/lib/push/state');
    const { setSetting } = await import('@/lib/store/settings');
    ads.ids = [1, 2, 3];
    await setSetting(dir, 'push.state', {
      expiryNotified: { '1': '2026-11-27', '2': '2026-11-01', '9': '2026-11-27' },
      guiUpdateNotified: '2.90.0',
    });
    expect(await prunePushState(dir, NOW)).toBe(2);
    expect(readPushState(dir)).toEqual({ expiryNotified: { '1': '2026-11-27' }, guiUpdateNotified: '2.90.0' });
  });
});

describe('runDailyCleanup', () => {
  it('skips deleted workspaces', async () => {
    writeUsers(dir, ['u1', 'u2'], {}, { workspaces: false });
    fs.mkdirSync(path.join(dir, 'users', 'u2'), { recursive: true });
    writeDraft(path.join(dir, 'users', 'u2'), OLD_ID, 2, 0, 9);
    const { runDailyCleanup } = await import('../cleanup');
    expect(await runDailyCleanup(NOW)).toEqual({ drafts: 1, thumbs: 0, pushState: 0, orphans: 0, retention: 0, errors: 0 });
    expect(console.log).toHaveBeenCalledWith('[cleanup] drafts=1 thumbs=0 pushState=0 orphans=0 retention=0');
  });

  it('error in one workspace does not stop the others', async () => {
    writeUsers(dir, ['u1', 'u2']);
    const { setSetting } = await import('@/lib/store/settings');
    for (const u of ['u1', 'u2']) {
      await setSetting(path.join(dir, 'users', u), 'push.state', { expiryNotified: { '9': '2026-11-27' } });
    }
    writeDraft(path.join(dir, 'users', 'u2'), OLD_ID, 2, 0, 9);
    ads.failFor = path.join('users', 'u1');
    const { runDailyCleanup } = await import('../cleanup');
    const report = await runDailyCleanup(NOW);
    expect(report.errors).toBe(1);
    expect(report.drafts).toBe(1);
    expect(report.pushState).toBe(1);
  });
});

describe('retention and sizes in the daily cleanup', () => {
  async function seedReputation(ws: string): Promise<void> {
    const { recordReputation } = await import('@/lib/store/history');
    await recordReputation(ws, { ratingCount: 1 }, new Date(NOW.getTime() - 200 * DAY));
    await recordReputation(ws, { ratingCount: 2 }, new Date(NOW.getTime() - 3 * DAY));
  }

  it('drops history past the chosen period, keeps the rest, and reports the entries', async () => {
    writeUsers(dir, ['u1', 'u2']);
    const ws = path.join(dir, 'users', 'u1');
    await seedReputation(ws);
    const { setSetting } = await import('@/lib/store/settings');
    await setSetting(ws, 'storage.retention.account', '1m');
    const { runDailyCleanup } = await import('../cleanup');
    const report = await runDailyCleanup(NOW);
    expect(report.retention).toBe(1);
    const { dataset } = await import('@/lib/store/dataset');
    const ds = dataset('reputation', ws);
    expect(ds.months().flatMap((m) => ds.entriesOf(m))).toHaveLength(1);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('retention=1'));
  });

  it('keeps everything while the period is unlimited', async () => {
    writeUsers(dir, ['u1']);
    const ws = path.join(dir, 'users', 'u1');
    await seedReputation(ws);
    const { runDailyCleanup } = await import('../cleanup');
    expect((await runDailyCleanup(NOW)).retention).toBe(0);
  });

  it('measures every workspace and the shared files afterwards', async () => {
    writeUsers(dir, ['u1']);
    const ws = path.join(dir, 'users', 'u1');
    fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'ads', 'a.yaml'), 'x'.repeat(40));
    const { runDailyCleanup } = await import('../cleanup');
    await runDailyCleanup(NOW);
    const { cachedShared, cachedSize } = await import('@/lib/store/workspace-size');
    expect(cachedSize(ws)?.categories.ads.bytes).toBe(40);
    expect(cachedShared(dir)).not.toBeNull();
  });
});

describe('publish-throttle data of deleted users', () => {
  const at = new Date().toISOString();
  const queueFile = (ws: string) => path.join(ws, '.data', 'publish-queue.json');

  function writeLog(...workspaces: string[]): void {
    seedDataset(dir, 'publish-log', workspaces.map((workspace) => ({ at, workspace, count: 2 })));
  }
  const readLog = () => (JSON.parse(fs.readFileSync(path.join(dir, '.data', 'publish-log.json'), 'utf8')).value as { workspace: string }[]).map((r) => r.workspace);

  it('drops publish-log records of workspaces that no longer exist and never recreates the folder', async () => {
    writeUsers(dir, ['u1', 'u2']);
    const gone = path.join(dir, 'users', 'gone');
    writeLog(path.join(dir, 'users', 'u1'), gone);
    const { runDailyCleanup } = await import('../cleanup');
    expect((await runDailyCleanup(NOW)).orphans).toBe(1);
    expect(readLog()).toEqual([path.join(dir, 'users', 'u1')]);
    expect(fs.existsSync(gone)).toBe(false);
  });

  it('drops records of a user whose folder is still there but who is no longer listed', async () => {
    writeUsers(dir, ['u1', 'u2']);
    const stray = path.join(dir, 'users', 'ghost');
    fs.mkdirSync(stray, { recursive: true });
    writeLog(stray);
    const { runDailyCleanup } = await import('../cleanup');
    await runDailyCleanup(NOW);
    expect(readLog()).toEqual([]);
  });

  it('drops the queue of a deleted user whose folder still exists, keeps live queues', async () => {
    writeUsers(dir, ['u1', 'u2']);
    const stray = path.join(dir, 'users', 'ghost');
    const live = path.join(dir, 'users', 'u1');
    for (const ws of [stray, live]) seedDataset(ws, 'publish-queue', { entries: [], reserved: [] });
    const { runDailyCleanup } = await import('../cleanup');
    expect((await runDailyCleanup(NOW)).orphans).toBe(1);
    expect(fs.existsSync(queueFile(stray))).toBe(false);
    expect(fs.existsSync(queueFile(live))).toBe(true);
    expect(fs.existsSync(path.join(stray, '.data'))).toBe(true);
  });

  it('still drops the queue of a deleted user once the dataset has no legacy file any more', async () => {
    writeUsers(dir, ['u1', 'u2']);
    const stray = path.join(dir, 'users', 'ghost');
    seedDataset(stray, 'publish-queue', { entries: [], reserved: [] });
    const { REGISTRY } = await import('@/lib/store/registry');
    const entry = REGISTRY.find((e) => e.name === 'publish-queue')!;
    const legacy = entry.legacy;
    delete entry.legacy;
    try {
      const { runDailyCleanup } = await import('../cleanup');
      expect((await runDailyCleanup(NOW)).orphans).toBe(1);
      expect(fs.existsSync(queueFile(stray))).toBe(false);
    } finally {
      entry.legacy = legacy;
    }
  });

  it('creates nothing when there is no log and no users folder', async () => {
    const { runDailyCleanup } = await import('../cleanup');
    expect((await runDailyCleanup(NOW)).orphans).toBe(0);
    expect(fs.existsSync(path.join(dir, '.data', 'publish-log.json'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'users'))).toBe(false);
  });
});

describe('startDailyCleanup', () => {
  it('schedules 03:30 Europe/Berlin once per process', async () => {
    const schedule = vi.fn();
    vi.resetModules();
    vi.doMock('node-cron', () => ({ default: { schedule } }));
    delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
    const { startDailyCleanup } = await import('../cleanup');
    startDailyCleanup();
    startDailyCleanup();
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls[0][0]).toBe('30 3 * * *');
    expect(schedule.mock.calls[0][2]).toEqual({ timezone: 'Europe/Berlin' });
    vi.doUnmock('node-cron');
    delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
  });

  it('stays once across separately loaded bundles', async () => {
    const schedule = vi.fn();
    vi.resetModules();
    vi.doMock('node-cron', () => ({ default: { schedule } }));
    delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
    (await import('../cleanup')).startDailyCleanup();
    vi.resetModules();
    (await import('../cleanup')).startDailyCleanup();
    expect(schedule).toHaveBeenCalledTimes(1);
    vi.doUnmock('node-cron');
    delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
  });

  it('logs "[cleanup] run failed" when the whole run fails and never throws out of the cron callback', async () => {
    const schedule = vi.fn();
    vi.resetModules();
    vi.doMock('node-cron', () => ({ default: { schedule } }));
    delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
    fs.writeFileSync(path.join(dir, 'users.yaml'), 'users:\n  - email: secret@example.test\n    password_hash: $2b$10$SECRETHASH\n  bad: [unclosed');
    const { startDailyCleanup } = await import('../cleanup');
    startDailyCleanup();
    expect(() => schedule.mock.calls[0][1]()).not.toThrow();
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalledWith('[cleanup] run failed: YAMLException'));
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).not.toContain('secret@example.test');
    expect(logged).not.toContain('SECRETHASH');
    vi.doUnmock('node-cron');
    delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
  });
});
