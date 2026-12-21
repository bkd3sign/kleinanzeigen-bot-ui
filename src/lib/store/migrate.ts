import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { allWorkspaces } from '@/lib/push/workspaces';
import { planFiles, readPlanned, targetExists, valueFile } from './dataset';
import type { PartitionedTarget } from './dataset';
import { botDir as defaultBotDir, ensureDir, journal, readJson, removeLeftoverTmp, writeAtomic } from './file';
import { withFileLock } from './lock';
import { readLegacyBytes } from './legacy-read';
import { REGISTRY, SETTINGS } from './registry';
import { getSetting, hasSetting, setSettingIfAbsent } from './settings';
import { LegacyNewerError, type DatasetEntry, type Entry, type SettingEntry } from './types';

const journalSchema = z.object({
  version: z.number(),
  datasets: z.record(
    z.string(),
    z.object({
      status: z.enum(['done', 'failed', 'skipped', 'pending']),
      count: z.number(),
      checksum: z.string(),
      reason: z.string().optional(),
      at: z.string(),
    }),
  ),
});
type Journal = z.infer<typeof journalSchema>;
type JournalRecord = Journal['datasets'][string];

const JOURNAL_VERSION = 1;

export interface WorkspaceReport {
  workspace: string;
  migrated: number;
  failed: number;
  skipped: number;
}

export interface MigrationReport {
  workspaces: WorkspaceReport[];
  migrated: number;
  failed: number;
}

export interface MigrateOptions {
  botDir?: string;
  /** Defaults to every workspace of the installation. */
  workspaces?: string[];
  /** Defaults to the registry. */
  entries?: DatasetEntry<unknown>[];
  /** Settings keys with a legacy file; defaults to the registry. */
  settings?: SettingEntry<unknown>[];
  /** Called after each dataset or key of a workspace was handled; a throw aborts the run like a crash. */
  afterDataset?: (name: string, workspace: string) => void;
}

type Migratable = DatasetEntry<unknown> & {
  legacy: {
    file: string;
    read(ws: string): unknown;
    toTarget(raw: unknown): unknown;
    count(raw: unknown): number;
    countTarget?(target: unknown): number;
  };
};

function migratable(e: DatasetEntry<unknown>): e is Migratable {
  const l = e.legacy;
  return !!(l?.file && l.read && l.toTarget && l.count);
}

/** JSON with sorted keys, so equal values give equal text. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter(k => o[k] !== undefined)
      .sort()
      .map(k => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** The target as the files will hold it: JSON round trip, entries of month datasets ordered by `at`. */
function normalise(entry: DatasetEntry<unknown>, target: unknown): unknown {
  const plain = JSON.parse(JSON.stringify(target ?? null)) as unknown;
  if (entry.partition !== 'month') return plain;
  const p = plain as PartitionedTarget;
  return { ...p, entries: [...p.entries].sort((a: Entry, b: Entry) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) };
}

const journalFile = (root: string) => path.join(root, '.data', 'migration.json');

async function record(root: string, name: string, rec: Omit<JournalRecord, 'at'>): Promise<void> {
  const file = journalFile(root);
  await withFileLock(file, () => {
    const j = readJson(file, journalSchema) ?? { version: JOURNAL_VERSION, datasets: {} };
    if (j.version > JOURNAL_VERSION) return;
    const prev = j.datasets[name];
    if (prev && prev.status === rec.status && prev.count === rec.count && prev.checksum === rec.checksum && prev.reason === rec.reason) return;
    j.datasets[name] = { ...rec, at: new Date().toISOString() };
    writeAtomic(file, `${JSON.stringify(j, null, 2)}\n`);
  });
}

/**
 * Journal a dataset as handled although its legacy file is still there: a cleared history must not be imported again.
 * The legacy file itself stays untouched.
 */
export function markDatasetCleared(root: string, name: string): Promise<void> {
  return record(root, name, { status: 'done', count: 0, checksum: '', reason: 'Verlauf gelöscht' });
}

/** Datasets of one scope root whose last migration attempt failed; their legacy file stays in use. */
export function failedMigrations(root: string): { name: string; reason: string | null; at: string }[] {
  let j: Journal | null;
  try {
    j = readJson(journalFile(root), journalSchema);
  } catch {
    return []; // unreadable: journaled by the reader
  }
  if (!j) return [];
  return Object.entries(j.datasets)
    .filter(([, rec]) => rec.status === 'failed')
    .map(([name, rec]) => ({ name, reason: rec.reason ?? null, at: rec.at }));
}

/**
 * Whether the hand-over of a dataset (or settings key) from its legacy file is unfinished: failed or interrupted.
 * The legacy file is then the only complete copy, so nothing may write over it.
 */
