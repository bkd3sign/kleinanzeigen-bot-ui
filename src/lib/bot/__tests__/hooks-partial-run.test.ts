import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

// The fresh Kleinanzeigen state fetch is a network call: only whether it is requested matters here.
vi.mock('@/lib/stats/sync-flight', () => ({
  syncKaState: vi.fn(async () => ({ status: 'ok', ads: [] })),
}));
import { syncKaState } from '@/lib/stats/sync-flight';
import { onJobCompleted, readLastDownloadAll } from '../hooks';
import { setSetting } from '@/lib/store/settings';
import { readPendingReplacements } from '../retained-old-ads';
import { jobs } from '../jobs';
import type { Job } from '@/types/bot';
import { seedAdStats } from '@/lib/store/__tests__/seed';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { loadEvents, loadRounds } from '@/lib/store/views/ad-stats';

const readCurrentAds = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'ad-stats', 'current.json'), 'utf-8')).value.ads as Record<string, { deleted_at?: string; last_title?: string }>;

const ts = '2026-12-04 10:00:00,000';
const OK = `${ts} [INFO]  -> ERFOLG: Anzeige [Stuhl] (ID: 1) gelöscht`;
const FAIL = `${ts} [FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Lampe] (ID: 2) konnte nicht gelöscht werden: HTTP 500`;
const EXTEND_FAIL = `${ts} [FEHLER]  -> FEHLER: Kostenlose Verlängerungsoption für Anzeigen-ID 2 konnte nicht bestätigt werden`;

let root: string;
let nextId = 0;

function writeAd(workspace: string, folder: string, id: number): void {
  const file = path.join(workspace, 'ads', folder, `${folder}.yaml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump({ title: folder, id, category: '161/173' }));
}

function finishedJob(workspace: string, command: string, exitCode: number, lines: string[]): string {
  const jobId = `partial-${nextId++}`;
  const job: Job = {
    job_id: jobId,
    command,
    status: exitCode === 0 ? 'completed' : 'completed_with_errors',
    started_at: new Date(Date.now() - 60_000).toISOString(),
    finished_at: new Date().toISOString(),
    exit_code: exitCode,
    output: lines.join('\n'),
    user_id: '',
    workspace,
  };
  jobs.set(jobId, job);
  return jobId;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'partial-run-'));
  delete process.env.BOT_DIR;
  vi.mocked(syncKaState).mockClear();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  jobs.clear();
  delete process.env.BOT_DIR;
});

// Single user: the workspace is BOT_DIR. Multi user: a subfolder of it.
const layouts: [string, () => string][] = [
  ['single user (workspace is BOT_DIR)', () => { process.env.BOT_DIR = root; return root; }],
  ['multi user (workspace below BOT_DIR)', () => { process.env.BOT_DIR = root; return path.join(root, 'users', 'owner'); }],
];

describe.each(layouts)('post-job sync after a partly failed run, %s', (_name, setup) => {
  it('delete exit 1 with one success refreshes the online ids and syncs once', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_lamp', 2);
    const jobId = finishedJob(workspace, 'delete --ads=1,2', 1, [OK, FAIL, `${ts} [INFO] FERTIG: 1 von 2 Anzeigen gelöscht`]);
    await onJobCompleted(jobId, 'delete --ads=1,2', workspace);
    expect(syncKaState).toHaveBeenCalledTimes(1);
    expect(readLastDownloadAll(workspace)?.ids).toEqual([2]);
  });

  it('delete exit 1 without a success does not sync', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_lamp', 2);
    const jobId = finishedJob(workspace, 'delete --ads=2', 1, [FAIL]);
    await onJobCompleted(jobId, 'delete --ads=2', workspace);
    expect(syncKaState).not.toHaveBeenCalled();
    expect(readLastDownloadAll(workspace)).toBeNull();
  });

  it('extend exit 0 with a failure line still syncs', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_lamp', 2);
    const jobId = finishedJob(workspace, 'extend --ads=2', 0, [EXTEND_FAIL]);
    await onJobCompleted(jobId, 'extend --ads=2', workspace);
    expect(syncKaState).toHaveBeenCalledTimes(1);
  });

  it('publish exit 1 without a summary but with a success line refreshes and syncs', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_lamp', 2);
    const jobId = finishedJob(workspace, 'publish --ads=due', 1, [OK]);
    await onJobCompleted(jobId, 'publish --ads=due', workspace);
    expect(syncKaState).toHaveBeenCalledTimes(1);
    expect(readLastDownloadAll(workspace)?.ids).toEqual([2]);
  });

  it('publish exit 1 without a summary and without a success does not sync', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_lamp', 2);
    const jobId = finishedJob(workspace, 'publish --ads=due', 1, [`${ts} [FEHLER] Alle 3 Versuche fehlgeschlagen für [Lampe]: x. Überspringe Anzeige.`]);
    await onJobCompleted(jobId, 'publish --ads=due', workspace);
    expect(syncKaState).not.toHaveBeenCalled();
  });

  // The GUI counted free slots Kleinanzeigen did not see: a run that reached the order form refreshes the quota count.
  it('publish stopped at the order form syncs although nothing was published', async () => {
    const workspace = setup();
    const jobId = finishedJob(workspace, 'publish --ads=new', 143, [
      `${ts} [WARNUNG] # Bestellformular gefunden! Bitte mit der Bezahlung fortfahren.`,
      '[Kontingent] Kleinanzeigen verlangt eine Bezahlung – Lauf beendet, der Bot bezahlt nie.',
    ]);
    await onJobCompleted(jobId, 'publish --ads=new', workspace);
    expect(syncKaState).toHaveBeenCalledTimes(1);
  });

  it('extend exit 1 without a success does not sync', async () => {
    const workspace = setup();
    const jobId = finishedJob(workspace, 'extend --ads=2', 1, [EXTEND_FAIL]);
    await onJobCompleted(jobId, 'extend --ads=2', workspace);
    expect(syncKaState).not.toHaveBeenCalled();
  });
});

