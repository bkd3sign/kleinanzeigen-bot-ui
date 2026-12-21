import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { globSync } from 'glob';
import { validatePathWithin, ApiError } from '@/lib/security/validation';
import { writeFileAtomicSync } from '@/lib/security/private-file';
import { toNFC } from '@/lib/images/normalize';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import { applyCategoryRules, getCategoryRules, isPricelessType } from '@/lib/ads/category-rules';
import { attributesChanged, invalidNumbers, requiredMissing, type CheckedAd, type StoredAttributes } from '@/lib/ads/attribute-checks';
import { completeAdCategory } from '@/lib/ads/category-completion';
import type { Catalog } from '@/types/catalog';

const AD_FILE_EXTENSIONS = new Set(['.yaml', '.yml', '.json']);

// Mirrors the bot's ad_files default (src/kleinanzeigen_bot/model/config_model.py).
export const DEFAULT_AD_FILE_PATTERNS = ['./**/ad_*.{json,yml,yaml}'];

// Our own config/state files that must never be treated as ads, even if a broad user ad_files glob (e.g. ./**/*.yaml) matches them.
// Dotfiles (.bot-config.yaml, .ad-stats.json, ...) are already excluded by globSync's dot:false default; only the non-dot ones are listed.
const NON_AD_BASENAMES = new Set(['config.yaml', 'config.yml', 'config.json', 'users.yaml']);

/**
 * Read the ad_files glob patterns the bot would use, resolved relative to the config file (the workspace). The user workspace config wins
 * over the root config (like readMergedConfig); falls back to the bot default when unset/unreadable. Reads config.yaml directly (no bot spawn).
 */
function getAdFilePatterns(workspace: string): string[] {
  const botDir = process.env.BOT_DIR || process.cwd();
  for (const dir of [workspace, botDir]) {
    try {
      const cfgPath = path.join(dir, 'config.yaml');
      if (!fs.existsSync(cfgPath)) continue;
      const cfg = yaml.load(fs.readFileSync(cfgPath, 'utf-8')) as Record<string, unknown> | undefined;
      const pats = cfg?.ad_files;
      if (Array.isArray(pats) && pats.length > 0 && pats.every((p) => typeof p === 'string')) {
        return pats as string[];
      }
    } catch {
      // Unreadable/invalid config — try the next location, then the default.
    }
  }
  return DEFAULT_AD_FILE_PATTERNS;
}

/** True when `child` is `parent` itself or nested inside it. */
function isWithin(parent: string, child: string): boolean {
  const p = path.resolve(parent);
  const c = path.resolve(child);
  return c === p || c.startsWith(p + path.sep);
}

/**
 * Shared "is this an ad file" rule: ad extension, not one of our config/state files, no dot
 * segment below the workspace (globSync's dot:false), outside the templates dir.
 */
function isAdFilePath(abs: string, workspace: string): boolean {
  if (!AD_FILE_EXTENSIONS.has(path.extname(abs).toLowerCase())) return false;
  if (NON_AD_BASENAMES.has(path.basename(abs))) return false;
  const rel = path.relative(path.resolve(workspace), path.resolve(abs));
  if (rel.split(path.sep).some((seg) => seg.startsWith('.'))) return false;
  return !isWithin(path.join(workspace, 'ads', 'templates'), abs);
}

/**
 * Find all ad config files in a workspace, driven by the bot's ad_files glob (so the GUI loads exactly what the bot loads).
 * @param workspace  Glob base — the directory holding config.yaml.
 * @param opts.scanDir      Restrict results to this subtree (default: whole workspace).
 * @param opts.excludeDirs  Additional subtrees to exclude (e.g. the archive dir).
 */
export function findAdFiles(
  workspace: string,
  opts?: { scanDir?: string; excludeDirs?: string[] },
): string[] {
  const patterns = getAdFilePatterns(workspace);
  const scanDir = opts?.scanDir ?? workspace;
  const templateDir = path.join(workspace, 'ads', 'templates');
  const excluded = [templateDir, ...(opts?.excludeDirs ?? [])];

  let matches: string[];
  try {
    matches = globSync(patterns, { cwd: workspace, absolute: true, nodir: true });
  } catch {
    matches = [];
  }

  const out = new Set<string>();
  for (const match of matches) {
    const abs = path.resolve(match);
    if (!isAdFilePath(abs, workspace)) continue;
    if (!isWithin(scanDir, abs)) continue;
    if (excluded.some((dir) => isWithin(dir, abs))) continue;
    out.add(abs);
  }
  return [...out].sort();
}

