// @vitest-environment node
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { dataset } from '../dataset';
import { FUNCTION_DATASETS, emptyAiStats } from '../function-datasets';
import { migrateAll } from '../migrate';
import { dualWriteLegacy, updateWithLegacy } from '../legacy/dual-write';
import { REGISTRY, validateRegistry } from '../registry';
import { legacyFileOf, seedDataset } from './seed';

// Every function dataset, its legacy file and its transforms, in single-user (workspace = BOT_DIR) and multi-user
// (workspace = users/anna) layout: legacy only, both, broken, newer version; secrets are private.

const AT = '2026-12-16T10:00:00.000Z';
const entry = (file: string) => ({ file, kind: 'new', enqueuedAt: AT, feesConfirmed: false, inGeneralQuota: true, keepOld: false, source: 'manual' });
const record = (endpoint: string) => ({ endpoint, keys: { p256dh: 'p', auth: 'a' }, label: 'Phone', origin: 'https://app.test', created_at: AT, prefs: {}, quiet: { enabled: false, from: '22:00', to: '07:00', tz: 'UTC' }, badge: { messages: true, reviews: true, actions: true } });

interface Case {
  name: string;
  scope: 'user' | 'global';
  /** Raw content of the previous release's file. */
  legacy: unknown;
  /** What the dataset must hold after the migration. */
  expected: unknown;
  /** The file counts as written by a newer version when it carries `version: 2`; arrays cannot. */
  versioned: boolean;
  /** Another valid value for the "both exist" row. */
  other: unknown;
}

const CASES: Case[] = [
  {
    name: 'publish-queue',
    scope: 'user',
    legacy: { entries: [entry('ads/a.yaml'), { file: 3 }], reserved: ['ads/r.yaml'], stop: { reason: 'quota', since: AT, used: 5, limit: 5 } },
    expected: { entries: [entry('ads/a.yaml')], reserved: ['ads/r.yaml'], stop: { reason: 'quota', since: AT, used: 5, limit: 5 } },
    versioned: true,
    other: { entries: [], reserved: ['ads/other.yaml'] },
  },
  {
    name: 'publish-log',
    scope: 'global',
    legacy: [{ at: AT, workspace: '/w', count: 2 }, { at: 'garbage', workspace: '/w', count: 1 }],
    expected: [{ at: AT, workspace: '/w', count: 2 }],
    versioned: false,
    other: [{ at: AT, workspace: '/other', count: 9 }],
  },
  {
    name: 'pending-replacements',
    scope: 'user',
    legacy: [{ old_id: 1, new_id: 2, title: 'Lampe', at: AT }, { old_id: 'x' }],
    expected: [{ old_id: 1, new_id: 2, title: 'Lampe', at: AT }],
    versioned: false,
    other: [{ old_id: 7, new_id: 8, title: 'Tisch', at: AT }],
  },
  {
    name: 'ka-drafts',
    scope: 'user',
    legacy: { 'ads/Mu\u0308hle.yaml': { saved_at: AT, title: 'Mühle' }, 'ads/bad.yaml': { saved_at: 1 } },
    expected: { 'ads/M\u00fchle.yaml': { saved_at: AT, title: 'Mühle' } },
    versioned: true,
    other: { 'ads/other.yaml': { saved_at: AT, title: 'Other' } },
  },
  {
    name: 'messaging-protection',
    scope: 'user',
    legacy: { loginGuard: { failures: 2, lastFailureAt: 5 }, unlimitedConversations: ['c1', 5] },
    expected: { loginGuard: { failures: 2, lastFailureAt: 5, day: '', attemptsToday: 0 }, unlimitedConversations: ['c1'] },
    versioned: true,
    other: { loginGuard: { failures: 0, lastFailureAt: 0, day: '', attemptsToday: 0 }, unlimitedConversations: ['c9'] },
  },
  {
    name: 'push-deferred',
    scope: 'user',
    legacy: [{ endpoint: 'https://p/1', key: 'quota-stop', msg: { type: 'quota_warning', title: 't', body: 'b', url: '/', tag: 'x' }, queuedAt: AT }, 7],
    expected: [{ endpoint: 'https://p/1', key: 'quota-stop', msg: { type: 'quota_warning', title: 't', body: 'b', url: '/', tag: 'x' }, queuedAt: AT }],
    versioned: false,
    other: [],
  },
  {
    name: 'push-subscriptions',
    scope: 'user',
    legacy: [record('https://p/1'), { label: 'no endpoint' }],
    expected: [record('https://p/1')],
    versioned: false,
    other: [record('https://p/other')],
  },
  {
    name: 'push-vapid',
    scope: 'global',
    legacy: { publicKey: 'pub', privateKey: 'priv' },
    expected: { publicKey: 'pub', privateKey: 'priv' },
    versioned: true,
    other: { publicKey: 'pub2', privateKey: 'priv2' },
  },
  {
    name: 'ka-profile',
    scope: 'user',
    legacy: { totalAds: 5, badges: [], fetchedAt: AT },
    expected: { totalAds: 5, badges: [], fetchedAt: AT },
    versioned: true,
    other: { totalAds: 9, badges: [], fetchedAt: AT },
  },
  {
    name: 'category-fields',
    scope: 'user',
    legacy: { '210/217': { fetched_at: AT, fields: [] }, broken: { fetched_at: 3 } },
    expected: { '210/217': { fetched_at: AT, fields: [] } },
    versioned: true,
    other: { '161/173': { fetched_at: AT, fields: [] } },
  },
  {
    name: 'ai-stats',
    scope: 'user',
    legacy: { sentCount: 3, aiSentMessages: [{ conversationId: 'c', text: 't', sentAt: 1, kind: 'ai' }, { text: 'no id' }], imageAnalyses: 2 },
    expected: { ...emptyAiStats(), aiSentCount: 3, aiSentMessages: [{ conversationId: 'c', text: 't', sentAt: 1, kind: 'ai' }], adImageAnalyses: 2 },
    versioned: true,
    other: { ...emptyAiStats(), aiSentCount: 8 },
  },
];

