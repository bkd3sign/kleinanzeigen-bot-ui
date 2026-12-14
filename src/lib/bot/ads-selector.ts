/**
 * The `--ads` selector a stored `publish` command acts on: `--force` is the bot's alias for `--ads=all` (and wins
 * over `--ads`, see `buildFlags`), no flag at all means `due`. Pure: used by the server (quota, scheduler, repeat) and the browser.
 */
export function adsSelectorOfCommand(command: string): string {
  const tokens = command.split(/\s+/);
  if (tokens.includes('--force')) return 'all';
  return tokens.find((t) => t.startsWith('--ads='))?.slice('--ads='.length) ?? 'due';
}

/** `scheduled_by` of the skipped records the publish queue writes about ads it left out; they are notes, not runs. */
export const QUEUE_NOTE_SOURCE = 'publish-queue';

/**
 * Whether „Wiederholen“ may run a stored job again. Deleting every online ad needs the typed phrase again; only a run stopped at the
 * login wall repeats, because the bot logs in before it lists or deletes anything. A queue note names no run of the user's: repeating it
 * would publish every ad.
 */
export function isRepeatable(job: { command: string; status: string; scheduled_by?: string }): boolean {
  if (job.scheduled_by === QUEUE_NOTE_SOURCE) return false;
  return adsSelectorOfCommand(job.command) !== 'online-all' || job.status === 'login_required';
}
