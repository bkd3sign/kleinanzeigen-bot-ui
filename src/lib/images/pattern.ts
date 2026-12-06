// The bot globs with wcmatch BRACE|EXTGLOB: braces expand before matching (`.{.,}` becomes `..`).
// Only flat, non-empty alnum brace lists (e.g. `*.{jpg,png}`) and no extglobs are allowed.
const UNSAFE_BRACE = /\{(?![A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*\})/;
const EXTGLOB = /[@!+*?]\(/;

/**
 * True for an image entry that stays inside the ad folder: a relative path or glob without
 * `..` segments, no absolute/drive-letter prefix, no backslash, no NUL, no risky brace/extglob syntax.
 * Pure, safe for client bundles.
 */
export function isSafeImagePattern(pattern: string): boolean {
  if (pattern === '' || pattern.includes('\0') || pattern.includes('\\')) return false;
  if (pattern.startsWith('/') || /^[A-Za-z]:/.test(pattern)) return false;
  if (UNSAFE_BRACE.test(pattern) || EXTGLOB.test(pattern)) return false;
  return !pattern.split('/').some((seg) => seg === '..');
}
