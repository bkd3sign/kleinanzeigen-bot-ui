import fs from 'fs';
import path from 'path';
import { jobs } from '@/lib/bot/jobs';
import type { Job } from '@/types/bot';
import { findAdFiles, readAd, writeAd } from '@/lib/yaml/ads';
import { readConfig } from '@/lib/yaml/config';
import { loadCatAttrsData, translateAttrValues } from '@/lib/ads/normalize-attributes';
import { computeContentHash } from '@/lib/ads/content-hash';
import { completeAdCategory } from '@/lib/ads/category-completion';
import {
  archiveAdFolder,
  resolveArchiveDir,
  resolveArchiveSubDir,
  unarchiveAdFolder,
  migrateArchiveIfNeeded,
  ARCHIVE_SUBDIR_ADS,
  ARCHIVE_SUBDIR_DOWNLOADS,
  type ArchiveOrigin,
} from './archive';
import { kaSyncMessage, loadReservedIds, loadStats, setStatsStates } from '@/lib/stats/stats-fetcher';
import { markStatsDeleted, recordRepost } from '@/lib/store/ad-stats';
import { renamedPairs } from '@/lib/publish-throttle/published';
import { syncKaState } from '@/lib/stats/sync-flight';
import { formatLogTimestamp } from './log-time';
import type { KaManageAd } from '@/lib/ka/management-api';
import { confirmedDeletedIds, confirmedReservationStates, editFormShippingAdIds, isBatchIncomplete, perAdOutcomes, reportedBatchFailures, unresolvedShippingAdIds } from './batch-result';
import { hasUnresolvedShipping, updateShippingReview } from '@/lib/ads/shipping-review';
import { APP_DRAFTS_DIR } from '@/lib/ads/app-drafts';
import { clearKaDrafts, markKaDrafts, parseDraftLine, readKaDrafts } from '@/lib/ads/ka-drafts';
import { PROCESSING } from '@/lib/bot/ad-issues';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import { toNFC } from '@/lib/images/normalize';
import type { KaDraftMark } from '@/types/ad';
import { categoryOfFieldsCommand, parseFieldsOutput, writeCategoryFields } from '@/lib/bot/category-fields';
import { addPendingReplacements, parseRetainedOldAds } from '@/lib/bot/retained-old-ads';
import { PAYMENT_FORM_LINE } from '@/lib/bot/diagnostics';
import { removeFromQueue } from '@/lib/publish-throttle/store';
import { getSetting, setSetting } from '@/lib/store/settings';

const LAST_ALL_KEY = 'download.lastAll';

// Translate internal API values (e.g. "jack_jones") → display text ("Jack & Jones")
// in ad.special_attributes so the bot can re-publish without manual intervention.
// Mutates ad in-place; caller is responsible for writing the file.
export function normalizeDownloadedAd(ad: Record<string, unknown>): boolean {
  const catData = loadCatAttrsData();
  const category = String(ad.category ?? '');
  if (!catData || !category || !ad.special_attributes) return false;

  const original = ad.special_attributes as Record<string, string>;
  const translated = translateAttrValues(original, category, catData);
  const changed = Object.keys(translated).some(k => translated[k] !== original[k]);
  ad.special_attributes = translated;
  // The download writes a parent category plus its picker attribute; the installed bot publishes only the full path.
  const completed = completeAdCategory(ad, catData);
  if (!changed && !completed) return false;

  // Keep hash in sync so the ad doesn't appear "changed" after normalization
  if (ad.content_hash) ad.content_hash = computeContentHash(ad);
  return true;
}

/**
 * Mirror the bot's download dir: it runs with `--config=<workspace>/.bot-config.yaml`
 * (root config merged with the user config), so `download.dir` may come from the root
 * config in multi-user mode and a relative value resolves against the workspace.
 */
export function resolveDownloadDir(workspace: string): string {
  const botDir = process.env.BOT_DIR || process.cwd();
  for (const dir of path.resolve(workspace) === path.resolve(botDir) ? [workspace] : [workspace, botDir]) {
    try {
      const download = (readConfig(dir) as { download?: { dir?: unknown } }).download;
      if (typeof download?.dir === 'string' && download.dir.trim()) return path.resolve(workspace, download.dir.trim());
    } catch { /* unreadable config — try the next one */ }
  }
  return path.join(workspace, 'downloaded-ads');
}

export function resolveAdsDir(workspace: string): string {
  return path.join(workspace, 'ads');
}

/**
 * Merge no-ID drafts with matching downloaded files (matched by title+category). A draft is an ad file outside downloaded-ads/
 * and archive with no id; a download is an ad file inside the config-defined downloaded-ads/ dir (download.dir) with a
 * numeric id. Scoped to the workspace; returns the count of merged pairs (fast no-op without drafts).
 */
