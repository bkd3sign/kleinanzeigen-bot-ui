import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

// The fresh Kleinanzeigen state fetch after a publish is a network call; nothing here depends on it.
vi.mock('@/lib/stats/sync-flight', () => ({ syncKaState: vi.fn(async () => ({ status: 'ok', ads: [] })) }));
import { clearKaDrafts, markKaDrafts, parseDraftLine, readKaDrafts } from '../ka-drafts';
import { buildAdList } from '../ad-list';
import { onJobCompleted } from '@/lib/bot/hooks';
import { jobs } from '@/lib/bot/jobs';
import type { Job } from '@/types/bot';
import { seedDataset } from '@/lib/store/__tests__/seed';

const ts = '2026-12-04 10:00:00,000';
let root: string;
let nextId = 0;

const writeAd = (workspace: string, name: string, fields: Record<string, unknown> = {}): string => {
  const rel = `ads/${name}/ad_${name}.yaml`;
  fs.mkdirSync(path.join(workspace, 'ads', name), { recursive: true });
  fs.writeFileSync(path.join(workspace, rel), yaml.dump({ title: name.toUpperCase(), category: '161/173', ...fields }));
  return rel;
};

function finishedJob(workspace: string, command: string, exitCode: number, lines: string[], files?: string[]): Job {
  const job: Job = {
    job_id: `draft-${nextId++}`, command, status: exitCode === 0 ? 'completed' : 'completed_with_errors',
    started_at: new Date(Date.now() - 60_000).toISOString(), finished_at: new Date().toISOString(),
    exit_code: exitCode, output: lines.join('\n'), user_id: '', workspace, files,
  };
  jobs.set(job.job_id, job);
  return job;
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-drafts-'));
  process.env.BOT_DIR = root;
});
afterEach(async () => {
  fs.rmSync(root, { recursive: true, force: true });
  jobs.clear();
  delete process.env.BOT_DIR;
});

describe('sidecar', () => {
  it('reads nothing from a missing or broken note', async () => {
    expect(readKaDrafts(root)).toEqual({});
    fs.mkdirSync(path.join(root, '.data'));
    fs.writeFileSync(path.join(root, '.data', 'ka-drafts.json'), '{broken');
    expect(readKaDrafts(root)).toEqual({});
    seedDataset(root, 'ka-drafts', { 'ads/a.yaml': { saved_at: 1 }, 'ads/b.yaml': { saved_at: 'x', title: 'B' } });
    expect(Object.keys(readKaDrafts(root))).toEqual(['ads/b.yaml']);
  });

  it('marks, replaces and clears; the file is private to the owner', async () => {
    await markKaDrafts(root, { 'ads/a.yaml': { saved_at: '2026-12-04T10:00:00Z', title: 'A' } });
    await markKaDrafts(root, { 'ads/b.yaml': { saved_at: '2026-12-04T10:01:00Z', title: 'B', uncertain: true } });
    expect(Object.keys(readKaDrafts(root)).sort()).toEqual(['ads/a.yaml', 'ads/b.yaml']);
    expect(fs.statSync(path.join(root, '.data', 'ka-drafts.json')).mode & 0o777).toBe(0o600);
    await clearKaDrafts(root, ['ads/a.yaml', 'ads/none.yaml']);
    expect(Object.keys(readKaDrafts(root))).toEqual(['ads/b.yaml']);
  });

  it('keys are NFC: a decomposed key matches its composed form', async () => {
    await markKaDrafts(root, { 'ads/Mu\u0308hle.yaml': { saved_at: 'x', title: 'M' } });
    expect(Object.keys(readKaDrafts(root))).toEqual(['ads/M\u00fchle.yaml']);
  });

  it('keeps each workspace separate', async () => {
    const other = path.join(root, 'users', 'b');
    fs.mkdirSync(other, { recursive: true });
    await markKaDrafts(root, { 'ads/a.yaml': { saved_at: 'x', title: 'A' } });
    expect(readKaDrafts(other)).toEqual({});
  });
});