/**
 * Read and parse an ad YAML file.
 */
export function readAd(filePath: string): Record<string, unknown> {
  const content = fs.readFileSync(filePath, 'utf-8');
  try {
    return (yaml.load(content) as Record<string, unknown>) ?? {};
  } catch {
    // Fallback: strip the description block that often contains problematic
    // Unicode chars (curly quotes from bot downloads) and re-parse
    try {
      const stripped = content.replace(
        /^(description:\s*\|[-+]?\s*\n)([\s\S]*?)(\n\w)/m,
        (_m, prefix, _desc, next) => `${prefix}  (Beschreibung konnte nicht geladen werden)\n${next}`,
      );
      const data = (yaml.load(stripped) as Record<string, unknown>) ?? {};
      // Re-read the raw description from the original content
      const descMatch = content.match(/^description:\s*\|[-+]?\s*\n([\s\S]*?)(?=\n[a-z_]+:)/m);
      if (descMatch) {
        data.description = descMatch[1].replace(/^ {2}/gm, '').trim();
      }
      return data;
    } catch {
      return { _parse_error: true, title: path.basename(filePath, '.yaml') };
    }
  }
}

/**
 * Write ad data to a YAML file. GIVE_AWAY and NOT_APPLICABLE ads never get a `price` key: the bot
 * rejects any price there (even 0) and validates every ad file on every run, so one such file breaks all commands.
 */
export function writeAd(
  filePath: string,
  data: Record<string, unknown>,
): void {
  const toWrite = isPricelessType(data.price_type) && 'price' in data
    ? Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'price'))
    : data;
  const content = yaml.dump(toWrite, {
    flowLevel: -1,
    sortKeys: false,
    noCompatMode: true,
  });
  writeFileAtomicSync(filePath, content, { refuseReadOnly: true });
}

export function findAdByFile(
  filename: string,
  workspace: string,
): { path: string; ad: Record<string, unknown> } | null {
  const nfc = toNFC(filename);
  const folderName = path.basename(path.dirname(nfc));
  const fileBaseName = path.basename(nfc);

  // Build all plausible relative paths.
  const relativePaths: string[] = [nfc, path.join('ads', nfc)];
  if (folderName && folderName !== '.' && folderName !== nfc) {
    // File may have been moved by archive/unarchive — try standard locations.
    relativePaths.push(
      path.join('downloaded-ads', folderName, fileBaseName),
      path.join('ads', folderName, fileBaseName),
      path.join('archive', 'downloads', folderName, fileBaseName),
      path.join('archive', 'ads', folderName, fileBaseName),
    );
  }

  // Try each path — resolveExistingPath checks both NFC and NFD on disk
  // (Linux ext4 matches byte-exact, so files written in NFD need NFD lookup).
  for (const relPath of relativePaths) {
    const candidate = path.join(workspace, relPath);
    try {
      validatePathWithin(candidate, workspace);
      const resolved = resolveExistingPath(candidate);
      if (resolved && isAdFilePath(resolved, workspace) && fs.statSync(resolved).isFile()) {
        return { path: resolved, ad: readAd(resolved) };
      }
    } catch { /* path traversal */ }
  }

  return null;
}

/**
 * Refuse an ad whose category has required fields without a value (422 „Pflichtfeld fehlt: <Label>“; only with
 * `requireFields`) or a number the form would not accept. Without a catalog there is nothing to check against.
 */
export function assertAttributesComplete(ad: CheckedAd, catalog: Catalog | null, requireFields = true): void {
  if (!catalog) return;
  const missing = requireFields ? requiredMissing(ad, catalog) : [];
  if (missing.length > 0) throw new ApiError(422, `Pflichtfeld fehlt: ${missing.map((a) => a.label).join(', ')}`);
  const invalid = invalidNumbers(ad, catalog);
  if (invalid.length > 0) throw new ApiError(422, `Ungültiger Wert: ${invalid.map((p) => `${p.attr.label} (${p.message})`).join(', ')}`);
}

