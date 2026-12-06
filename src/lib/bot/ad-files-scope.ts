import path from 'path';
import { resolveArchiveDir } from '@/lib/bot/archive';
import { DEFAULT_AD_FILE_PATTERNS } from '@/lib/yaml/ads';

// Root-level ads plus every top-level folder except the archive. The bot globs with wcmatch
// (GLOBSTAR|BRACE|EXTGLOB, no NEGATE), so `!(archive)` works while a `!pattern` entry would not.
export const archiveFreeAdFilePatterns = (archiveDirName = 'archive'): string[] => [
  './ad_*.{json,yml,yaml}',
  `./!(${archiveDirName})/**/ad_*.{json,yml,yaml}`,
];

// Keyword runs of these commands skip inactive (= archived) ads anyway; scanning the archive only
// adds one "ÜBERSPRUNGEN" line per archived ad. download dedupes against all local ads, and
// delete/reserve/activate may target an archived ad that is still online, so they keep it.
const ARCHIVE_FREE_COMMANDS = new Set(['publish', 'draft', 'update', 'extend', 'verify']);

function namesExplicitIds(command: string): boolean {
  const ads = command.split(/\s+/).find((t) => t.startsWith('--ads='))?.slice('--ads='.length) ?? '';
  return ads.split(',').some((token) => /^\d+$/.test(token.trim()));
}

const isDefaultPattern = (value: unknown): boolean =>
  value === undefined ||
  (Array.isArray(value) && value.length === DEFAULT_AD_FILE_PATTERNS.length &&
    value.every((p, i) => p === DEFAULT_AD_FILE_PATTERNS[i]));

/**
 * Narrow the per-run bot config's `ad_files` so the bot does not scan `archive/` when the run
 * cannot use archived ads. User-defined patterns are never rewritten.
 */
export function scopeAdFilesForCommand(merged: Record<string, unknown>, command: string, workspace: string): void {
  const baseCmd = command.split(/\s+/)[0];
  if (!ARCHIVE_FREE_COMMANDS.has(baseCmd) || namesExplicitIds(command)) return;
  if (!isDefaultPattern(merged.ad_files)) return;
  merged.ad_files = archiveFreeAdFilePatterns(path.relative(workspace, resolveArchiveDir(workspace)));
}
