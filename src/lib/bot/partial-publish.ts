// Partial publish: a publish run for exactly the ad files the user (or the scheduler) chose. A new ad has no id, so the files go into the
// per-run bot config's `ad_files` (server-side only, never a CLI argument; `--config` stays blocked in validateReplayCommand).
// Files of a user request are checked by `validatePublishFiles` (publish-files.ts).

/** wcmatch (GLOBSTAR | BRACE | EXTGLOB) syntax characters; a backslash makes each one literal. */
const GLOB_SPECIAL = /[\\*?[\]{}()!|+@]/g;

/** The `ad_files` patterns of a partial publish run: one escaped literal path per file, relative to the config. */
export function adFilesPatterns(files: string[]): string[] {
  return files.map((file) => `./${file.replace(GLOB_SPECIAL, '\\$&')}`);
}

// ` -> found 3 ad config files` (en) / ` -> 3 Anzeigendateien gefunden` (de), the bot's count of matched files.
const FOUND_FILES = /->\s*(?:found\s+(\d+)\s+ad config files?|(\d+)\s+Anzeigendatei(?:en)?\s+gefunden)/i;

/**
 * Job log line when the bot matched another number of ad files than the run chose (the bot exits 0 with „No new/outdated ads found“ when
 * nothing matches). Null when it matches or the bot's count is not in the output.
 */
export function adFilesMismatch(files: string[] | undefined, runOutput: string, label = 'Teilveröffentlichung'): string | null {
  if (!files?.length) return null;
  const m = FOUND_FILES.exec(runOutput);
  const found = m ? Number(m[1] ?? m[2]) : null;
  if (found === null || found === files.length) return null;
  return `[${label}] Der Bot hat ${found} statt der ${files.length} gewählten Anzeigendateien gefunden – Ergebnis prüfen`;
}
