import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import yaml from 'js-yaml';
import type { SetupData } from '@/types/bot';
import { writePrivateFileSync } from '@/lib/security/private-file';

// Default AI configuration — written to server config.yaml during setup.
// Users can customize prompts directly in the config file after setup.
export const AI_DEFAULTS = {
  base_url: 'https://openrouter.ai/api/v1',
  model: 'openai/gpt-4.1-nano',
  model_vision: 'openai/gpt-4.1-mini',
  prompt: 'Du bist ein Kleinanzeigen-Texter. Erstelle eine Anzeige mit Titel, Beschreibung, Highlights und technischen Daten. Antworte NUR mit einem JSON-Objekt: { "title", "description", "price", "price_type", "type", "shipping_type", "shipping_size", "shipping_options", "price_hint": { "uvp", "market_low", "market_high", "suggestion", "condition_note" } }. Pflicht-Enum-Werte (nur Englisch): type=OFFER|WANTED, price_type=FIXED|NEGOTIABLE|GIVE_AWAY, shipping_type=PICKUP|SHIPPING|NOT_APPLICABLE. Keine deutschen Werte wie Angebot, Gesuch, VHB, Versand, Abholung.',
  prompt_vision: 'Du bist ein Kleinanzeigen-Texter. Analysiere die Fotos und erstelle eine Anzeige. Beschreibe Artikel, Zustand, Highlights und technische Daten. Antworte NUR mit einem JSON-Objekt: { "title", "description", "price", "price_type", "type", "shipping_type", "shipping_size", "shipping_options", "price_hint": { "uvp", "market_low", "market_high", "suggestion", "condition_note" } }. Pflicht-Enum-Werte (nur Englisch): type=OFFER|WANTED, price_type=FIXED|NEGOTIABLE|GIVE_AWAY, shipping_type=PICKUP|SHIPPING|NOT_APPLICABLE. Keine deutschen Werte wie Angebot, Gesuch, VHB, Versand, Abholung.',
};

/**
 * Whether a login value is an environment-variable placeholder the bot resolves at runtime (`${VAR}` / `${VAR:-default}`, e.g.
 * `${KLEINANZEIGEN_BOT_USERNAME}`). Such values are managed outside the GUI: left untouched in config.yaml and never synced to or
 * validated against the app login (users.yaml).
 */
export function isEnvPlaceholder(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^\$\{[A-Za-z_][A-Za-z0-9_]*(:-.*)?\}$/.test(value.trim());
}

/**
 * Detect browser binary location based on platform.
 */
function detectBrowserBinary(): string {
  if (fs.existsSync('/usr/bin/chromium')) {
    // Docker / Linux with Chromium installed
    return '/usr/bin/chromium';
  }
  if (os.platform() === 'darwin') {
    return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  }
  // Let the bot auto-detect
  return '';
}

/**
 * Default browser configuration for the bot CLI.
 */
export const BROWSER_DEFAULTS: Record<string, unknown> = {
  arguments: [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--password-store=basic',
  ],
  binary_location: detectBrowserBinary(),
  // Must stay false: the warm-login session lives on a PERSISTENT profile; a private/incognito
  // window discards cookies on close. buildBrowserConfig also enforces false at runtime.
  use_private_window: false,
  extensions: [],
  user_data_dir: '',
  profile_name: '',
  // Default browser mode — overridden per workspace via config.yaml browser.mode
  mode: 'auto',
};

