import path from 'path';
import { isValidCategoryArg } from '@/lib/bot/category-arg';

// Commands a schedule may run (prevents arbitrary command injection via schedules)
const ALLOWED_BOT_COMMANDS = new Set([
  'publish',
  'verify',
  'delete',
  'update',
  'download',
  'extend',
  'update-check',
  'update-content-hash',
  'diagnose',
  'draft',
  'sync-status',
]);

// Commands the GUI itself queues; replaying a stored job (repeat, MFA retry) may use these.
const REPLAYABLE_BOT_COMMANDS = new Set([
  ...ALLOWED_BOT_COMMANDS,
  'status',
  'list',
  'reserve',
  'activate',
  'draft',
  'sync-status',
  'fields',
  'create-config',
  'diagnose',
]);

// --ads keywords per command, mirroring the keywords the /api/bot routes accept
const ONLINE_ADS_KEYWORDS = new Set(['all']);
const ADS_KEYWORDS_BY_COMMAND: Record<string, Set<string>> = {
  publish: new Set(['all', 'due', 'new', 'changed']),
  draft: new Set(['new']),
  update: new Set(['all', 'changed']),
  download: new Set(['all', 'new', 'drafts']),
  'sync-status': ONLINE_ADS_KEYWORDS,
  extend: ONLINE_ADS_KEYWORDS,
  delete: ONLINE_ADS_KEYWORDS,
  reserve: ONLINE_ADS_KEYWORDS,
  activate: ONLINE_ADS_KEYWORDS,
};
// Replays (repeat, MFA retry) also know the profile's mass delete; schedules never may run it.
const REPLAY_ADS_KEYWORDS: Record<string, Set<string>> = {
  ...ADS_KEYWORDS_BY_COMMAND,
  delete: new Set(['all', 'online-all']),
  'sync-status': ONLINE_ADS_KEYWORDS,
};

/**
 * Validate a bot command string: the command name against a whitelist, and every following token
 * against an explicit flag allowlist. The bot parses global flags by prefix (last one wins), so
 * anything else (--config, --workspace-mode, abbreviations) must never reach its argv.
 */
export function validateBotCommand(command: string, allowed: Set<string> = ALLOWED_BOT_COMMANDS, adsKeywords: Record<string, Set<string>> = ADS_KEYWORDS_BY_COMMAND): void {
  const [base = '', ...flags] = command.trim().split(/\s+/);
  if (!allowed.has(base)) {
    throw new ApiError(
      400,
      `Ungültiger Bot-Befehl „${base}“. Erlaubt: ${Array.from(allowed).sort().join(', ')}.`,
    );
  }
  const seen = new Set<string>();
  for (const flag of flags) {
    const name = flag.startsWith('--ads=') ? '--ads' : flag.startsWith('--category=') ? '--category' : flag === '-v' ? '--verbose' : flag;
    if (seen.has(name)) throw new ApiError(400, `Flag „${flag}“ doppelt für den Befehl „${base}“`);
    seen.add(name);
    if (name === '--ads') {
      const keywords = adsKeywords[base];
      if (!keywords) throw new ApiError(400, `Flag „${flag}“ ist für den Befehl „${base}“ nicht erlaubt`);
      validateAdsParam(flag.slice('--ads='.length), keywords);
    } else if (name === '--verbose') {
      continue;
    } else if ((name === '--force' || name === '--keep-old') && base === 'publish') {
      continue;
    } else if (name === '--category' && base === 'fields' && isValidCategoryArg(flag.slice('--category='.length))) {
      continue;
    } else {
      throw new ApiError(400, `Flag „${flag}“ ist für den Befehl „${base}“ nicht erlaubt`);
    }
  }
}

/** Re-validate a stored job command before replaying it (repeat, MFA retry). */
export function validateReplayCommand(command: string): void {
  validateBotCommand(command, REPLAYABLE_BOT_COMMANDS, REPLAY_ADS_KEYWORDS);
}

// Valid keywords for the --ads CLI flag
const VALID_ADS_VALUES = new Set(['all', 'due', 'new', 'changed']);

// Regex: comma-separated numeric IDs
const ADS_ID_PATTERN = /^\d+(?:,\d+)*$/;

/**
 * Validate the --ads parameter to prevent command injection.
 * Allows: known keywords (all, due, new, changed) or comma-separated numeric IDs.
 */
export function validateAdsParam(
  ads: string,
  allowedKeywords: Set<string> = VALID_ADS_VALUES,
): string {
  const trimmed = ads.trim();
  if (!trimmed) {
    throw new ApiError(400, 'Parameter „ads“ darf nicht leer sein');
  }
  if (allowedKeywords.has(trimmed)) {
    return trimmed;
  }
  if (ADS_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }
  const allowed = Array.from(allowedKeywords).sort().join(', ');
  throw new ApiError(
    400,
    `Ungültiger Wert für „ads“: „${trimmed}“. Erlaubt: ${allowed} oder kommagetrennte numerische IDs.`,
  );
}

/**
 * Generate a safe user ID from email — alphanumeric, dots, hyphens, underscores only.
 */
export function sanitizeUserId(email: string): string {
  let safeId = email.toLowerCase().trim();
  // Replace @ and other unsafe chars with underscore
  safeId = safeId.replace(/[^a-z0-9._-]/g, '_');
  // Prevent path traversal
  safeId = safeId.replace(/\.\./g, '_').replace(/^[._-]+|[._-]+$/g, '');
  if (!safeId) {
    throw new ApiError(400, 'Ungültige E-Mail-Adresse für die Nutzer-ID');
  }
  return safeId;
}

/**
 * Ensure resolved path is within root directory. Raises 403 on traversal attempt.
 */
export function validatePathWithin(targetPath: string, root: string): string {
  const resolved = path.resolve(targetPath);
  const resolvedRoot = path.resolve(root);
  if (!resolved.startsWith(resolvedRoot + path.sep) && resolved !== resolvedRoot) {
    throw new ApiError(403, 'Zugriff verweigert: ungültiger Pfad');
  }
  return resolved;
}

// Template slugs come from slugFromName ([a-z0-9_]); '-' kept for hand-made folders.
const SAFE_SLUG = /^[A-Za-z0-9_-]+$/;

/** True for a plain template slug that cannot leave the templates dir. */
export function isSafeSlug(slug: string): boolean {
  return SAFE_SLUG.test(slug);
}

/** True for a bare file name (no directory part, no traversal, no NUL). Bot glob patterns like `*.jpg` pass. */
export function isSafeFileName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..'
    && !name.includes('\0') && !name.includes('/') && !name.includes('\\');
}

/**
 * Lightweight API error with HTTP status code.
 */
export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
