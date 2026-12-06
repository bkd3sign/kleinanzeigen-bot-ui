/**
 * LEGACY shim for bots before d211ca4 (upstream #1366), detected by a `help` that does not document `--ads` for `delete`:
 * they skip `active: false` ads even when named by ID. Newer bots act on explicit IDs themselves, so this is a no-op for them.
 * Remove once every install runs ≥ d211ca4: delete this folder and its call sites (queue.ts ×2, api/bot/version, AboutModal).
 */
import path from 'path';
import { jobs } from '@/lib/bot/jobs';
import { findAdFiles, readAd, writeAd } from '@/lib/yaml/ads';
import { getInstalledBotHelp } from '@/lib/bot/compatibility';
import { confirmedReservationStates } from '@/lib/bot/batch-result';

// A bot that acts on explicit IDs documents `--ads` for delete in `help` ("--ads=all|due|<id(s)> (delete) - …").
const DELETE_ADS_HELP = /--ads=\S+ \(delete\)/;
// Commands acting on already-online ads, run with explicit IDs.
const EXPLICIT_ID_RUN = /^(?:delete|extend|reserve|activate)\b.*--ads=(\d+(?:,\d+)*)(?:\s|$)/;

interface Flip { file: string; id: number }
const flipsByJob = new Map<string, Flip[]>();

/** True when the installed bot does not document `--ads` for delete (unknown binary → false: assume current). */
export async function botSkipsInactiveIds(): Promise<boolean> {
  const help = await getInstalledBotHelp();
  return help !== null && !DELETE_ADS_HELP.test(help);
}

function readAdOrNull(file: string): Record<string, unknown> | null {
  try {
    return readAd(file);
  } catch {
    return null; // missing (e.g. deleted by the run) or unreadable YAML
  }
}

/**
 * Right before an explicit-ID run on an old bot: flip the named inactive ads to
 * `active: true` so the bot does not skip them. Scans the same files the bot loads
 * (archive/ included; other users' workspaces excluded). restoreLegacyFlips undoes it.
 */
export async function activateForLegacyBot(jobId: string, command: string, workspace: string): Promise<void> {
  const ids = EXPLICIT_ID_RUN.exec(command)?.[1];
  if (!ids || !(await botSkipsInactiveIds())) return;
  const wanted = new Set(ids.split(',').map(Number));
  const flips: Flip[] = [];
  flipsByJob.set(jobId, flips);
  for (const file of findAdFiles(workspace, { excludeDirs: [path.join(workspace, 'users')] })) {
    const ad = readAdOrNull(file);
    if (!ad || typeof ad.id !== 'number' || !wanted.has(ad.id) || ad.active !== false) continue;
    try {
      writeAd(file, { ...ad, active: true });
      flips.push({ file, id: ad.id }); // recorded per write: a later failure never loses it
    } catch {
      // not flipped → the bot skips this ad, as it would without the shim
    }
  }
}

/**
 * After the job (call in the queue's finally, before onJobCompleted): restore `active: false`
 * on exactly the flipped files, except ads the bot confirmed active. Never throws.
 */
export function restoreLegacyFlips(jobId: string): void {
  const flips = flipsByJob.get(jobId);
  flipsByJob.delete(jobId);
  if (!flips || flips.length === 0) return;
  const job = jobs.get(jobId);
  const confirmed = confirmedReservationStates(job?.output ?? '');
  const failed: number[] = [];
  for (const { file, id } of flips) {
    if (confirmed.get(id) === 'active') continue;
    const ad = readAdOrNull(file);
    if (!ad || ad.active === false) continue;
    try {
      writeAd(file, { ...ad, active: false });
    } catch {
      failed.push(id);
    }
  }
  if (!job) return;
  // Logged at the end: the runner rebuilds job.output from the bot's lines during the run.
  const ids = [...new Set(flips.map((f) => f.id))].join(', ');
  job.output += `\n[Kompatibilität] Bot älter als d211ca4: inaktive Anzeige(n) ${ids} für diesen Lauf kurz aktiviert`;
  if (failed.length > 0) {
    job.output += `\n[Kompatibilität] WARNUNG: active: false für ${failed.join(', ')} nicht wiederhergestellt – bitte prüfen`;
  }
}