describe('parseDraftLine', () => {
  it('reads the bot lines (console brackets, log quotes, English)', async () => {
    const parse = (line: string) => { const r = parseDraftLine(`${ts} ${line}`); return r && [r.kind, r.title, r.reason]; };
    expect(parse('[INFO]  -> ERFOLG: Entwurf für [Fahrradlampe LED] gespeichert')).toEqual(['saved', 'Fahrradlampe LED', '']);
    expect(parse("[INFO]  -> ERFOLG: Entwurf für 'Stuhl' gespeichert")).toEqual(['saved', 'Stuhl', '']);
    expect(parse('[FEHLER] Der Entwurf für [Tisch] wurde möglicherweise gespeichert (Timeout). Prüfe deine Entwürfe, bevor du es erneut versuchst.')).toEqual(['uncertain', 'Tisch', '']);
    expect(parse('[FEHLER] Entwurf für [Bank] konnte nicht gespeichert werden: Kategorie fehlt')).toEqual(['failed', 'Bank', 'Kategorie fehlt']);
    expect(parse('[INFO]  -> SUCCESS: draft saved for [Lamp]')).toEqual(['saved', 'Lamp', '']);
    expect(parse('[ERROR] Draft for [Desk] may have been saved (timeout). Check your drafts before retrying.')).toEqual(['uncertain', 'Desk', '']);
    expect(parse('[ERROR] Could not save draft for [Bench]: no category')).toEqual(['failed', 'Bench', 'no category']);
    expect(parse('[INFO] Speichere Entwurf für Anzeige [Fahrradlampe LED]...')).toBeUndefined();
    expect(parse('[INFO] FERTIG: 2 Entwürfe gespeichert (1 fehlgeschlagen)')).toBeUndefined();
  });

  it('keeps brackets inside a title', async () => {
    expect(parseDraftLine(`${ts} [INFO]  -> ERFOLG: Entwurf für [Lampe [LED] 2er-Set] gespeichert`)?.title).toBe('Lampe [LED] 2er-Set');
  });
});

