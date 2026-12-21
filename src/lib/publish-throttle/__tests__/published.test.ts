import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { Job } from '@/types/bot';
import { publishedFiles, trimForRerun, unpublishedFiles } from '../published';
import { readPublishLog, readQueue, writeQueue } from '../store';

const SINCE = '2026-12-13T10:00:00.000Z';
let ws: string;

const writeAd = (name: string, fields: Record<string, unknown>): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, ...fields }));
  return rel;
};

const job = (files: string[], command = 'publish --ads=all'): Job => ({
  job_id: 'j', command, status: 'failed', started_at: SINCE, output: '', workspace: ws, files,
}) as Job;

beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'published-')); });
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('publishedFiles', () => {
  it('counts an ad with an id that was created or updated since the run began', async () => {
    const fresh = writeAd('fresh', { id: 1, created_on: '2026-12-13T10:05:00.000Z', updated_on: '2026-12-13T10:05:00.000Z' });
    const republished = writeAd('again', { id: 2, created_on: '2025-01-01T00:00:00.000Z', updated_on: '2026-12-13T10:30:00.000Z' });
    expect(publishedFiles(ws, [fresh, republished], SINCE)).toEqual([fresh, republished]);
  });

  it('ignores ads without an id, with older dates, or missing files', async () => {
    const noId = writeAd('noid', { created_on: '2026-12-13T10:05:00.000Z' });
    const old = writeAd('old', { id: 3, created_on: '2025-01-01T00:00:00.000Z', updated_on: '2026-12-13T09:59:59.000Z' });
    expect(publishedFiles(ws, [noId, old, 'ads/ad_gone.yaml'], SINCE)).toEqual([]);
  });

  it('reads a date the YAML parser turned into a Date', async () => {
    const rel = `ads/ad_dated.yaml`;
    fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), 'title: d\nid: 4\nupdated_on: 2026-12-13T11:00:00Z\n');
    expect(publishedFiles(ws, [rel], SINCE)).toEqual([rel]);
  });
});

describe('unpublishedFiles', () => {
  it('is null without stored files or a start time (nothing to trim)', async () => {
    expect(unpublishedFiles(ws, undefined, SINCE)).toBeNull();
    expect(unpublishedFiles(ws, ['ads/ad_a.yaml'], undefined)).toBeNull();
  });
});

describe('trimForRerun', () => {
  it('drops the published ads from job.files and logs it', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    const open = writeAd('open', { id: 2, updated_on: '2020-01-01T00:00:00.000Z' });
    const j = job([done, open]);
    expect(await trimForRerun(j)).toBe(true);
    expect(j.files).toEqual([open]);
    expect(j.output).toContain('[Limit] 1 Anzeige bereits veröffentlicht – nicht erneut gesendet');
  });

  it('says no re-run when every ad was published, and logs why', async () => {
    const j = job([writeAd('a', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' })]);
    expect(await trimForRerun(j)).toBe(false);
    expect(j.output).toContain('[Limit] alle Anzeigen bereits veröffentlicht – kein erneuter Lauf');
    expect(j).toMatchObject({ status: 'completed', exit_code: 0 });
  });

  it('leaves other commands and jobs without files alone', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    expect(await trimForRerun(job([done], 'update --ads=all'))).toBe(true);
    const noFiles = job([]);
    noFiles.files = undefined;
    expect(await trimForRerun(noFiles)).toBe(true);
  });
});

describe('trimForRerun settles what the earlier attempt published', () => {
  beforeEach(() => { process.env.BOT_DIR = ws; });
  afterEach(() => { delete process.env.BOT_DIR; });

  it('takes the published files out of reserved and records them in the publish log', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    const open = writeAd('open', { id: 2, updated_on: '2020-01-01T00:00:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [done, open] });
    expect(await trimForRerun(job([done, open]))).toBe(true);
    expect(readQueue(ws).reserved).toEqual([open]);
    expect(readPublishLog()).toMatchObject([{ workspace: ws, count: 1 }]);
  });

  it('records files only once: a second trim of the same job finds nothing reserved any more', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [done] });
    const j = job([done]);
    expect(await trimForRerun(j)).toBe(false);
    expect(await trimForRerun(j)).toBe(false);
    expect(readPublishLog()).toHaveLength(1);
    expect(j.output.match(/kein erneuter Lauf/g)).toHaveLength(1);
  });
});