export function handoverIncomplete(root: string, name: string): boolean {
  const status = readJson(journalFile(root), journalSchema)?.datasets[name]?.status;
  return status === 'failed' || status === 'pending';
}

type Outcome = 'done' | 'failed' | 'skipped' | 'previous';

const warnedNewerJournal = new Set<string>();

function abort(name: string, reason: string): void {
  console.warn(`[Kompatibilität] ${name}: Übernahme abgebrochen (${reason})`);
}

/** Copy a broken legacy file to `.data/broken/`; the original stays in place, the same content is copied once. */
function quarantineCopy(entry: { name: string; legacy: { file: string } }, root: string): void {
  try {
    const bytes = readLegacyBytes(root, entry.legacy.file);
    if (!bytes) return;
    const dest = path.join(root, '.data', 'broken', `${entry.name}-${sha256(bytes).slice(0, 12)}.json`);
    if (fs.existsSync(dest)) return;
    ensureDir(dest);
    fs.writeFileSync(dest, bytes, { mode: 0o600 });
    journal(journalFile(root), 'legacy-quarantined', { dataset: entry.name });
  } catch {
    // the file vanished or cannot be read: the journal entry still says it failed
  }
}

/**
 * A target exists although a legacy file is there. A finished or skipped hand-over just records that the target wins.
 * A failed one cannot be merged (the target came from a writer after the failure): it resolves once the legacy file
 * is gone or reads cleanly again, otherwise it stays failed and the reason is logged on every start.
 */
async function resolveTargetFirst(
  entry: { legacy: { file: string; read(arg: string): unknown } },
  name: string,
  root: string,
  readArg: string,
  prev: JournalRecord | undefined,
  finish: (status: 'skipped', reason: string) => Promise<Outcome>,
): Promise<Outcome> {
  if (prev?.status !== 'failed') return finish('skipped', 'Ziel vorhanden');
  try {
    if (!readLegacyBytes(root, entry.legacy.file)) return finish('skipped', 'Quelldatei entfernt');
    entry.legacy.read(readArg);
    return finish('skipped', 'Ziel vorhanden');
  } catch (err) {
    if (err instanceof LegacyNewerError) return finish('skipped', 'Neuere Version');
    abort(name, `${prev.reason ?? 'Fehler'}, Quelldatei weiter nicht lesbar, alte Datei bleibt erhalten`);
    return 'failed';
  }
}