/** `ad_defaults.republication_interval` of the workspace config: the bot uses it for ads without their own interval. */
export function adDefaultRepublicationInterval(workspace: string): number | undefined {
  try {
    const defaults = readMergedConfig(workspace).ad_defaults as { republication_interval?: unknown } | undefined;
    return typeof defaults?.republication_interval === 'number' ? defaults.republication_interval : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read config.yaml from a workspace directory.
 */
export function readConfig(workspace: string): Record<string, unknown> {
  const configPath = path.join(workspace, 'config.yaml');
  if (!fs.existsSync(configPath)) {
    return {};
  }
  const content = fs.readFileSync(configPath, 'utf-8');
  return (yaml.load(content) as Record<string, unknown>) ?? {};
}

/**
 * Write config.yaml to a workspace directory.
 */
export function writeConfig(
  workspace: string,
  config: Record<string, unknown>,
): void {
  const configPath = path.join(workspace, 'config.yaml');
  const content = yaml.dump(config, {
    flowLevel: -1,
    sortKeys: false,
    noCompatMode: true,
  });
  writePrivateFileSync(configPath, content);
}

// User-specific config keys written to users/<id>/config.yaml in multi-user mode.
// Everything else (browser, captcha, timeouts, update_check, publishing, download,
// diagnostics, ad_files, categories) is server config and stays in the root config.yaml.
export const USER_CONFIG_KEYS = new Set(['login', 'ad_defaults']);

/**
 * Read merged config: root config (source of truth for server settings) + user
 * settings from workspace. Bot defaults only fill in keys that are completely
 * absent — the root config is never overwritten.
 */
export function readMergedConfig(workspace: string): Record<string, unknown> {
  const botDir = process.env.BOT_DIR || process.cwd();
  const rootConfig = readConfig(botDir);
  const defaults = loadBotDefaults();

  // Start with bot defaults, then layer root config (server truth), then user config
  let config: Record<string, unknown>;
  if (workspace === botDir) {
    config = fillMissingDefaults(rootConfig, defaults);
  } else {
    const userConfig = readConfig(workspace);
    // Per-user keys never fall back to the owner's root values (not yet migrated / failed migration)
    const sharedRoot = Object.fromEntries(
      Object.entries(rootConfig).filter(([key]) => !USER_CONFIG_KEYS.has(key)),
    );
    const merged = { ...sharedRoot, ...userConfig };
    config = fillMissingDefaults(merged, defaults);
  }

  // Fill missing browser keys from defaults but never overwrite root config values
  if (!config.browser || !Object.keys(config.browser as object).length) {
    config.browser = { ...BROWSER_DEFAULTS };
  } else {
    config.browser = fillMissingDefaults(
      config.browser as Record<string, unknown>,
      BROWSER_DEFAULTS,
    );
  }

  return config;
}

/**
 * Apply updates onto a config. User sections (USER_CONFIG_KEYS) merge one level deep (a partial `{ login: { password } }` keeps
 * `login.username` / `login.entry_mode`); server sections are replaced, as the Settings page sends them whole. Mutates and returns `config`.
 */
function applyConfigUpdates(
  config: Record<string, unknown>,
  updates: Record<string, unknown>,
): Record<string, unknown> {
  const isSection = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
  for (const [key, value] of Object.entries(updates)) {
    const existing = config[key];
    config[key] = USER_CONFIG_KEYS.has(key) && isSection(value) && isSection(existing)
      ? { ...(existing as Record<string, unknown>), ...(value as Record<string, unknown>) }
      : value;
  }
  return config;
}

/**
 * Write config updates: user-specific keys to the workspace config, server-wide
 * keys to the root config (single-user mode: everything to root).
 */
export function writeUserConfig(
  workspace: string,
  updates: Record<string, unknown>,
): void {
  const botDir = process.env.BOT_DIR || process.cwd();

  if (workspace === botDir) {
    writeConfig(botDir, applyConfigUpdates(readConfig(botDir), updates));
    return;
  }

  // Multi user: split user vs server keys
  const userUpdates: Record<string, unknown> = {};
  const serverUpdates: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(updates)) {
    if (USER_CONFIG_KEYS.has(key)) {
      userUpdates[key] = value;
    } else {
      serverUpdates[key] = value;
    }
  }

  if (Object.keys(userUpdates).length > 0) {
    writeConfig(workspace, applyConfigUpdates(readConfig(workspace), userUpdates));
  }

  // Write server keys to root config (admin only)
  if (Object.keys(serverUpdates).length > 0) {
    writeConfig(botDir, applyConfigUpdates(readConfig(botDir), serverUpdates));
  }
}

/**
 * Empty fallback, only used when the bot binary is completely unavailable (e.g. local dev without bot installed); otherwise
 * loadBotDefaults() provides the defaults via `create-config`.
 */
export const CONFIG_DEFAULTS: Record<string, unknown> = {
  ad_defaults: {
    active: true,
    type: 'OFFER',
    price_type: 'NEGOTIABLE',
    shipping_type: 'SHIPPING',
    sell_directly: false,
    republication_interval: 7,
    description_prefix: '',
    description_suffix: '',
    contact: {
      name: '',
      street: '',
      zipcode: '',
      location: '',
      phone: '',
    },
  },
  download: {
    folder_name_template: 'ad_{id}',
    rename_existing_folders: true,
  },
};

/**
 * In-memory cache for bot-generated defaults.
 * Populated once per server process via loadBotDefaults().
 */
let botDefaultsCache: Record<string, unknown> | null = null;
// Fallback defaults while the bot cannot be asked; retried after BOT_DEFAULTS_RETRY_MS.
let botDefaultsFallback: { value: Record<string, unknown>; retryAt: number } | null = null;
const BOT_DEFAULTS_RETRY_MS = 5 * 60 * 1000;

/**
 * Apply product-level default overrides on top of the bot's own defaults (non-mutating). They are the effective default for both the GUI
 * (GET /api/system/config) and the bot (merged .bot-config.yaml); an explicit user value still wins via fillMissingDefaults.
 * - `publishing.local_path_renaming.mode` OFF → TEMPLATE_MATCH: local folder/file IDs follow the Kleinanzeigen ID after a republish.
 * - `deleting.after_delete` NONE → DISABLE: a deleted ad is marked inactive locally (a deleted reserved ad settles to "Inaktiv").
 */
export function applyProductDefaults(defaults: Record<string, unknown>): Record<string, unknown> {
  const publishing = { ...((defaults.publishing as Record<string, unknown>) ?? {}) };
  const localPathRenaming = { ...((publishing.local_path_renaming as Record<string, unknown>) ?? {}) };
  localPathRenaming.mode = 'TEMPLATE_MATCH';
  publishing.local_path_renaming = localPathRenaming;
  const deleting = { ...((defaults.deleting as Record<string, unknown>) ?? {}) };
  deleting.after_delete = 'DISABLE';
  return { ...defaults, publishing, deleting };
}

/**
 * Ask the bot itself for its current defaults by running `create-config` into a temporary directory, so defaults follow the installed bot.
 * Falls back to the hardcoded CONFIG_DEFAULTS when the bot binary is not available (local dev without the bot, CI).
 */
export function loadBotDefaults(): Record<string, unknown> {
  if (botDefaultsCache) return botDefaultsCache;
  // The hardcoded fallback is reused for a while, so a missing bot does not stall every request.
  if (botDefaultsFallback && Date.now() < botDefaultsFallback.retryAt) return botDefaultsFallback.value;

  let tmpDir: string | null = null;
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-defaults-'));
    const tmpConfig = path.join(tmpDir, 'config.yaml');
    const botCmd = process.env.BOT_CMD ?? 'kleinanzeigen-bot';

    // Use execFileSync (not execSync) to avoid shell injection
    execFileSync(botCmd, [`--config=${tmpConfig}`, 'create-config'], {
      timeout: 15_000,
      stdio: 'ignore',
    });

    const content = fs.readFileSync(tmpConfig, 'utf-8');
    const parsed = (yaml.load(content) as Record<string, unknown>) ?? {};
    botDefaultsCache = applyProductDefaults(parsed);
    botDefaultsFallback = null;
    return botDefaultsCache;
  } catch (err) {
    // Bot not installed or create-config failed — use the hardcoded fallback, ask the bot again later.
    // Logged once per retry window, so a wrong BOT_CMD or a missing binary shows up in the container log.
    const reason = err instanceof Error ? err.message.split('\n')[0] : String(err);
    console.warn(`[config] bot defaults unavailable (${process.env.BOT_CMD ?? 'kleinanzeigen-bot'}): ${reason} — using built-in defaults`);
    botDefaultsFallback = { value: applyProductDefaults(CONFIG_DEFAULTS), retryAt: Date.now() + BOT_DEFAULTS_RETRY_MS };
    return botDefaultsFallback.value;
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Deep-merge: fills missing keys in `target` with values from `defaults`.
 * Existing user values are never overwritten — only absent keys get defaults.
 */
function fillMissingDefaults(
  target: Record<string, unknown>,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...target };
  for (const [key, defaultVal] of Object.entries(defaults)) {
    if (!(key in result) || result[key] === null || result[key] === undefined) {
      result[key] = defaultVal;
    } else if (
      defaultVal !== null &&
      typeof defaultVal === 'object' &&
      !Array.isArray(defaultVal) &&
      typeof result[key] === 'object' &&
      !Array.isArray(result[key])
    ) {
      // Recurse into nested objects
      result[key] = fillMissingDefaults(
        result[key] as Record<string, unknown>,
        defaultVal as Record<string, unknown>,
      );
    }
  }
  return result;
}

/**
 * Build a user config.yaml from setup data.
 * Contains only user-specific keys (login, ad_defaults).
 */
export function buildConfig(data: SetupData): Record<string, unknown> {
  const defaults = loadBotDefaults();
  return {
    login: {
      username: data.username,
      password: data.password,
    },
    ad_defaults: {
      ...(defaults.ad_defaults as Record<string, unknown>),
      contact: {
        name: data.contact_name ?? '',
        street: '',
        zipcode: data.contact_zipcode ?? '',
        location: data.contact_location ?? '',
        phone: '',
      },
    },
  };
}

/**
 * Build the server-wide config.yaml (shared settings: ai, browser, download, publishing, …) from setup data, written to BOT_DIR root.
 * Existing root config values (e.g. prompts shipped with the deployment) are preserved; only setup-specific fields are overridden.
 */
export function buildServerConfig(data: SetupData): Record<string, unknown> {
  const botDir = process.env.BOT_DIR || process.cwd();
  const existing = readConfig(botDir);
  const defaults = loadBotDefaults();
  // Existing root config wins over bot defaults
  const config = fillMissingDefaults(existing, defaults);

  // Merge AI config: keep existing prompts if present, fall back to AI_DEFAULTS
  const existingAi = (existing.ai as Record<string, unknown>) ?? {};
  config.ai = {
    ...AI_DEFAULTS,
    ...existingAi,
    api_key: data.openrouter_api_key ?? existingAi.api_key ?? '',
  };

  // Fill missing browser keys but respect existing values
  const existingBrowser = (existing.browser as Record<string, unknown>) ?? {};
  config.browser = { ...BROWSER_DEFAULTS, ...existingBrowser };

  return config;
}
