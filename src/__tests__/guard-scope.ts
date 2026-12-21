import { execFileSync } from 'node:child_process';

/* Scope helper for the design guards: skip files git ignores, so the guards always check
   exactly the files that would ship. Works in any checkout, with or without ignored files:
   when git is unavailable every file is checked. Always batch paths into ONE git call. */

/** Paths git reports as ignored for the given list, resolved with ONE git call (empty on git failure). */
function ignoredSet(relPaths: string[]): Set<string> {
  if (!relPaths.length) return new Set();
  try {
    // check-ignore prints the ignored subset of stdin paths; one process for the whole batch.
    const out = execFileSync('git', ['check-ignore', '--stdin', '--'], {
      input: relPaths.join('\n'),
      encoding: 'utf-8',
      maxBuffer: 16 * 1024 * 1024,
    });
    return new Set(out.split('\n').filter(Boolean));
  } catch {
    return new Set(); // git failed or no checkout: check every file
  }
}

/** Filter a walked file list down to files the guards should check (one batched git call). */
export function excludeIgnored(files: string[], rel: (f: string) => string): string[] {
  const rels = files.map(rel);
  const ignored = ignoredSet(rels);
  return files.filter((_, i) => !ignored.has(rels[i]));
}