let root: string;
let warn: MockInstance;
const savedBotDir = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-function-datasets-'));
  process.env.BOT_DIR = root;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const journal = (at: string) => JSON.parse(fs.readFileSync(path.join(at, '.data', 'migration.json'), 'utf-8')).datasets as Record<string, { status: string; reason?: string }>;
const writeLegacy = (ws: string, name: string, doc: unknown): string => {
  const file = legacyFileOf(ws, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc));
  return file;
};
// One dataset per run: the others have no legacy file here and would only add noise.
const run = (name: string, ws: string) => migrateAll({ botDir: root, workspaces: [ws], entries: REGISTRY.filter((e) => e.name === name), settings: [] });
const journalRoot = (c: Case, ws: string) => (c.scope === 'global' ? root : ws);

describe('the registry of function data', () => {
  it('names every legacy file once and all of them are ignored by git', () => {
    const names = FUNCTION_DATASETS.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    expect(CASES.map((c) => c.name).sort()).toEqual([...names].sort());
    expect(validateRegistry(REGISTRY, fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf-8'))).toEqual([]);
  });

  it('publish-log lives once per installation and is never served to users', () => {
    const log = REGISTRY.find((e) => e.name === 'publish-log');
    expect(log).toMatchObject({ scope: 'global', read: 'server' });
  });

  it('every dataset of the account data and every secret is private to the owner', () => {
    for (const e of FUNCTION_DATASETS) expect(e.mode, e.name).toBe(0o600);
  });
});

describe.each([
  ['single user', (_root: string) => _root],
  ['multi user', (_root: string) => path.join(_root, 'users', 'anna')],
])('migration of function datasets, %s', (_layout, workspaceOf) => {
  describe.each(CASES)('$name', (c) => {
    let ws: string;
    beforeEach(() => {
      ws = workspaceOf(root);
      fs.mkdirSync(ws, { recursive: true });
    });

    it('legacy only: moves the filtered content, leaves the legacy file byte-identical, second run changes nothing', async () => {
      const file = writeLegacy(ws, c.name, c.legacy);
      const before = sha(file);
      const report = await run(c.name, ws);
      expect(report.failed).toBe(0);
      expect(journal(journalRoot(c, ws))[c.name]).toMatchObject({ status: 'done' });
      expect(dataset(c.name, ws).read()).toEqual(c.expected);
      expect(sha(file)).toBe(before);
      const target = path.join(journalRoot(c, ws), '.data', `${c.name}.json`);
      expect(fs.statSync(target).mode & 0o777).toBe(0o600);
      const stored = sha(target);
      await run(c.name, ws);
      expect(sha(target)).toBe(stored);
    });

    it('both exist: the dataset wins, nothing is overwritten', async () => {
      const file = writeLegacy(ws, c.name, c.legacy);
      seedDataset(ws, c.name, c.other);
      const target = path.join(journalRoot(c, ws), '.data', `${c.name}.json`);
      const stored = sha(target);
      await run(c.name, ws);
      expect(journal(journalRoot(c, ws))[c.name]).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
      expect(sha(target)).toBe(stored);
      expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual(JSON.parse(JSON.stringify(c.legacy)));
    });

    it('broken legacy file: a copy goes to .data/broken, the dataset stays empty, the journal says failed', async () => {
      const file = writeLegacy(ws, c.name, '{ not json');
      const report = await run(c.name, ws);
      expect(report.failed).toBeGreaterThanOrEqual(1);
      expect(journal(journalRoot(c, ws))[c.name]).toMatchObject({ status: 'failed' });
      expect(dataset(c.name, ws).read()).toBeNull();
      expect(fs.readFileSync(file, 'utf-8')).toBe('{ not json');
      expect(fs.readdirSync(path.join(journalRoot(c, ws), '.data', 'broken')).some((f) => f.startsWith(`${c.name}-`))).toBe(true);
    });

    it('a legacy file of a newer version is skipped and left alone', async () => {
      if (!c.versioned) return;
      const file = writeLegacy(ws, c.name, { ...(c.legacy as object), version: 2 });
      const before = sha(file);
      await run(c.name, ws);
      expect(journal(journalRoot(c, ws))[c.name]).toMatchObject({ status: 'skipped', reason: 'Neuere Version' });
      expect(dataset(c.name, ws).read()).toBeNull();
      expect(sha(file)).toBe(before);
    });

    it('no legacy file: nothing is created', async () => {
      await run(c.name, ws);
      expect(journal(journalRoot(c, ws))[c.name]).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
      expect(dataset(c.name, ws).read()).toBeNull();
    });

    it('a symlink to another workspace\'s legacy file is not imported and is journaled', async () => {
      const foreign = path.join(root, 'users', 'ben', 'foreign', `${c.name}.json`);
      fs.mkdirSync(path.dirname(foreign), { recursive: true });
      fs.writeFileSync(foreign, JSON.stringify(c.legacy));
      const link = legacyFileOf(ws, c.name);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(foreign, link);
      await run(c.name, ws);
      expect(journal(journalRoot(c, ws))[c.name]).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
      expect(dataset(c.name, ws).read()).toBeNull();
      const lines = fs.readFileSync(path.join(journalRoot(c, ws), '.data', 'journal.jsonl'), 'utf-8').trim().split('\n').map((l) => JSON.parse(l));
      expect(lines.some((l) => l.event === 'legacy-skipped-symlink' && l.kind === 'symlink')).toBe(true);
    });
  });
});

describe('dual write', () => {
  const ws = () => path.join(root, 'users', 'anna');

  it('exactly four datasets mirror their legacy file, in the old format and mode', async () => {
    fs.mkdirSync(ws(), { recursive: true });
    const samples: Record<string, unknown> = {
      'publish-queue': { entries: [], reserved: ['ads/r.yaml'] },
      'publish-log': [{ at: AT, workspace: ws(), count: 1 }],
      'pending-replacements': [{ old_id: 1, new_id: 2, title: 'Lampe', at: AT }],
      'messaging-protection': { loginGuard: { failures: 0, lastFailureAt: 0, day: '', attemptsToday: 0 }, unlimitedConversations: ['c1'] },
    };
    for (const [name, value] of Object.entries(samples)) {
      await updateWithLegacy(name as 'publish-queue', ws(), () => value as never);
      const file = legacyFileOf(ws(), name);
      expect(JSON.parse(fs.readFileSync(file, 'utf-8')), name).toEqual(value);
      // The previous release wrote the first three with private permissions, the protection note with the default ones.
      if (name !== 'messaging-protection') expect(fs.statSync(file).mode & 0o777, name).toBe(0o600);
      expect(dataset(name, ws()).read(), name).toEqual(value);
    }
    expect(fs.readFileSync(legacyFileOf(ws(), 'messaging-protection'), 'utf-8')).toBe(JSON.stringify(samples['messaging-protection']));
  });

  it('a dataset without dual write never touches its legacy file', async () => {
    fs.mkdirSync(ws(), { recursive: true });
    const legacy = writeLegacy(ws(), 'ka-drafts', { 'ads/a.yaml': { saved_at: AT, title: 'A' } });
    const before = sha(legacy);
    await dataset('ka-drafts', ws()).write({ 'ads/b.yaml': { saved_at: AT, title: 'B' } });
    expect(sha(legacy)).toBe(before);
  });

  it('a legacy file that cannot be written is reported once and never breaks the write', async () => {
    fs.mkdirSync(ws(), { recursive: true });
    fs.mkdirSync(legacyFileOf(ws(), 'publish-queue'), { recursive: true }); // a folder where the file belongs
    const value = { entries: [], reserved: ['ads/r.yaml'] };
    await expect(updateWithLegacy('publish-queue', ws(), () => value)).resolves.toEqual(value);
    dualWriteLegacy('publish-queue', ws(), value);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('Altdatei nicht geschrieben'))).toHaveLength(1);
    expect(dataset('publish-queue', ws()).read()).toEqual(value);
  });

  it('two overlapping updates leave the legacy file in the order of the dataset', async () => {
    fs.mkdirSync(ws(), { recursive: true });
    await Promise.all([1, 2, 3, 4, 5].map((n) => updateWithLegacy<unknown[]>('pending-replacements', ws(), (cur) => [...(cur ?? []), { old_id: n, new_id: n + 1, title: String(n), at: AT }])));
    const stored = dataset<{ old_id: number }[]>('pending-replacements', ws()).read();
    expect(stored?.map((r) => r.old_id)).toEqual([1, 2, 3, 4, 5]);
    expect(JSON.parse(fs.readFileSync(legacyFileOf(ws(), 'pending-replacements'), 'utf-8'))).toEqual(stored);
  });
});

describe('secrets and account data are written private', () => {
  it('every dataset with a mode writes its file 0600', async () => {
    const ws = path.join(root, 'users', 'anna');
    fs.mkdirSync(ws, { recursive: true });
    for (const c of CASES) {
      await dataset(c.name, ws).write(c.expected as never);
      const file = path.join(c.scope === 'global' ? root : ws, '.data', `${c.name}.json`);
      expect(fs.statSync(file).mode & 0o777, c.name).toBe(0o600);
    }
  });
});