async function migrateOne(entry: Migratable, ws: string, root: string, prev: JournalRecord | undefined): Promise<Outcome> {
  const { name } = entry;
  if (prev?.status === 'done') return 'previous';
  const resuming = prev?.status === 'pending';
  const finish = async (status: 'skipped', reason: string): Promise<Outcome> => {
    await record(root, name, { status, count: 0, checksum: '', reason });
    return status;
  };
  // A failure that repeats with the same legacy content is journaled again but not logged again.
  const fail = async (reason: string, quarantine = false): Promise<Outcome> => {
    let sum = '';
    try {
      const bytes = readLegacyBytes(root, entry.legacy.file);
      if (bytes) sum = sha256(bytes);
    } catch {
      // no readable legacy file: the empty checksum stands
    }
    const repeated = prev?.status === 'failed' && prev.reason === reason && prev.checksum === sum;
    if (quarantine) quarantineCopy(entry, root);
    if (!repeated) abort(name, reason);
    await record(root, name, { status: 'failed', count: 0, checksum: sum, reason });
    return 'failed';
  };

  // Both exist: the target wins and the legacy file stays as it is.
  const targetWins = () => resolveTargetFirst(entry, name, root, ws, prev, finish);
  if (!resuming && targetExists(entry, root)) return targetWins();

  let raw: unknown;
  try {
    raw = entry.legacy.read(ws);
  } catch (err) {
    if (err instanceof LegacyNewerError) return finish('skipped', 'Neuere Version');
    return fail('Quelldatei defekt', true);
  }
  if (raw === null || raw === undefined) return finish('skipped', 'keine Quelldatei');

  let target: unknown;
  let expected: number;
  let plan: { file: string; text: string }[];
  let checksum: string;
  try {
    target = entry.legacy.toTarget(raw);
    expected = entry.legacy.count(raw);
    const probe = entry.partition === 'month' ? (target as PartitionedTarget).current : target;
    // The parsed result is discarded on purpose: the checksum and the written text come from the target
    // exactly as `toTarget` produced it, so zod defaults or stripping cannot make the compare unstable.
    if (probe !== undefined) entry.schema.parse(probe);
    plan = planFiles(entry, root, target);
    checksum = sha256(canonical(normalise(entry, target)));
  } catch (err) {
    if (err instanceof LegacyNewerError) return finish('skipped', 'Neuere Version');
    return fail('Quelldatei ungültig', true);
  }

  return withFileLock(valueFile(entry, root), async (): Promise<Outcome> => {
    // A writer through the store may have created the target while this run waited for the lock.
    if (!resuming && targetExists(entry, root)) return targetWins();
    await record(root, name, { status: 'pending', count: expected, checksum, reason: 'in Arbeit' });
    const temps: string[] = [];
    const renamed: string[] = [];
    const clean = () => temps.forEach(t => fs.rmSync(t, { force: true }));
    try {
      const texts = new Map<string, string>();
      for (const { file, text } of plan) {
        ensureDir(file);
        const tmp = `${file}.tmp`;
        temps.push(tmp);
        const fd = fs.openSync(tmp, 'w', entry.mode ?? 0o600);
        try {
          fs.writeFileSync(fd, text, 'utf-8');
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        if (entry.mode !== undefined) fs.chmodSync(tmp, entry.mode);
        texts.set(file, fs.readFileSync(tmp, 'utf-8'));
      }
      const back = readPlanned(entry, root, texts);
      const actual = (entry.legacy.countTarget ?? entry.legacy.count)(back);
      if (actual !== expected) {
        clean();
        return fail('Zählung weicht ab');
      }
      if (sha256(canonical(back)) !== checksum) {
        clean();
        return fail('Prüfsumme weicht ab');
      }
      for (const { file } of plan) {
        fs.renameSync(`${file}.tmp`, file);
        renamed.push(file);
      }
    } catch {
      clean();
      // Files already in place would make a later start see a finished target: take them back so the import is redone.
      for (const file of renamed) fs.rmSync(file, { force: true });
      return fail('Schreiben fehlgeschlagen');
    }
    await record(root, name, { status: 'done', count: expected, checksum });
    return 'done';
  });
}

type MigratableSetting = SettingEntry<unknown> & { legacy: Migratable['legacy'] };

function settingMigratable(e: SettingEntry<unknown>): e is MigratableSetting {
  const l = e.legacy;
  return !!(l?.file && l.read && l.toTarget && l.count);
}

/** Same journal, compare and quarantine rules as a dataset; the value lands in the scope's `settings.json`. */
async function migrateSetting(entry: MigratableSetting, root: string, prev: JournalRecord | undefined): Promise<Outcome> {
  const name = entry.key;
  if (prev?.status === 'done') return 'previous';
  const resuming = prev?.status === 'pending';
  const quarantined = { name, legacy: entry.legacy };
  const finish = async (status: 'skipped', reason: string): Promise<Outcome> => {
    await record(root, name, { status, count: 0, checksum: '', reason });
    return status;
  };
  const fail = async (reason: string, quarantine = false): Promise<Outcome> => {
    let sum = '';
    try {
      const bytes = readLegacyBytes(root, entry.legacy.file);
      if (bytes) sum = sha256(bytes);
    } catch {
      // no readable legacy file: the empty checksum stands
    }
    const repeated = prev?.status === 'failed' && prev.reason === reason && prev.checksum === sum;
    if (quarantine) quarantineCopy(quarantined, root);
    if (!repeated) abort(name, reason);
    await record(root, name, { status: 'failed', count: 0, checksum: sum, reason });
    return 'failed';
  };

  // A value already in the settings wins; the legacy file stays as it is.
  if (!resuming && hasSetting(root, name)) return resolveTargetFirst(entry, name, root, root, prev, finish);

  let raw: unknown;
  try {
    raw = entry.legacy.read(root);
  } catch (err) {
    if (err instanceof LegacyNewerError) return finish('skipped', 'Neuere Version');
    return fail('Quelldatei defekt', true);
  }
  if (raw === null || raw === undefined) return finish('skipped', 'keine Quelldatei');

  let target: unknown;
  let expected: number;
  let checksum: string;
  try {
    target = JSON.parse(JSON.stringify(entry.legacy.toTarget(raw))) as unknown;
    expected = entry.legacy.count(raw);
    entry.schema.parse(target);
    checksum = sha256(canonical(target));
  } catch (err) {
    if (err instanceof LegacyNewerError) return finish('skipped', 'Neuere Version');
    return fail('Quelldatei ungültig', true);
  }

  await record(root, name, { status: 'pending', count: expected, checksum, reason: 'in Arbeit' });
  try {
    const wrote = await setSettingIfAbsent(root, name, target);
    // A writer through the store came first while this run waited
    if (!wrote && !resuming) {
      if (prev?.status !== 'failed') return finish('skipped', 'Ziel vorhanden');
      await record(root, name, { status: 'failed', count: 0, checksum: prev.checksum, reason: prev.reason });
      return resolveTargetFirst(entry, name, root, root, prev, finish);
    }
    const back = getSetting<unknown>(root, name);
    if ((entry.legacy.countTarget ?? entry.legacy.count)(back) !== expected) return fail('Zählung weicht ab');
    if (sha256(canonical(back)) !== checksum) return fail('Prüfsumme weicht ab');
  } catch {
    return fail('Schreiben fehlgeschlagen');
  }
  await record(root, name, { status: 'done', count: expected, checksum });
  return 'done';
}

/**
 * Move every legacy file of every workspace into its dataset. Results go to `<root>/.data/migration.json`;
 * a dataset that fails keeps its legacy file in use, a finished run changes nothing on the next start.
 */
export async function migrateAll(opts: MigrateOptions = {}): Promise<MigrationReport> {
  const bot = path.resolve(opts.botDir ?? defaultBotDir());
  const entries = (opts.entries ?? REGISTRY).filter(migratable);
  const settings = (opts.settings ?? SETTINGS).filter(settingMigratable);
  const seeded = (opts.settings ?? SETTINGS).filter(s => s.seed);
  const workspaces = [...new Set([bot, ...(opts.workspaces ?? allWorkspaces()).map(w => path.resolve(w))])];
  const report: MigrationReport = { workspaces: [], migrated: 0, failed: 0 };
  const jobs = [
    ...entries.map(entry => ({
      name: entry.name,
      scope: entry.scope,
      run: (ws: string, root: string, prev: JournalRecord | undefined) => migrateOne(entry, ws, root, prev),
    })),
    ...settings.map(entry => ({
      name: entry.key,
      scope: entry.scope,
      run: (_ws: string, root: string, prev: JournalRecord | undefined) => migrateSetting(entry, root, prev),
    })),
  ];

  for (const ws of workspaces) {
    const wsReport: WorkspaceReport = { workspace: ws, migrated: 0, failed: 0, skipped: 0 };
    for (const job of jobs) {
      if (job.scope === 'global' && ws !== bot) continue;
      const root = job.scope === 'global' ? bot : ws;
      let j: Journal | null;
      try {
        j = readJson(journalFile(root), journalSchema);
      } catch {
        // unreadable (permissions, I/O): nothing is handed over now and nothing is written over it
        abort(job.name, 'Journal nicht lesbar');
        wsReport.failed++;
        continue;
      }
      if (j && j.version > JOURNAL_VERSION) {
        if (!warnedNewerJournal.has(journalFile(root))) {
          warnedNewerJournal.add(journalFile(root));
          console.warn('[Kompatibilität] Journal stammt von einer neueren Version, Übernahme übersprungen');
        }
        wsReport.skipped++;
        continue;
      }
      let outcome: Outcome;
      try {
        outcome = await job.run(ws, root, j?.datasets[job.name]);
      } catch {
        abort(job.name, 'unerwarteter Fehler');
        outcome = 'failed';
      }
      if (outcome === 'done') wsReport.migrated++;
      else if (outcome === 'failed') wsReport.failed++;
      else wsReport.skipped++;
      opts.afterDataset?.(job.name, ws);
    }
    // After the legacy files: a key with a seed and still no value gets it once (never on read)
    for (const entry of seeded) {
      if (entry.scope === 'global' && ws !== bot) continue;
      const root = entry.scope === 'global' ? bot : ws;
      try {
        if (hasSetting(root, entry.key)) continue;
        await setSettingIfAbsent(root, entry.key, entry.seed?.());
      } catch {
        abort(entry.key, 'Vorbelegung fehlgeschlagen');
      }
    }
    if (wsReport.migrated + wsReport.failed > 0) {
      console.warn(`[Kompatibilität] ${wsReport.migrated} Datensätze übernommen, ${wsReport.failed} Fehler`);
    }
    report.workspaces.push(wsReport);
    report.migrated += wsReport.migrated;
    report.failed += wsReport.failed;
  }
  return report;
}

/** Remove stale temp files of a crashed write in every `.data/` folder (and its dataset folders). */
export function removeLeftoverTmpEverywhere(workspaces: string[]): void {
  for (const ws of workspaces) {
    const data = path.join(ws, '.data');
    removeLeftoverTmp(data);
    let names: string[] = [];
    try {
      names = fs.readdirSync(data, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    } catch {
      continue;
    }
    for (const name of names) removeLeftoverTmp(path.join(data, name));
  }
}