describe.each(layouts)('delete --ads=online-all, %s', (_name, setup) => {
  it('takes the confirmed ads out of the online list and the stats, although Kleinanzeigen then lists nothing', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_chair', 1);
    writeAd(workspace, 'ad_lamp', 2);
    fs.mkdirSync(workspace, { recursive: true });
    await setSetting(workspace, 'download.lastAll', { timestamp: '', ids: [1, 2, 3] });
    const entry = (state: string) => ({ current: { views: 1, watchlist: 0, replies: 0, state, expires_at: null, activated_at: null }, history: {} });
    seedAdStats(workspace, { last_updated: '2026-12-05T10:00:00.000Z', ads: { 1: entry('active'), 2: entry('paused'), 3: entry('active') } });
    const lines = [
      `${ts} [INFO] 2 Anzeigen online zum Löschen gefunden`,
      `${ts} [INFO] Verarbeite 1/2: [Stuhl] (ID: 1)...`,
      `${ts} [INFO]  -> ERFOLG: Anzeige [Stuhl] (ID: 1) gelöscht`,
      `${ts} [INFO] Verarbeite 2/2: [Lampe] (ID: 2)...`,
      `${ts} [INFO]  -> ERFOLG: Anzeige [Lampe] (ID: 2) gelöscht`,
      `${ts} [INFO] FERTIG: 2 von 2 Anzeigen gelöscht`,
    ];
    const jobId = finishedJob(workspace, 'delete --ads=online-all', 0, lines);
    await onJobCompleted(jobId, 'delete --ads=online-all', workspace);
    expect(readLastDownloadAll(workspace)?.ids).toEqual([3]);
    expect(Object.keys(loadStats(workspace).ads)).toEqual(['3']);
    // the confirmed ads keep their daily values and last title, they are only marked deleted
    expect(readCurrentAds(workspace)['1'].deleted_at).toEqual(expect.any(String));
    expect(jobs.get(jobId)?.output).toContain('2 gelöschte Anzeigen aus dem Online-Stand entfernt');
  });
});

describe.each(layouts)('publish that kept an old copy online, %s', (_name, setup) => {
  it('puts the kept copy on the job and into the workspace reminder list', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_bike', 21);
    const line = `${ts} [WARNUNG] Alte Anzeige 11 für [Fahrrad] bleibt erhalten: Ersatzanzeige 21 ist nicht als aktiv bestätigt.`;
    const jobId = finishedJob(workspace, 'publish --ads=due', 0, [line, `${ts} [INFO] FERTIG: 1 Anzeige (erneut) veröffentlicht`]);
    await onJobCompleted(jobId, 'publish --ads=due', workspace);
    expect(jobs.get(jobId)?.retained_old_ads).toMatchObject([{ old_id: 11, new_id: 21, title: 'Fahrrad' }]);
    expect(readPendingReplacements(workspace).map((i) => i.old_id)).toEqual([11]);
  });

  it('stores the reposts the bot reported (old id → new id) once, with the closing round of the old id', async () => {
    const workspace = setup();
    writeAd(workspace, 'ad_bike', 22);
    const lines = [
      `${ts} [INFO] Lokale Pfadumbenennung (ID 11 -> ID 22): ad_11 -> ad_22`,
      `${ts} [INFO] FERTIG: 1 Anzeige (erneut) veröffentlicht`,
    ];
    const jobId = finishedJob(workspace, 'publish --ads=due', 0, lines);
    await onJobCompleted(jobId, 'publish --ads=due', workspace);
    expect(loadEvents(workspace).map(({ from, to, round }) => ({ from, to, round }))).toEqual([{ from: 11, to: 22, round: 1 }]);
    expect(loadRounds(workspace)).toEqual([{ id: 11, chain: 11, start: null, end: expect.any(String) }]);
    const again = finishedJob(workspace, 'publish --ads=due', 0, lines);
    await onJobCompleted(again, 'publish --ads=due', workspace);
    expect(loadEvents(workspace)).toHaveLength(1);
  });
});
