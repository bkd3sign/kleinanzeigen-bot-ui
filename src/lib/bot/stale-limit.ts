import { AD_PUBLISHED } from '@/lib/publish-throttle/published';
import { BOT_LINE_START } from '@/lib/bot/batch-result';

/** Silence after which a running job is cancelled at time factor 1×. */
export const BASE_STALE_LIMIT_MS = 10 * 60 * 1000;
// Extra silence allowed per time-factor step above 1× (2× → 15 min, 5× → 30 min).
const PER_FACTOR_STEP_MS = 5 * 60 * 1000;
// Margin on top of the bot's own result wait so the bot can log its timeout warning and finish (e.g. delete the old ad) first.
const BOT_WAIT_MARGIN_MS = 2 * 60 * 1000;
const DEFAULT_PUBLISHING_RESULT_S = 300;
const DEFAULT_MULTIPLIER = 1;
// Only the tail of the log is needed to find the last line.
const TAIL_CHARS = 4096;
const MAX_LINE_CHARS = 120;

const positive = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;

/** The last non-empty line of the job log, or '' when there is none. */
function lastLine(output: string): string {
  const lines = output.slice(-TAIL_CHARS).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trimEnd();
    if (line.trim()) return line;
  }
  return '';
}

/**
 * Silence limit of a running job: `10 min + 5 min × (multiplier − 1)`, never below 10 min. The bot waits up to
 * `timeouts.publishing_result × timeouts.multiplier` without logging after a publish/update, so those commands (and any job whose log
 * ends on a publish confirmation) get at least that wait plus 2 min. Missing or invalid config values use the bot defaults.
 */
export function staleLimitMs(args: { command: string; output: string; config: Record<string, unknown> | null | undefined }): number {
  const verb = args.command.trim().split(/\s+/)[0];
  const timeouts = args.config?.timeouts;
  const t = timeouts && typeof timeouts === 'object' ? (timeouts as Record<string, unknown>) : {};
  const multiplier = positive(t.multiplier, DEFAULT_MULTIPLIER);
  const base = Math.max(BASE_STALE_LIMIT_MS, Math.round(BASE_STALE_LIMIT_MS + PER_FACTOR_STEP_MS * (multiplier - 1)));
  // Latest log line = the bot's publish confirmation: it is now in its silent result wait.
  const inResultWait = AD_PUBLISHED.test(lastLine(args.output));
  if (verb !== 'publish' && verb !== 'update' && !inResultWait) return base;
  const waitMs = positive(t.publishing_result, DEFAULT_PUBLISHING_RESULT_S) * multiplier * 1000;
  return Math.max(base, Math.round(waitMs + BOT_WAIT_MARGIN_MS));
}

const LINE_START = new RegExp(BOT_LINE_START);

/** The last bot line of the log without runner timestamp, level and `-> ` marker, shortened for the abort notice; '' when there is none. */
export function lastBotLineForNotice(output: string): string {
  const text = lastLine(output).replace(LINE_START, '').replace(/^-> /, '').trim();
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS - 1)}…` : text;
}
