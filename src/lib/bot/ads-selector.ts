/**
 * The `--ads` selector a stored `publish` command acts on: `--force` is the bot's alias for `--ads=all` (and wins
 * over `--ads`, see `buildFlags`), no flag at all means `due`. Pure: used by the server (quota, scheduler, repeat) and the browser.
 */
export function adsSelectorOfCommand(command: string): string {
  const tokens = command.split(/\s+/);
  if (tokens.includes('--force')) return 'all';
  return tokens.find((t) => t.startsWith('--ads='))?.slice('--ads='.length) ?? 'due';
}

/**
 * Whether „Wiederholen“ may run a stored job again. Deleting every online ad needs the typed phrase again; only a run stopped at the
 * login wall repeats, because the bot logs in before it lists or deletes anything.
 */
export function isRepeatable(job: { command: string; status: string }): boolean {
  return adsSelectorOfCommand(job.command) !== 'online-all' || job.status === 'login_required';
}