export async function mergeDraftPairs(workspace: string): Promise<number> {
  const downloadedDir = resolveDownloadDir(workspace);
  const archiveDir = resolveArchiveDir(workspace);
  const dlDirPrefix = downloadedDir + path.sep;
  const archiveDirPrefix = archiveDir + path.sep;

  // Single workspace scan (respects template exclusion and archive exclusion)
  const allFiles = findAdFiles(workspace, { excludeDirs: [archiveDir] });

  // Fast bail-out: no files outside download/archive dir → nothing to merge
  if (!allFiles.some(f => !f.startsWith(dlDirPrefix))) return 0;

  type Entry = { filePath: string; ad: Record<string, unknown>; key: string };
  const drafts: Entry[] = [];
  for (const filePath of allFiles) {
    // Draft = outside downloaded-ads/ (config-resolved) and outside archive
    if (filePath.startsWith(dlDirPrefix) || filePath.startsWith(archiveDirPrefix)) continue;
    let ad: Record<string, unknown>;
    try { ad = readAd(filePath); } catch { continue; }
    if (ad.id != null) continue;
    const title = ((ad.title as string) || '').trim().toLowerCase();
    const category = (ad.category as string) || '';
    if (!title || !category) continue;
    drafts.push({ filePath, ad, key: `${title}|${category}` });
  }
  if (drafts.length === 0) return 0;

  const downloads: Entry[] = [];
  for (const filePath of allFiles) {
    if (!filePath.startsWith(dlDirPrefix)) continue;
    let ad: Record<string, unknown>;
    try { ad = readAd(filePath); } catch { continue; }
    if (typeof ad.id !== 'number') continue;
    const title = ((ad.title as string) || '').trim().toLowerCase();
    const category = (ad.category as string) || '';
    if (!title || !category) continue;
    downloads.push({ filePath, ad, key: `${title}|${category}` });
  }

  const draftsByKey = new Map<string, Entry[]>();
  for (const d of drafts) {
    const arr = draftsByKey.get(d.key) ?? [];
    arr.push(d);
    draftsByKey.set(d.key, arr);
  }

  const downloadsByKey = new Map<string, Entry[]>();
  for (const d of downloads) {
    const arr = downloadsByKey.get(d.key) ?? [];
    arr.push(d);
    downloadsByKey.set(d.key, arr);
  }

  let merged = 0;
  for (const [, draftList] of draftsByKey) {
    if (draftList.length !== 1) continue;
    const dlList = downloadsByKey.get(draftList[0].key);
    if (!dlList || dlList.length !== 1) continue;

    const draft = draftList[0];
    const dl = dlList[0];

    for (const field of LOCAL_ONLY_FIELDS) {
      const val = draft.ad[field];
      if (val == null) continue;
      if (typeof val === 'number' && val === 0) continue;
      dl.ad[field] = val;
    }
    try {
      dl.ad.content_hash = computeContentHash(dl.ad);
      writeAd(dl.filePath, dl.ad);
      await removeAdFile(draft.filePath, workspace);
      merged++;
    } catch { /* skip pair on I/O error */ }
  }

  return merged;
}

// Local-only fields preserved from the snapshot (not stored on Kleinanzeigen)
const LOCAL_ONLY_FIELDS = [
  'repost_count',
  'price_reduction_count',
  'auto_price_reduction',
  'republication_interval',
  'description_prefix',
  'description_suffix',
  'shipping_type',
  'shipping_costs',
  'shipping_options',
  'sell_directly',
  'updated_on',
] as const;

// Restored only as a block and only when the bot did not read them from the KA edit form: that read is the truth,
// the old price match only guessed one option.
const SHIPPING_FIELDS: ReadonlySet<string> = new Set(['shipping_type', 'shipping_costs', 'shipping_options', 'sell_directly']);

interface DownloadAllResult {
  timestamp: string;
  ids: number[];
}

interface SnapshotEntry {
  filePath: string;
  id: number;
  title: string;
  category: string;
  fields: Record<string, unknown>;
  inAds: boolean; // true = ads/, false = downloaded-ads/
}

// In-memory snapshot store: jobId → { timestamp, entries }
const snapshots = new Map<string, { ts: number; entries: SnapshotEntry[] }>();

// Same local timestamp as the bot's own lines, so hook messages sort in with them.
function log(job: Job, message: string): void {
  job.output += `\n[SYNC] ${formatLogTimestamp()} ${message}`;
}

export function readLastDownloadAll(workspace: string): DownloadAllResult | null {
  return getSetting<DownloadAllResult | null>(workspace, LAST_ALL_KEY);
}

/** Replace the list of online ads, stamped with the time of this write. */
function storeLastDownloadAll(workspace: string, ids: number[]): Promise<unknown> {
  return setSetting(workspace, LAST_ALL_KEY, { timestamp: new Date().toISOString(), ids });
}

/**
 * Ad IDs the KA management API listed as online during this job (the stored ad stats, refreshed by
 * the runner right after login), or null when that snapshot predates the job or is missing.
 */
function kaOnlineIdsSince(workspace: string, startedAt: string | null | undefined): Set<number> | null {
  const stats = loadStats(workspace);
  if (!startedAt || !stats.last_updated || stats.last_updated < startedAt) return null;
  const ids = Object.keys(stats.ads).map(Number).filter(Number.isInteger);
  return ids.length > 0 ? new Set(ids) : null;
}

function adLabel(title: string, id: number): string {
  return `"${title || '(Ohne Titel)'}" (ID ${id})`;
}

