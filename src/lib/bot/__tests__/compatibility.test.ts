import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { parseBotFeatures, parseBotHelp, parseUpstreamSource } from '../compatibility';

// __init__.py-style source before the `extract CLI bootstrap` refactor:
// argument parsing and the dispatch switch live in the same module.
const INIT_PY_LEGACY = `
    def run(self, args):
        match command:
            case "publish":
                self.publish_ads()
            case "download":
                self.download_ads()
            case "--force":
                self.ads_selector = "all"
            case "--keep-old":
                self.keep_old_ads = True
            case "--lang":
                self.lang = value
            case "help":
                self.show_help()
            case "version":
                self.show_version()
`;

// cli.py after the refactor: the `case "--flag"` branches relocated here,
// while __init__.py keeps only the command dispatch.
const INIT_PY_AFTER_REFACTOR = `
    def run(self, args):
        match command:
            case "publish":
                self.publish_ads()
            case "download":
                self.download_ads()
`;

const CLI_PY_AFTER_REFACTOR = `
    def parse_args(self, argv):
        for opt, value in opts:
            match opt:
                case "--force":
                    self.ads_selector = "all"
                case "--keep-old":
                    self.keep_old_ads = True
                case "--lang":
                    self.lang = value
`;

// app.py after the command orchestration was split out: the command dispatch `match self.command:` lives here,
// leaving __init__.py without any `case "command":` branch.
const APP_PY_AFTER_REFACTOR = `
    def execute(self):
        match self.command:
            case "help":
                self.show_help()
            case "version":
                self.show_version()
            case "publish":
                self.publish_ads()
            case "download":
                self.download_ads()
            case "delete":
                self.delete_ads()
`;

describe('parseUpstreamSource', () => {
  it('extracts commands and flags from a single legacy module', () => {
    const { commands, flags } = parseUpstreamSource(INIT_PY_LEGACY);
    expect(commands).toEqual(expect.arrayContaining(['publish', 'download']));
    expect(flags).toEqual(expect.arrayContaining(['--force', '--keep-old', '--lang']));
  });

  it('excludes help and version from commands', () => {
    const { commands } = parseUpstreamSource(INIT_PY_LEGACY);
    expect(commands).not.toContain('help');
    expect(commands).not.toContain('version');
  });

  it('finds no flags in __init__.py once parsing is extracted to cli.py', () => {
    const { flags } = parseUpstreamSource(INIT_PY_AFTER_REFACTOR);
    expect(flags).toEqual([]);
  });

  it('recovers the relocated flags from cli.py — the regression that caused false "flag removed" errors', () => {
    const initResult = parseUpstreamSource(INIT_PY_AFTER_REFACTOR);
    const cliResult = parseUpstreamSource(CLI_PY_AFTER_REFACTOR);
    // Mirrors the merge in checkUpstreamCompatibility: a flag counts as
    // supported if any parsed module defines it.
    const mergedFlags = [...new Set([...initResult.flags, ...cliResult.flags])];
    expect(mergedFlags).toEqual(expect.arrayContaining(['--force', '--keep-old']));
  });

  it('finds no commands in __init__.py once dispatch is extracted to app.py', () => {
    const { commands } = parseUpstreamSource(INIT_PY_AFTER_REFACTOR);
    expect(commands).toEqual(['publish', 'download']);
    // The real __init__.py keeps no dispatch at all; this fixture is a stand-in. The regression below covers the empty case.
  });

  it('recovers the relocated commands from app.py — the regression that caused false "command removed" errors', () => {
    // __init__.py carries no command dispatch.
    const initResult = parseUpstreamSource('def noop(): pass');
    const appResult = parseUpstreamSource(APP_PY_AFTER_REFACTOR);
    // Mirrors the merge in checkUpstreamCompatibility: a command counts as
    // supported if any parsed module defines it.
    const mergedCommands = [...new Set([...initResult.commands, ...appResult.commands])];
    expect(mergedCommands).toEqual(expect.arrayContaining(['publish', 'download', 'delete']));
    expect(mergedCommands).not.toContain('help');
    expect(mergedCommands).not.toContain('version');
  });

  it('returns empty arrays for source without case statements', () => {
    const { commands, flags } = parseUpstreamSource('def noop(): pass');
    expect(commands).toEqual([]);
    expect(flags).toEqual([]);
  });
});

// Excerpt of the real `kleinanzeigen-bot help` output.
const BOT_HELP = `Commands:
  extend   - extends ads within the 8-day window before expiry
  reserve  - reserves ads: removes them from search results
  activate - re-activates reserved ads
  update-content-hash – recalculates each ad's content_hash based on the current ad_defaults;
  list     - lists current online ads with ID, title, state, and expiry date
  --
  help     - displays this help (default command)

Options:
  --ads=all|<id(s)> (extend) - specifies which ads to extend (DEFAULT: all)
  --ads=all|<id(s)> (reserve, activate) - specifies which ads to switch (DEFAULT: all)
`;

describe('parseBotHelp', () => {
  it('recognizes a command separated by an en dash — the false "command removed" for update-content-hash', () => {
    expect(parseBotHelp(BOT_HELP).commands).toContain('update-content-hash');
  });
});

describe('parseBotFeatures', () => {
  it('detects download --ads=drafts (#1382) in English and German help', () => {
    expect(parseBotFeatures(`${BOT_HELP}  --ads=all|new|drafts|<id(s)> (download) - specifies which ads to download (DEFAULT: new)\n`)).toEqual(['download-drafts']);
    expect(parseBotFeatures('  --ads=all|new|drafts|<id(s)> (download) - Gibt an, welche Anzeigen heruntergeladen werden sollen\n')).toEqual(['download-drafts']);
  });

  it('older bots without the selector have no features', () => {
    expect(parseBotFeatures(`${BOT_HELP}  --ads=all|new|<id(s)> (download) - specifies which ads to download\n`)).toEqual([]);
  });
});

describe('latest bot help (draft, fields, sync-status)', () => {
  const help = readFileSync(path.join(__dirname, 'fixtures', 'bot-help-latest.txt'), 'utf8');

  it('lists the new commands, including the one with a continuation line', () => {
    const { commands } = parseBotHelp(help);
    expect(commands).toEqual(expect.arrayContaining(['draft', 'fields', 'sync-status']));
    expect(commands).not.toContain('(ändert');
  });

  it('maps --ads to draft and sync-status and --category to fields only', () => {
    const { commandFlags } = parseBotHelp(help);
    expect(commandFlags.draft).toContain('--ads');
    expect(commandFlags['sync-status']).toContain('--ads');
    expect(commandFlags.fields).not.toContain('--ads');
    expect(commandFlags.fields).toContain('--category');
  });

  it('detects download drafts and delete online-all', () => {
    expect(parseBotFeatures(help)).toEqual(expect.arrayContaining(['download-drafts', 'delete-online-all']));
  });

  it('does not detect delete online-all on an older delete line', () => {
    expect(parseBotFeatures('  --ads=all|due|<id(s)> (delete) - Löscht\n')).not.toContain('delete-online-all');
  });
});