describe('a republished ad that the bot renamed', () => {
  beforeEach(() => { process.env.BOT_DIR = ws; });
  afterEach(() => { delete process.env.BOT_DIR; });

  const entry = (file: string, adId?: number) => ({
    file, kind: 'due' as const, enqueuedAt: SINCE, feesConfirmed: true, inGeneralQuota: true, keepOld: false, source: 'manual' as const, ...(adId === undefined ? {} : { adId }),
  });
  // The bot's lines after a republish: the old paths are gone, the files carry the new id.
  const renameLine = (oldId: number, newId: number) => `2026-12-13 10:05:00,000 [INFO] Lokale Pfadumbenennung (ID ${oldId} -> ID ${newId}): ad file\n`;
  const publishedLine = (id: number) => `2026-12-13 10:05:00,000 [INFO]  -> ERFOLG: Anzeige mit ID ${id} veröffentlicht\n`;
  // Like the bot: ad_100.yaml becomes ad_200.yaml.
  const renameAd = (fromId: number, toId: number) => {
    fs.renameSync(path.join(ws, `ads/ad_${fromId}.yaml`), path.join(ws, `ads/ad_${toId}.yaml`));
  };
  const dueAd = (id: number): string => writeAd(String(id), { id });

  it('counts the vanished file through the rename line of its queued ad id', async () => {
    const renamed = dueAd(100);
    const open = writeAd('open', { id: 5, updated_on: '2020-01-01T00:00:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [renamed, open], reservedEntries: [entry(renamed, 100), entry(open, 5)] });
    renameAd(100, 200);
    const attempt = renameLine(100, 200) + publishedLine(200);
    expect(publishedFiles(ws, [renamed, open], SINCE, attempt)).toEqual([renamed]);
    expect(unpublishedFiles(ws, [renamed, open], SINCE, attempt)).toEqual([open]);
  });

  it('matches the YAML id the bot names when it differs from the file name id', async () => {
    const renamed = dueAd(100);
    await writeQueue(ws, { entries: [], reserved: [renamed], reservedEntries: [entry(renamed, 300)] });
    renameAd(100, 200);
    expect(publishedFiles(ws, [renamed], SINCE, '[INFO] Lokale Pfadumbenennung (ID 100 -> ID 200 (YAML had ID 300)): ad file\n')).toEqual([renamed]);
  });

  it('falls back to the publish confirmations when the file vanished without a rename line', async () => {
    const gone = dueAd(100);
    const alsoGone = dueAd(101);
    await writeQueue(ws, { entries: [], reserved: [gone, alsoGone], reservedEntries: [entry(gone, 100), entry(alsoGone, 101)] });
    fs.rmSync(path.join(ws, gone));
    fs.rmSync(path.join(ws, alsoGone));
    expect(publishedFiles(ws, [gone, alsoGone], SINCE, publishedLine(900))).toEqual([gone]);
    expect(publishedFiles(ws, [gone, alsoGone], SINCE, '')).toEqual([]);
  });

  it('does not count a vanished file whose ad was not renamed in this log', async () => {
    const gone = dueAd(100);
    await writeQueue(ws, { entries: [], reserved: [gone], reservedEntries: [entry(gone, 100)] });
    fs.rmSync(path.join(ws, gone));
    expect(publishedFiles(ws, [gone], SINCE, renameLine(555, 556))).toEqual([]);
  });

  it('trimForRerun drops a renamed published file from job.files, settles it and counts it', async () => {
    const renamed = dueAd(100);
    const open = writeAd('open', { id: 5, updated_on: '2020-01-01T00:00:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [renamed, open], reservedEntries: [entry(renamed, 100), entry(open, 5)] });
    renameAd(100, 200);
    const j = job([renamed, open]);
    j.output = renameLine(100, 200) + publishedLine(200);
    expect(await trimForRerun(j)).toBe(true);
    expect(j.files).toEqual([open]);
    expect(readQueue(ws).reserved).toEqual([open]);
    expect(readPublishLog()).toMatchObject([{ workspace: ws, count: 1 }]);
  });
});