function deactivateAd(filePath: string, ad: Record<string, unknown>): void {
  if (ad.active === false) return;
  ad.active = false;
  writeAd(filePath, ad);
}

/** Delete ad YAML and remove the parent folder if no other YAML/JSON files remain. */
export async function removeAdFile(filePath: string, workspace: string): Promise<void> {
  try {
    fs.unlinkSync(filePath);
    await removeFromQueue(workspace, [toNFC(path.relative(workspace, filePath))]);
    const dir = path.dirname(filePath);
    // If no other YAML files remain, clean up the entire directory (images etc.)
    const remaining = fs.readdirSync(dir);
    const hasOtherYaml = remaining.some(f => /\.(ya?ml|json)$/i.test(f));
    if (!hasOtherYaml) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch { /* already gone */ }
}

/**
 * Save a snapshot of all local-only fields BEFORE a download-all runs.
 * Called from the queue before the bot process starts.
 */
export function onJobStarting(jobId: string, command: string, workspace: string): void {
  // Cleanup stale snapshots (older than 1 hour)
  for (const [id, snap] of snapshots) {
    if (Date.now() - snap.ts > 3600000) snapshots.delete(id);
  }

  if (!command.includes('download') || !command.includes('--ads=all')) return;

  const downloadedDir = resolveDownloadDir(workspace);
  const archiveDir = resolveArchiveDir(workspace);
  const entries: SnapshotEntry[] = [];

  for (const filePath of findAdFiles(workspace, { excludeDirs: [archiveDir] })) {
    const ad = readAd(filePath);
    if (typeof ad.id !== 'number') continue;

    const fields: Record<string, unknown> = {};
    for (const field of LOCAL_ONLY_FIELDS) {
      if (ad[field] !== undefined && ad[field] !== null) {
        fields[field] = ad[field];
      }
    }

    entries.push({
      filePath,
      id: ad.id,
      title: ((ad.title as string) || '').trim().toLowerCase(),
      category: (ad.category as string) || '',
      fields,
      inAds: !filePath.startsWith(downloadedDir + path.sep),
    });
  }

  snapshots.set(jobId, { ts: Date.now(), entries });
}

/**
 * Refresh the online ID list by scanning all ad YAML files for IDs (after publish/delete/extend, since publish deletes+recreates ads → new IDs;
 * keeps the online list in sync). Returns the ids THIS run wrote: new in the list and in a file touched since the job started;
 * an ad orphaned long before (id in its YAML, not listed by Kleinanzeigen) is not among them and stays „Verwaist“.
 */
async function refreshOnlineIds(workspace: string, job: Job): Promise<number[]> {
  const existing = readLastDownloadAll(workspace);
  const existingIds = existing ? new Set(existing.ids) : new Set<number>();
  const currentIds = new Set<number>();
  const writtenByRun = new Set<number>();
  const startedAt = Date.parse(job.started_at);

  const archiveDir = resolveArchiveDir(workspace);
  for (const filePath of findAdFiles(workspace, { excludeDirs: [archiveDir] })) {
    const ad = readAd(filePath);
    if (typeof ad.id === 'number') {
      currentIds.add(ad.id);
      if (!Number.isNaN(startedAt) && fs.statSync(filePath).mtimeMs >= startedAt) writtenByRun.add(ad.id);
    }
  }

  // Merge: add new IDs, remove IDs that no longer exist in any YAML
  const added: number[] = [];
  let changed = false;
  for (const id of currentIds) {
    if (!existingIds.has(id)) {
      existingIds.add(id);
      changed = true;
      if (writtenByRun.has(id)) added.push(id);
    }
  }

  if (changed) {
    await storeLastDownloadAll(workspace, [...existingIds]);
    log(job, `Online-IDs aktualisiert (${currentIds.size} aus YAMLs, gesamt: ${existingIds.size})`);
  }
  return added;
}

/**
 * Take the ads a delete run confirmed out of the online list and the stats right away: when the run deleted everything, Kleinanzeigen's
 * list is empty, and the following sync keeps the old state for an empty answer.
 */
async function forgetDeletedAds(workspace: string, job: Job, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await markStatsDeleted(workspace, ids);
  const existing = readLastDownloadAll(workspace);
  if (existing) {
    const gone = new Set(ids);
    await storeLastDownloadAll(workspace, existing.ids.filter((id) => !gone.has(id)));
  }
  log(job, `${ids.length} gelöschte ${ids.length === 1 ? 'Anzeige' : 'Anzeigen'} aus dem Online-Stand entfernt`);
}

/** Remember the old ads a republish kept online (replacement not active yet) for the job dialog and the later reminder. */
async function recordRetainedOldAds(workspace: string, job: Job, output: string): Promise<void> {
  const kept = parseRetainedOldAds(output);
  if (kept.length === 0) return;
  job.retained_old_ads = kept;
  await addPendingReplacements(workspace, kept);
}

/**
 * Move locally inactive ads into archive/. Reserved ads (KA state "paused") stay put:
 * they are still online — `active: false` only tells the bot to leave them alone.
 */
export async function archiveInactiveAdFolders(workspace: string): Promise<void> {
  const downloadedDir = resolveDownloadDir(workspace);
  const adsDir = resolveAdsDir(workspace);
  const archiveDir = resolveArchiveDir(workspace);
  const reservedIds = loadReservedIds(workspace);

  migrateArchiveIfNeeded(workspace, downloadedDir);

  for (const [scanDir, origin] of [[downloadedDir, ARCHIVE_SUBDIR_DOWNLOADS], [adsDir, ARCHIVE_SUBDIR_ADS]] as const) {
    if (!fs.existsSync(scanDir)) continue;
    for (const filePath of findAdFiles(workspace, { scanDir, excludeDirs: [archiveDir] })) {
      const ad = readAd(filePath);
      if (ad.active !== false) continue;
      if (typeof ad.id === 'number' && reservedIds.has(ad.id)) continue;
      const folderPath = path.dirname(filePath);
      if (folderPath.startsWith(scanDir + path.sep)) {
        await archiveAdFolder(folderPath, workspace, origin);
      }
    }
  }
}

function cleanOrphanedImageDirs(downloadedDir: string, job: Job): void {
  if (!fs.existsSync(downloadedDir)) return;
  let removed = 0;
  for (const entry of fs.readdirSync(downloadedDir, { withFileTypes: true })) {
    // drafts/ holds imported app drafts (*.yaml.draft, one level deeper) — never an image dir.
    if (!entry.isDirectory() || entry.name === APP_DRAFTS_DIR) continue;
    const dirPath = path.join(downloadedDir, entry.name);
    const hasYaml = fs.readdirSync(dirPath).some(f => /\.(ya?ml|json)$/i.test(f));
    if (!hasYaml) {
      try {
        fs.rmSync(dirPath, { recursive: true, force: true });
        removed++;
        log(job, `CLEANUP: Verwaister Bildordner entfernt → ${entry.name}`);
      } catch { /* ignore */ }
    }
  }
  if (removed > 0) {
    log(job, `CLEANUP: ${removed} verwaiste Bildordner in ${path.basename(downloadedDir)}/ entfernt`);
  }
}

/**
 * Persist online IDs from a pre-fetched KA management API response.
 * Called with the result of fetchAdStats so no extra API call is needed.
 * No-op if the ads list is empty (login failed or API unreachable).
 */
export async function syncOnlineIdsFromApi(workspace: string, ads: KaManageAd[], alsoOnline: number[] = []): Promise<void> {
  if (ads.length === 0) return;

  await storeLastDownloadAll(workspace, [...new Set([...ads.map(a => a.id), ...alsoOnline])]);

  applyKaStates(workspace, new Map(ads.map(a => [a.id, a.state === 'paused' ? 'paused' : 'active'] as const)));
}

/**
 * Mirror KA states onto the local ad files: reserved ("paused") → active: false, every
 * other online state → active: true. Archived copies of these online ads are brought back
 * (reserved ones stay inactive). Ads not in `states` are left alone.
 */
function applyKaStates(workspace: string, states: Map<number, 'paused' | 'active'>): void {
  if (states.size === 0) return;
  const downloadedDir = resolveDownloadDir(workspace);
  const adsDir = resolveAdsDir(workspace);
  const archiveDir = resolveArchiveDir(workspace);

  const syncFlag = (filePath: string, ad: Record<string, unknown>, shouldBeActive: boolean) => {
    if ((ad.active !== false) === shouldBeActive) return;
    ad.active = shouldBeActive;
    writeAd(filePath, ad);
  };

  for (const filePath of findAdFiles(workspace, { excludeDirs: [archiveDir] })) {
    const ad = readAd(filePath);
    const state = typeof ad.id === 'number' ? states.get(ad.id) : undefined;
    if (state) syncFlag(filePath, ad, state === 'active');
  }

  if (fs.existsSync(archiveDir)) {
    for (const filePath of findAdFiles(workspace, { scanDir: archiveDir })) {
      const ad = readAd(filePath);
      const state = typeof ad.id === 'number' ? states.get(ad.id) : undefined;
      if (!state) continue;
      syncFlag(filePath, ad, state === 'active');
      unarchiveAdFolder(path.dirname(filePath), workspace, adsDir, downloadedDir);
    }
  }
}

/** Apply the per-ad states a reserve/activate run confirmed — stats file and ad files. */
export async function applyConfirmedReservations(workspace: string, states: Map<number, 'paused' | 'active'>): Promise<void> {
  await setStatsStates(workspace, states);
  applyKaStates(workspace, states);
}

/** This run's bot output: lines kept from earlier attempts (retry banners, a rejected run) excluded. */
function runOutput(job: Job): string {
  return job.output.slice(job.run_output_start ?? 0);
}

/**
 * Note the ads a finished `draft` run saved (or may have saved) on Kleinanzeigen. Each outcome line is paired with the file of the
 * "Verarbeite" line before it; without one the bot's title is matched against the run's files (or every new ad when the run had none).
 */
async function recordDraftRun(workspace: string, job: Job): Promise<void> {
  const candidates = job.files?.length
    ? job.files.map((file) => resolveExistingPath(path.join(workspace, file)) ?? path.join(workspace, file))
    : findAdFiles(workspace, { excludeDirs: [resolveArchiveDir(workspace), path.join(workspace, 'users')] });
  const byTitle = new Map<string, string[]>();
  const known = new Set<string>();
  for (const abs of candidates) {
    let ad: Record<string, unknown>;
    try { ad = readAd(abs); } catch { continue; }
    if (ad.id !== undefined && ad.id !== null) continue;
    const title = String(ad.title ?? '').trim();
    const rel = toNFC(path.relative(workspace, abs));
    known.add(rel);
    byTitle.set(title, [...(byTitle.get(title) ?? []), rel]);
  }
  const savedAt = new Date().toISOString();
  const marks: Record<string, KaDraftMark> = {};
  let current: { title: string; file: string } | undefined;
  for (const line of runOutput(job).split('\n')) {
    const processing = PROCESSING.exec(line);
    if (processing) {
      current = { title: processing[1] ?? processing[2], file: toNFC(path.relative(workspace, path.resolve(workspace, processing[3]))) };
      continue;
    }
    const outcome = parseDraftLine(line);
    if (!outcome || outcome.kind === 'failed') continue;
    const title = outcome.title.trim();
    const paired = current?.title === outcome.title && known.has(current.file) ? [current.file] : byTitle.get(title) ?? [];
    for (const file of paired) marks[file] = { saved_at: savedAt, title, ...(outcome.kind === 'uncertain' ? { uncertain: true } : {}) };
  }
  await markKaDrafts(workspace, marks);
}

/**
 * After a publish: an ad that lay as a draft on Kleinanzeigen and now has an id is online. The bot cannot delete drafts, so the job log asks
 * the user to do it, and the note is dropped (also for files that no longer exist).
 */
async function releaseDraftMarks(workspace: string, job: Job): Promise<void> {
  const done: string[] = [];
  for (const [file, mark] of Object.entries(readKaDrafts(workspace))) {
    const abs = path.resolve(workspace, file);
    if (path.relative(workspace, abs).startsWith('..')) continue;
    // The key is NFC; on Linux the file may be stored decomposed.
    const onDisk = resolveExistingPath(abs);
    if (!onDisk) { done.push(file); continue; }
    let id: unknown;
    try { id = readAd(onDisk).id; } catch { continue; }
    if (typeof id !== 'number') continue;
    log(job, mark.uncertain
      ? `Entwurf bei Kleinanzeigen prüfen und ggf. selbst löschen: '${mark.title}'`
      : `Entwurf bei Kleinanzeigen bitte selbst löschen: '${mark.title}'`);
    done.push(file);
  }
  await clearKaDrafts(workspace, done);
}

/** Store the fields a `fields` run printed and mark the job; a cut, missing or broken JSON block is logged instead. */
async function recordFieldsRun(workspace: string, job: Job): Promise<void> {
  const category = categoryOfFieldsCommand(job.command);
  const fields = job.exit_code === 0 && category ? parseFieldsOutput(runOutput(job)) : null;
  if (!category || !fields) {
    job.fields_saved = false;
    if (job.exit_code === 0) log(job, 'WARNUNG: Merkmale konnten nicht gelesen werden – die Ausgabe enthielt keine vollständige Feldliste');
    return;
  }
  try {
    await writeCategoryFields(workspace, category, fields);
  } catch (err) {
    job.fields_saved = false;
    log(job, `WARNUNG: Merkmale gelesen, aber nicht gespeichert – ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  job.fields_saved = true;
  log(job, `Merkmale für Kategorie ${category} gespeichert: ${fields.length} ${fields.length === 1 ? 'Feld' : 'Felder'}`);
}

/**
 * Flag ads the bot saved without a predefined shipping option, so the list shows "Versand prüfen". Runs after the snapshot
 * restore: ads whose local shipping options came back are fine; only ads still without options and without direct purchase need review.
 */
async function flagUnresolvedShipping(workspace: string, job: Job): Promise<void> {
  const pending = new Set(unresolvedShippingAdIds(runOutput(job)));
  if (pending.size === 0) return;
  const flags = new Map<number, boolean>();
  for (const filePath of findAdFiles(workspace, { excludeDirs: [resolveArchiveDir(workspace)] })) {
    const ad = readAd(filePath);
    if (typeof ad.id !== 'number' || !pending.has(ad.id)) continue;
    const needsReview = hasUnresolvedShipping(ad);
    flags.set(ad.id, needsReview);
    if (needsReview) {
      log(job, `VERSAND: ${adLabel(ad.title as string, ad.id)} — keine Paketgröße erkannt, „Direkt kaufen“ ist aus – bitte Versand prüfen`);
    }
  }
  await updateShippingReview(workspace, flags);
}

/**
 * Refresh status + end dates from KA and report the outcome in the job log (failures too). Never rejects.
 * `alsoOnline`: ids a publish just created — Kleinanzeigen's list may not show them yet, they must not turn „Verwaist“.
 */
function syncKaStatus(workspace: string, job: Job, alsoOnline: number[] = []): Promise<void> {
  // fresh: a fetch already in flight may predate this run's reserve/activate and would write the old state back
  return syncKaState(workspace, (ws, ads) => syncOnlineIdsFromApi(ws, ads, alsoOnline), { fresh: true })
    .then((result) => log(job, kaSyncMessage(result)))
    .catch(err => log(job, `WARNUNG: Status-Abgleich fehlgeschlagen — ${err}`));
}

/** What a finished job leaves behind after its local hooks ran: the fresh KA sync it started, if any. */
export interface CompletionResult {
  sync?: Promise<void>;
}

/**
 * Post-completion hook for download commands. `download --ads=all`: full sync (snapshot restore, orphan detection, complete online ID
 * list replacement). Other modes (new, specific IDs): merge the newly downloaded IDs into the existing list so they don't appear orphaned.
 * Resolves once every file and settings write is done; the KA sync it started keeps running and comes back as `sync` (never rejects).
 */
export async function runCompletionHooks(jobId: string, command: string, workspace: string): Promise<CompletionResult> {
  // The fresh KA sync this completion started, if any: the queue holds the next job until it settled.
  let sync: Promise<void> | undefined;
  try {
    const job = jobs.get(jobId);
    if (!job) return {};
    const exitedCleanly = job.exit_code === 0 || job.exit_code === null;

    // reserve/activate change the KA state. Apply the states the bot confirmed right away
    // (badge + YAML flip as soon as the job ends), then refresh everything from the API.
    if (/^\s*(reserve|activate)\b/.test(command)) {
      await applyConfirmedReservations(workspace, confirmedReservationStates(runOutput(job)));
      return { sync: syncKaStatus(workspace, job) };
    }

    // verify/status work on the local files only and never log in, so nothing else refreshes the
    // KA state for them: sync it here (HTTP with the saved session), e.g. after a manual extension.
    // sync-status writes the online state into the ad files, so the own KA sync is refreshed the same way.
    if (/^\s*(verify|status|sync-status)\b/.test(command)) {
      return { sync: syncKaStatus(workspace, job) };
    }

    // draft saves ads on Kleinanzeigen without publishing: nothing to refresh, only the note which ads lie there as drafts.
    if (/^\s*draft\b/.test(command)) {
      await recordDraftRun(workspace, job);
      return {};
    }

    // fields reads a category's form fields: store them per workspace for the ad form, or say why not.
    if (/^\s*fields\b/.test(command)) {
      await recordFieldsRun(workspace, job);
      return {};
    }

    // After publish/delete/extend: refresh the online ID list from the YAML files (publish deletes+recreates ads → new IDs, also after a
    // partially failed batch that exits 1), then ask KA for the new state: the job's own sync ran at login, so without a fresh one
    // the quota count, „Online“ and the end dates stay at the pre-run state.
    if (command.includes('publish') || command.includes('delete') || command.includes('extend')) {
      // A partly failed batch exits 1: the ads it did change (a success line, or a failure count in the summary) still need the refresh.
      // A run that hit the order form changed nothing, but its quota count is what the GUI got wrong: refresh it too.
      const out = runOutput(job);
      if (!exitedCleanly && reportedBatchFailures(out) === 0 && perAdOutcomes(out).succeeded === 0 && !PAYMENT_FORM_LINE.test(out)) return {};
      if (command.includes('publish')) {
        await releaseDraftMarks(workspace, job);
        await recordRetainedOldAds(workspace, job, out);
        for (const { from, to } of renamedPairs(out)) await recordRepost(workspace, from, to);
      }
      const added = await refreshOnlineIds(workspace, job);
      if (/^\s*delete\b/.test(command)) await forgetDeletedAds(workspace, job, confirmedDeletedIds(out));
      // Only a publish creates ids KA may not list yet; delete/extend take KA's list as it is (a deleted ad must go).
      sync = syncKaStatus(workspace, job, command.includes('publish') ? added : []);
    }

    if (!command.includes('download')) return { sync };
    if (!exitedCleanly) return { sync };

    const isDownloadAll = command.includes('--ads=all');
    // Individual ad failures don't change the exit code: their IDs are missing from this run, so they must not be treated as gone from KA.
    const incomplete = isBatchIncomplete(runOutput(job));
    const downloadedDir = resolveDownloadDir(workspace);
    const archiveDir = resolveArchiveDir(workspace);
    if (!fs.existsSync(downloadedDir)) return {};

    // For partial downloads (new, specific IDs): merge new IDs into existing list
    if (!isDownloadAll) {
      const downloadedFiles = findAdFiles(workspace, { scanDir: downloadedDir, excludeDirs: [archiveDir] });
      const existing = readLastDownloadAll(workspace);
      const existingIds = existing ? new Set(existing.ids) : new Set<number>();
      let added = 0;

      for (const filePath of downloadedFiles) {
        const ad = readAd(filePath);
        if (typeof ad.id !== 'number') continue;
        if (normalizeDownloadedAd(ad)) writeAd(filePath, ad);
        if (!existingIds.has(ad.id)) {
          existingIds.add(ad.id);
          added++;
        }
      }
      await flagUnresolvedShipping(workspace, job);

      if (added > 0) {
        await storeLastDownloadAll(workspace, [...existingIds]);
        log(job, `${added} neue ID(s) zur Online-Liste hinzugefügt (gesamt: ${existingIds.size})`);
      }

      return {};
    }

    // --- Full download --ads=all: snapshot restore + orphan detection ---

    const snapshotData = snapshots.get(jobId);
    const snapshot = snapshotData?.entries;
    snapshots.delete(jobId);

    log(job, '--- Ad-Sync gestartet ---');

    // Build snapshot lookup maps
    const snapById = new Map<number, SnapshotEntry>();
    const snapByTitle = new Map<string, SnapshotEntry>();
    if (snapshot) {
      for (const entry of snapshot) {
        snapById.set(entry.id, entry);
        if (entry.title && entry.category) {
          snapByTitle.set(`${entry.title}::${entry.category}`, entry);
        }
      }
      log(job, `Snapshot: ${snapshot.length} Anzeigen vor Download gesichert`);
    } else {
      log(job, 'Kein Snapshot vorhanden — erster Download oder Server-Neustart');
    }

    // Collect all current downloaded files
    const downloadedFiles = findAdFiles(workspace, { scanDir: downloadedDir, excludeDirs: [archiveDir] });
    const onlineIds = new Set<number>();
    let mergedCount = 0;
    let newCount = 0;
    const deletedAdsPaths = new Set<string>();

    const editFormShipping = editFormShippingAdIds(runOutput(job));
    for (const filePath of downloadedFiles) {
      const ad = readAd(filePath);
      if (typeof ad.id !== 'number') continue;

      onlineIds.add(ad.id);
      // Normalize text-based attribute values (brand_s: jack_jones → "Jack & Jones") and complete the category path first: the snapshot holds the normalized category
      const attrNormalized = normalizeDownloadedAd(ad);
      const title = ((ad.title as string) || '').trim().toLowerCase();
      const category = (ad.category as string) || '';
      const titleKey = title && category ? `${title}::${category}` : null;

      // Find matching snapshot entry
      let snap = snapById.get(ad.id);
      if (!snap && titleKey) {
        snap = snapByTitle.get(titleKey);
      }

      if (snap) {
        // Restore local-only fields from snapshot
        const restored: string[] = [];
        const shippingFromKa = editFormShipping.has(ad.id);
        for (const field of LOCAL_ONLY_FIELDS) {
          if (shippingFromKa && SHIPPING_FIELDS.has(field)) continue;
          const snapVal = snap.fields[field];
          if (snapVal !== undefined && snapVal !== null) {
            // For counters: only restore if > 0
            if (typeof snapVal === 'number' && snapVal === 0) continue;
            ad[field] = snapVal;
            restored.push(typeof snapVal === 'number' ? `${field}=${snapVal}` : field);
          }
        }
        if (shippingFromKa) log(job, `VERSAND: ${adLabel(ad.title as string, ad.id)} — Versandoptionen von Kleinanzeigen übernommen`);

        const idChanged = snap.id !== (ad.id as number);
        if (restored.length > 0 || attrNormalized) {
          writeAd(filePath, ad);
          const prefix = idChanged ? `id: ${snap.id}→${ad.id}, ` : '';
          if (restored.length > 0) {
            log(job, `SYNC: ${adLabel(ad.title as string, ad.id as number)} — ${prefix}wiederhergestellt [${restored.join(', ')}]`);
          } else {
            log(job, `OK: ${adLabel(ad.title as string, ad.id as number)} — Attribute normalisiert`);
          }
        } else {
          log(job, `OK: ${adLabel(ad.title as string, ad.id as number)} — keine lokalen Felder zu restaurieren`);
        }

        // If the snapshot file is a different path AND the ID actually changed,
        // the ad was genuinely reposted — remove the old folder.
        // Guard: same ID but different path = pre-existing duplicate (handled by stale cleanup below).
        if (snap.filePath !== filePath && fs.existsSync(snap.filePath) && (idChanged || snap.inAds)) {
          deletedAdsPaths.add(snap.filePath);
          await removeAdFile(snap.filePath, workspace);
          if (snap.inAds) {
            log(job, `LIVE: ads/-Entwurf gelöscht → ${path.basename(snap.filePath)}`);
          } else {
            log(job, `REPOST: Alter Ordner entfernt → ${path.basename(path.dirname(snap.filePath))} (ID ${snap.id} → ${ad.id as number})`);
          }
        }

        mergedCount++;
      } else {
        if (attrNormalized) writeAd(filePath, ad);
        log(job, `NEU: ${adLabel(ad.title as string, ad.id as number)} — in downloaded-ads/ verfügbar`);
        newCount++;
      }
    }

    const kaOnlineIds = kaOnlineIdsSince(workspace, job.started_at);
    const keptOnline: number[] = [];
    // Deactivate snapshot entries that are no longer online — only when the batch is
    // provably complete; a failed ad is missing from onlineIds but still on KA.
    if (incomplete) {
      log(job, 'WARNUNG: Download unvollständig (fehlgeschlagene Anzeigen oder gekürzte Ausgabe) — Verwaist-Erkennung übersprungen');
    } else if (snapshot) {
      for (const entry of snapshot) {
        if (onlineIds.has(entry.id)) continue;
        // Listed online by KA during this run but missing from the download (older bots stopped after 10 overview pages): still online, never orphaned.
        if (kaOnlineIds?.has(entry.id)) { keptOnline.push(entry.id); continue; }
        if (deletedAdsPaths.has(entry.filePath)) continue;
        if (!fs.existsSync(entry.filePath)) continue;

        const ad = readAd(entry.filePath);
        deactivateAd(entry.filePath, ad);
        const adFolder = path.dirname(entry.filePath);
        if (!adFolder.startsWith(archiveDir + path.sep)) {
          const origin: ArchiveOrigin = entry.inAds ? ARCHIVE_SUBDIR_ADS : ARCHIVE_SUBDIR_DOWNLOADS;
          await archiveAdFolder(adFolder, workspace, origin);
        }
        log(job, `VERWAIST: ${adLabel(entry.title, entry.id)} — nicht mehr online, deaktiviert + archiviert`);
      }
    }
    if (keptOnline.length > 0) {
      log(job, `WARNUNG: ${keptOnline.length} Anzeige(n) laut Kleinanzeigen online, aber nicht heruntergeladen (${keptOnline.join(', ')}) — nicht als verwaist behandelt`);
    }

    // Remove archived copies for ads that came back online (fresh copy now in downloadedDir)
    for (const subdir of [ARCHIVE_SUBDIR_ADS, ARCHIVE_SUBDIR_DOWNLOADS]) {
      const subDirPath = resolveArchiveSubDir(workspace, subdir);
      if (!fs.existsSync(subDirPath)) continue;
      for (const dirEntry of fs.readdirSync(subDirPath, { withFileTypes: true })) {
        if (!dirEntry.isDirectory()) continue;
        const archivedFolder = path.join(subDirPath, dirEntry.name);
        try {
          const yamlFile = fs.readdirSync(archivedFolder)
            .find(f => !f.startsWith('.') && /\.(ya?ml|json)$/i.test(f));
          if (!yamlFile) continue;
          const archivedAd = readAd(path.join(archivedFolder, yamlFile));
          if (typeof archivedAd.id === 'number' && onlineIds.has(archivedAd.id)) {
            fs.rmSync(archivedFolder, { recursive: true, force: true });
            log(job, `UNARCHIV: ${dirEntry.name} — wieder online, archivierte Kopie bereinigt`);
          }
        } catch { /* ignore */ }
      }
    }

    // Persist online ID set (merge on incomplete runs so failed IDs stay listed; ads KA listed
    // online during this run count as online even when the bot did not download them)
    if (incomplete) {
      for (const id of readLastDownloadAll(workspace)?.ids ?? []) onlineIds.add(id);
    }
    for (const id of kaOnlineIds ?? []) onlineIds.add(id);
    await storeLastDownloadAll(workspace, [...onlineIds]);

    await archiveInactiveAdFolders(workspace);
    cleanOrphanedImageDirs(downloadedDir, job);

    // Remove stale folders: folder name doesn't match YAML id while a correctly-named
    // folder for the same id exists. Catches duplicates that survived due to missing snapshots
    // (e.g. server restart mid-job) or in-place bot updates without folder rename.
    const byId = new Map<number, string[]>();
    for (const fp of findAdFiles(workspace, { scanDir: downloadedDir, excludeDirs: [archiveDir] })) {
      let stalead: Record<string, unknown>;
      try { stalead = readAd(fp); } catch { continue; }
      if (typeof stalead.id !== 'number') continue;
      const arr = byId.get(stalead.id) ?? [];
      arr.push(fp);
      byId.set(stalead.id, arr);
    }
    let staleCount = 0;
    for (const [staleId, paths] of byId) {
      if (paths.length <= 1) continue;
      const canonical = paths.find(p => path.basename(path.dirname(p)) === `ad_${staleId}`);
      if (!canonical) continue;
      for (const fp of paths) {
        if (fp === canonical) continue;
        await removeAdFile(fp, workspace);
        staleCount++;
        log(job, `CLEANUP: Verwaister Ordner entfernt → ${path.basename(path.dirname(fp))} (Duplikat von id: ${staleId})`);
      }
    }
    await flagUnresolvedShipping(workspace, job);
    log(job, `--- Ad-Sync abgeschlossen: ${downloadedFiles.length} online, ${mergedCount} gemergt, ${newCount} neu${staleCount > 0 ? `, ${staleCount} Duplikate bereinigt` : ''} ---`);
  } catch (err) {
    console.warn('[hooks] Failed to process download-all result:', err);
    const job = jobs.get(jobId);
    if (job) log(job, `FEHLER: Ad-Sync fehlgeschlagen — ${err}`);
  }
  return { sync };
}

/** The hooks and then the KA sync they started, in one wait (for callers that need the finished state). */
export async function onJobCompleted(jobId: string, command: string, workspace: string): Promise<void> {
  const { sync } = await runCompletionHooks(jobId, command, workspace);
  await sync;
}