/**
 * Apply update data to an ad dict, handling nested contact, auto_price_reduction and special_attributes fields. An update that sends `category`
 * or `special_attributes` has its numbers checked; required fields must be filled only when it changes the stored category or attributes.
 */
export function applyAdUpdates(
  ad: Record<string, unknown>,
  updates: Record<string, unknown>,
  catalog: Catalog | null = null,
): void {
  const touchesAttributes = 'category' in updates || 'special_attributes' in updates;
  const stored: StoredAttributes = { category: ad.category, special_attributes: { ...(ad.special_attributes as Record<string, unknown> | undefined) } };
  const contactFields: Record<string, string> = {
    contact_name: 'name',
    contact_zipcode: 'zipcode',
    contact_location: 'location',
    contact_street: 'street',
    contact_phone: 'phone',
  };

  const contactUpdates: Record<string, unknown> = {};
  for (const [field, key] of Object.entries(contactFields)) {
    if (field in updates) {
      contactUpdates[key] = updates[field];
      delete updates[field];
    }
  }

  if (Object.keys(contactUpdates).length > 0) {
    const existing =
      (ad.contact as Record<string, unknown>) ?? {};
    ad.contact = { ...existing, ...contactUpdates };
  }

  if ('auto_price_reduction' in updates) {
    ad.auto_price_reduction = updates.auto_price_reduction;
    delete updates.auto_price_reduction;
  }

  if ('special_attributes' in updates) {
    // Strip category prefix from keys (e.g. "kleidung_herren.art_s" → "art_s")
    const raw = updates.special_attributes ?? {};
    ad.special_attributes = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k.includes('.') ? k.split('.').pop()! : k, v]),
    );
    delete updates.special_attributes;
  }

  // Deprecated shipping_costs and a cleared republication_interval (bot default applies) are removed instead of written as `null`.
  for (const key of ['shipping_costs', 'republication_interval'] as const) {
    if (key in updates && updates[key] == null) {
      delete ad[key];
      delete updates[key];
    }
  }

  // Apply remaining top-level fields
  Object.assign(ad, updates);

  // Switching to GIVE_AWAY / NOT_APPLICABLE must not leave the old price behind (see writeAd).
  if (isPricelessType(ad.price_type)) delete ad.price;

  // A parent category that still needs its picker value gets it appended (the installed bot rejects the short path).
  if (touchesAttributes) completeAdCategory(ad, catalog);

  // What the category forbids never reaches the file, whatever the client sent (the form applies the same rules).
  if (RULE_BOUND_KEYS.some((k) => k in updates)) fitAdToCategory(ad, catalog);

  if (touchesAttributes) assertAttributesComplete(ad as CheckedAd, catalog, attributesChanged(stored, ad as StoredAttributes, catalog));
}

// Ad fields a category's rule set decides over (see `applyCategoryRules`); an update that touches none leaves the ad alone.
const RULE_BOUND_KEYS = ['category', 'type', 'price', 'price_type', 'shipping_type', 'sell_directly'];

/**
 * Apply the category's rule set to a stored ad in place: no price where the category has none, no Versand, no „Direkt kaufen“, no wanted ad
 * where only offers exist, and no price reduction without a price. The rule set is shared with the form and the generator (`applyCategoryRules`).
 * Without a catalog or rules the ad stays as it is.
 */
export function fitAdToCategory(ad: Record<string, unknown>, catalog: Catalog | null): void {
  const rules = catalog && typeof ad.category === 'string' ? getCategoryRules(catalog, ad.category) : null;
  if (!rules) return;
  const fitted = applyCategoryRules(ad, rules);
  for (const key of Object.keys(ad)) if (!(key in fitted)) delete ad[key];
  Object.assign(ad, fitted);
  const apr = ad.auto_price_reduction as { enabled?: boolean } | null | undefined;
  if (isPricelessType(ad.price_type) && apr?.enabled) ad.auto_price_reduction = { ...apr, enabled: false };
}