describe.each([
  ['single user', () => root],
  ['multi user', () => path.join(root, 'users', 'owner')],
])('draft and publish runs, %s', (_name, workspaceOf) => {
  it('marks the saved ad, with uncertain for the unconfirmed one, and shows it in the ad list', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a'); const b = writeAd(ws, 'b'); writeAd(ws, 'c');
    const job = finishedJob(ws, 'draft --ads=new', 1, [
      `${ts} [INFO]  -> ERFOLG: Entwurf für [A] gespeichert`,
      `${ts} [FEHLER] Der Entwurf für [B] wurde möglicherweise gespeichert (x). Prüfe deine Entwürfe, bevor du es erneut versuchst.`,
    ], [a, b]);
    await onJobCompleted(job.job_id, job.command, ws);
    const marks = readKaDrafts(ws);
    expect(Object.keys(marks).sort()).toEqual([a, b]);
    expect(marks[a]).toMatchObject({ title: 'A' });
    expect(marks[a].uncertain).toBeUndefined();
    expect(marks[b]).toMatchObject({ title: 'B', uncertain: true });
    const items = buildAdList(ws, { migrate: false }).ads.map((x) => x.item);
    expect(items.find((i) => i.file === a)?.ka_draft?.title).toBe('A');
    expect(items.find((i) => i.file.endsWith('ad_c.yaml'))?.ka_draft).toBeUndefined();
  });

  it('without files it matches the titles against the new ads of the workspace and skips published ones', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a'); writeAd(ws, 'live', { id: 7, title: 'A' });
    const job = finishedJob(ws, 'draft --ads=new', 0, [`${ts} [INFO]  -> ERFOLG: Entwurf für [A] gespeichert`]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(Object.keys(readKaDrafts(ws))).toEqual([a]);
  });

  it('a failed draft leaves no mark', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a');
    const job = finishedJob(ws, 'draft --ads=new', 1, [`${ts} [FEHLER] Entwurf für [A] konnte nicht gespeichert werden: x`], [a]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(readKaDrafts(ws)).toEqual({});
  });

  it('a publish of a marked ad asks to delete the draft by hand and clears the mark', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a');
    await markKaDrafts(ws, { [a]: { saved_at: '2026-12-04T10:00:00Z', title: 'A' } });
    fs.writeFileSync(path.join(ws, a), yaml.dump({ title: 'A', category: '161/173', id: 99 }));
    const job = finishedJob(ws, 'publish --ads=new', 0, [`${ts} [INFO]  -> ERFOLG: Anzeige [A] veröffentlicht`]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(job.output).toContain("Entwurf bei Kleinanzeigen bitte selbst löschen: 'A'");
    expect(readKaDrafts(ws)).toEqual({});
  });

  it('a publish that did not publish the marked ad leaves the mark and logs nothing', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a'); writeAd(ws, 'b');
    await markKaDrafts(ws, { [a]: { saved_at: '2026-12-04T10:00:00Z', title: 'A' } });
    const job = finishedJob(ws, 'publish --ads=new', 0, [`${ts} [INFO]  -> ERFOLG: Anzeige [B] veröffentlicht`]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(job.output).not.toContain('selbst löschen');
    expect(Object.keys(readKaDrafts(ws))).toEqual([a]);
  });

  it('pairs each outcome with the file of its processing line: two ads with one title, one failed, one saved → only the saved one is marked', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a', { title: 'Lampe' }); const b = writeAd(ws, 'b', { title: 'Lampe' });
    const job = finishedJob(ws, 'draft --ads=new', 1, [
      `${ts} [INFO] Verarbeite 1/2: [Lampe] aus [${a}]...`,
      `${ts} [FEHLER] Entwurf für [Lampe] konnte nicht gespeichert werden: x`,
      `${ts} [INFO] Verarbeite 2/2: [Lampe] aus [${b}]...`,
      `${ts} [INFO]  -> ERFOLG: Entwurf für [Lampe] gespeichert`,
    ], [a, b]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(Object.keys(readKaDrafts(ws))).toEqual([b]);
  });

  it('an unconfirmed draft that gets published asks to check and delete it', async () => {
    const ws = workspaceOf();
    const a = writeAd(ws, 'a');
    await markKaDrafts(ws, { [a]: { saved_at: '2026-12-04T10:00:00Z', title: 'A', uncertain: true } });
    fs.writeFileSync(path.join(ws, a), yaml.dump({ title: 'A', category: '161/173', id: 99 }));
    const job = finishedJob(ws, 'publish --ads=new', 0, [`${ts} [INFO]  -> ERFOLG: Anzeige [A] veröffentlicht`]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(job.output).toContain("Entwurf bei Kleinanzeigen prüfen und ggf. selbst löschen: 'A'");
    expect(readKaDrafts(ws)).toEqual({});
  });

  it('finds a marked file stored with a decomposed name', async () => {
    const ws = workspaceOf();
    const nfd = 'ads/Mu\u0308hle/ad_Mu\u0308hle.yaml';
    fs.mkdirSync(path.join(ws, 'ads', 'Mu\u0308hle'), { recursive: true });
    fs.writeFileSync(path.join(ws, nfd), yaml.dump({ title: 'Mühle', category: '161/173', id: 5 }));
    await markKaDrafts(ws, { [nfd.normalize('NFC')]: { saved_at: '2026-12-04T10:00:00Z', title: 'Mühle' } });
    const job = finishedJob(ws, 'publish --ads=new', 0, [`${ts} [INFO]  -> ERFOLG: Anzeige [Mühle] veröffentlicht`]);
    await onJobCompleted(job.job_id, job.command, ws);
    expect(job.output).toContain("selbst löschen: 'Mühle'");
  });
});
