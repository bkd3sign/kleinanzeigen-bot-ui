// Batch summaries carry the failure count in parentheses on the final "FERTIG:"/"DONE:" line (German under --lang=de,
// English as fallback), e.g. "FERTIG: 3 Anzeigen von 4 Anzeigen heruntergeladen (1 fehlgeschlagen)".
// publish/update exit 1 on any failure; download exits 0.
const SUMMARY_FAILED = /(?:FERTIG|DONE):.*\((\d+) (?:fehlgeschlagen|failed)\)/g;
const TRUNCATED_MARKER = '--- Output truncated';

/** Total failures reported by batch summary lines (0 when none reported). */
export function reportedBatchFailures(output: string): number {
  let failed = 0;
  for (const m of output.matchAll(SUMMARY_FAILED)) failed += Number(m[1]);
  return failed;
}

/**
 * True when the job log cannot prove a complete batch: some ads failed, or the
 * output was truncated so the summary may be missing.
 */
export function isBatchIncomplete(output: string): boolean {
  return reportedBatchFailures(output) > 0 || output.includes(TRUNCATED_MARKER);
}

/** Commands whose result is reported per ad (one outcome line each) rather than in a "(N failed)" summary. */
export const PER_AD_COMMANDS: ReadonlySet<string> = new Set(['delete', 'extend', 'reserve', 'activate', 'sync-status']);

// The timestamp the runner puts in front of every output line, e.g. "2026-12-05 10:00:00,000 ".
export const RUNNER_TIMESTAMP = String.raw`\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3} `;
// Start of a bot log line: the runner's optional timestamp, then the log level, e.g. "2026-12-05 10:00:00,000 [INFO] ".
export const BOT_LINE_START = String.raw`^(?:${RUNNER_TIMESTAMP})?\[[^\]\n]+\]\s+`;
// An ad title as the bot names it: [title] on the console, 'title' in the log file (first capture group).
export const BOT_NAME = String.raw`['[](.+?)['\]]`;

// Per-ad outcome lines start with "-> " right after the log level (optionally behind a timestamp) and appear on any level, e.g.
// "[INFO]  -> ERFOLG: Anzeige 'X' (ID: 1) gelöscht". Anchoring to the line start keeps markers inside ad titles from counting.
// Skipped ads (ÜBERSPRUNGEN/SKIPPED) count as neither, except the sync-status skip for a changed id (see perAdOutcomes).
export const PER_AD_LINE_PREFIX = `${BOT_LINE_START}-> `;
// The kinds of a failed per-ad line, shared by the job status (count) and the issue list (cause).
export const PER_AD_FAILURE_KINDS = 'FEHLER|FEHLGESCHLAGEN|FAILED';
const PER_AD_SUCCESS = new RegExp(`${PER_AD_LINE_PREFIX}(?:ERFOLG|SUCCESS):`, 'gm');
const PER_AD_FAILURE = new RegExp(`${PER_AD_LINE_PREFIX}(?:${PER_AD_FAILURE_KINDS}):`, 'gm');
const SYNC_SUCCESS = new RegExp(`${PER_AD_LINE_PREFIX}(?:AKTUALISIERT|UPDATED|UNVERÄNDERT|UNCHANGED):`, 'gm');
// sync-status reports an ad whose file got another id meanwhile as skipped, but counts it as failed (exit 1).
const SYNC_ID_CHANGED = new RegExp(`${PER_AD_LINE_PREFIX}(?:ÜBERSPRUNGEN|SKIPPED): (?:Anzeige|ad) ${BOT_NAME} (?:hat seit dem Laden ihre ID geändert|changed its ID since it was loaded)`, 'gm');

/**
 * Counts per-ad outcome lines. With `countSyncSuccess` (sync-status), the updated/unchanged lines also count as successes and an ad
 * skipped for a changed id counts as failed, as the bot counts it.
 */
export function perAdOutcomes(output: string, countSyncSuccess = false): { succeeded: number; failed: number } {
  let succeeded = (output.match(PER_AD_SUCCESS) ?? []).length;
  let failed = (output.match(PER_AD_FAILURE) ?? []).length;
  if (countSyncSuccess) {
    succeeded += (output.match(SYNC_SUCCESS) ?? []).length;
    failed += (output.match(SYNC_ID_CHANGED) ?? []).length;
  }
  return { succeeded, failed };
}

// Per-ad confirmation the bot logs after re-reading the KA state (reserve_flow), e.g.
// " -> ERFOLG: Anzeige 'X' (ID: 123) ist jetzt reserviert" / "... is now active".
const STATE_CONFIRMED = /(?:ERFOLG|SUCCESS):.*\(ID: (\d+)\) (?:ist jetzt|is now) (reserviert|reserved|aktiv|active)\b/g;

/** KA states the bot confirmed in this run, keyed by ad id ("paused" = reserved). */
export function confirmedReservationStates(output: string): Map<number, 'paused' | 'active'> {
  const states = new Map<number, 'paused' | 'active'>();
  for (const m of output.matchAll(STATE_CONFIRMED)) {
    states.set(Number(m[1]), m[2] === 'reserviert' || m[2] === 'reserved' ? 'paused' : 'active');
  }
  return states;
}

// Per-ad confirmation of a delete, e.g. " -> ERFOLG: Anzeige [X] (ID: 123) gelöscht" / " -> SUCCESS: deleted ad 'X' (ID: 123)".
const DELETE_CONFIRMED = new RegExp(String.raw`${PER_AD_LINE_PREFIX}(?:ERFOLG: Anzeige .*\(ID: (\d+)\) gelöscht|SUCCESS: deleted ad .*\(ID: (\d+)\))\s*$`, 'gm');

/** IDs the bot confirmed as deleted in this run. */
export function confirmedDeletedIds(output: string): number[] {
  return [...output.matchAll(DELETE_CONFIRMED)].map((m) => Number(m[1] ?? m[2]));
}

// A direct-purchase ad whose shipping price matches no predefined option is saved with sell_directly=false and
// shipping_options=[], logged per ad, e.g. "Anzeige 123: Keine vordefinierte Versandoption konnte ermittelt werden. ...".
const UNRESOLVED_SHIPPING = /\b(?:Anzeige|Ad) (\d+): (?:Keine vordefinierte Versandoption konnte ermittelt werden|no predefined shipping option could be extracted)/g;

/** IDs of ads the bot saved without a predefined shipping option in this run. */
export function unresolvedShippingAdIds(output: string): number[] {
  return [...output.matchAll(UNRESOLVED_SHIPPING)].map((m) => Number(m[1]));
}

// On download the bot reads the selected shipping options from the ad's edit form and logs it per ad, e.g.
// "Anzeige 123: Versandoptionen aus dem Bearbeitungsformular gelesen: DHL_2". No line (older bot, form unreachable) = price-match guess.
const EDIT_FORM_SHIPPING = /\b(?:Anzeige|Ad) (\d+): (?:Versandoptionen aus dem Bearbeitungsformular gelesen|shipping options read from edit form):/g;

/** IDs of ads whose shipping options the bot read from the KA edit form in this run. */
export function editFormShippingAdIds(output: string): Set<number> {
  return new Set([...output.matchAll(EDIT_FORM_SHIPPING)].map((m) => Number(m[1])));
}
