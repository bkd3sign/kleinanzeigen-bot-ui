import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import { makeTmpBotDir } from './helpers';
import type { QueueEntry, QueueStop } from '@/types/publish-throttle';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }) }));

const preview: { entries: { file: string; startAt?: string }[]; nextStartAt?: string; stop?: QueueStop } = { entries: [] };
vi.mock('@/lib/publish-throttle/preview', () => ({ previewQueue: () => ({ waiting: preview.entries.length, ...preview }) }));

const NOW = new Date('2026-11-28T08:00:00Z');
// 14:00 UTC is 15:00 in Berlin (winter time)
const START = '2026-11-28T14:00:00Z';

let dir: string;

const entry = (file: string): QueueEntry => ({ file, kind: 'due', enqueuedAt: NOW.toISOString(), feesConfirmed: true, inGeneralQuota: true, keepOld: false, source: 'manual' });
const due = (...files: string[]) => files.map((file, i) => ({ id: String(i + 1), file }));

beforeEach(async () => {
  dir = makeTmpBotDir();
  preview.entries = [];
  preview.nextStartAt = undefined;
  preview.stop = undefined;
  vi.resetModules();
});

afterEach(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

async function body(queued: string[], dueList: { id: string; file: string }[]): Promise<string> {
  const { writeQueue } = await import('@/lib/publish-throttle/store');
  await writeQueue(dir, { entries: queued.map(entry), reserved: [] });
  const { expiryBody } = await import('../expiry-check');
  return expiryBody(dir, dueList, NOW);
}

describe('expiryBody', () => {
  it('names queued ads separately from unplanned ones, with the earliest start', async () => {
    preview.entries = [{ file: 'a/a.yaml', startAt: START }, { file: 'b/b.yaml', startAt: '2026-11-28T16:00:00Z' }];
    expect(await body(['a/a.yaml', 'b/b.yaml'], due('a/a.yaml', 'b/b.yaml', 'c/c.yaml'))).toBe(
      '3 Anzeigen laufen bald ab – 2 davon warten schon (Start 15:00), 1 ist nicht eingeplant.',
    );
  });

  it('uses the plural "sind" and the singular ad wording', async () => {
    preview.entries = [{ file: 'a/a.yaml', startAt: START }];
    expect(await body(['a/a.yaml'], due('a/a.yaml', 'b/b.yaml', 'c/c.yaml'))).toBe(
      '3 Anzeigen laufen bald ab – 1 davon wartet schon (Start 15:00), 2 sind nicht eingeplant.',
    );
    expect(await body(['a/a.yaml'], due('a/a.yaml'))).toBe('1 Anzeige läuft bald ab – 1 davon wartet schon (Start 15:00).');
  });

  it('shows no time for ads waiting behind a stop', async () => {
    preview.entries = [{ file: 'a/a.yaml' }];
    preview.stop = { reason: 'captcha', since: NOW.toISOString() };
    expect(await body(['a/a.yaml'], due('a/a.yaml', 'b/b.yaml'))).toBe(
      '2 Anzeigen laufen bald ab – 1 davon wartet schon (Warteschlange angehalten), 1 ist nicht eingeplant.',
    );
  });

  it('keeps the plain text when none of the expiring ads is queued', async () => {
    preview.entries = [{ file: 'x/x.yaml', startAt: START }];
    expect(await body(['x/x.yaml'], due('a/a.yaml', 'b/b.yaml'))).toBe('2 Anzeigen laufen bald ab – Laufzeit unter „Anzeigen“ verlängern');
    expect(await body([], due('a/a.yaml'))).toBe('1 Anzeige läuft bald ab – Laufzeit unter „Anzeigen“ verlängern');
  });
});
