export type LogLevel = 'info' | 'warn' | 'error';

export interface ParsedLogLine {
  /** Source the API puts in front („[owner@example.de]“ or „[job:owner@example.de:publish --ads=due]“), null when none. */
  source: string | null;
  /** HH:MM:SS of the bot's timestamp, null when the line has none. */
  time: string | null;
  level: LogLevel | null;
  message: string;
}

// A job line can carry two timestamps: the app's (when the line arrived) and the bot's own; the second one is dropped.
const LINE_RE = /^(?:\[(?!(?:INFO|WARN|WARNING|WARNUNG|ERROR|CRITICAL|FEHLER)\])([^\]\n]+)\]\s)?(?:\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?\s+(?:\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\s+)?)?(?:\[(INFO|WARN|WARNING|WARNUNG|ERROR|CRITICAL|FEHLER)\]\s?)?([\s\S]*)$/;

const LEVELS: Record<string, LogLevel> = {
  INFO: 'info',
  WARN: 'warn',
  WARNING: 'warn',
  WARNUNG: 'warn',
  ERROR: 'error',
  CRITICAL: 'error',
  FEHLER: 'error',
};

/** Splits a log line („[source] 2026-11-23 08:51:00,000 [INFO] text“) into source, time, level and message;
 *  unknown shapes stay whole. A bracketed start without a following timestamp/level stays in the message. */
export function parseLogLine(line: string): ParsedLogLine {
  const m = LINE_RE.exec(line);
  if (!m) return { source: null, time: null, level: null, message: line };
  const [, source, time, level, message] = m;
  if (source && !time && !level) return { source: null, time: null, level: null, message: line };
  return { source: source ?? null, time: time ?? null, level: level ? LEVELS[level] : null, message };
}

/**
 * Readable source: the workspace e-mail becomes the user's display name („owner@example.de“ → „Olga Owner“,
 * „job:owner@example.de:publish --ads=due“ → „Olga Owner · publish --ads=due“). Unknown e-mails stay as they are.
 */
export function sourceLabel(source: string, names: Readonly<Record<string, string>>): string {
  const job = /^job:([^:]+):(.+)$/.exec(source);
  if (job) return `${names[job[1]] || job[1]} · ${job[2]}`;
  return names[source] || source;
}

export const LOG_LEVEL_LABEL: Record<LogLevel, string> = { info: 'INFO', warn: 'WARN', error: 'ERROR' };

export type LogTokenKind = 'text' | 'url' | 'path' | 'quote' | 'number' | 'tag';
export interface LogToken { kind: LogTokenKind; text: string }

// Order matters: URLs before paths before numbers; tags like [job:…] or [Kompatibilität] stay one token
const TOKEN_RE = /(https?:\/\/[^\s"'<>]+)|((?:\.{0,2}\/)?(?:[\w.-]+\/)+[\w.-]+\.\w{2,5})|("[^"\n]*"|„[^“\n]*“|'[^'\n]*')|(\[[^\]\n]{1,40}\])|(\b\d+(?:[.,]\d+)?(?:\s?(?:ms|s|%|€|MB|KB|GB))?\b)/g;
const KINDS: LogTokenKind[] = ['url', 'path', 'quote', 'tag', 'number'];

/** Splits a log message into coloured parts for the terminal (URLs, file paths, quoted text, [tags], numbers). */
export function tokenizeLogMessage(message: string): LogToken[] {
  const out: LogToken[] = [];
  let last = 0;
  for (const m of message.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: 'text', text: message.slice(last, at) });
    const group = m.slice(1).findIndex((g) => g !== undefined);
    out.push({ kind: KINDS[group], text: m[0] });
    last = at + m[0].length;
  }
  if (last < message.length) out.push({ kind: 'text', text: message.slice(last) });
  return out;
}
