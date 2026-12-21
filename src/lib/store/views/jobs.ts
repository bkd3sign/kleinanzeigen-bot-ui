import { addDays, dayKey } from '@/lib/format-date';
import { dataset } from '../dataset';
import type { JobRun } from '../history-datasets';
import type { Entry } from '../types';

// Read side of the `jobs` dataset: finished bot runs. `at` of an entry is the moment the run ended.

export interface CommandDuration {
  command: string;
  /** Average run time of the finished runs, in ms. */
  averageMs: number;
  /** Run time of the longest finished run, in ms. */
  longestMs: number;
  runs: number;
  errors: number;
  /** End of the most recent run (ISO). */
  lastAt: string;
}

export interface JobsView {
  /** Per command, the slowest average first. */
  durations: CommandDuration[];
  /** Runs per day over the window, oldest first, ending today. */
  perDay: number[];
  /** First day of `perDay`. */
  start: string;
}

const isSuccess = (result: string) => result === 'completed';
const isError = (result: string) => result === 'failed' || result === 'completed_with_errors';

/**
 * Average duration per command over the runs that ended fine or with errors and have a duration, the slowest first
 * (more runs, then the name break a tie).
 */
export function commandDurations(entries: readonly Entry<JobRun>[]): CommandDuration[] {
  const byCommand = new Map<string, { total: number; timed: number; longest: number; runs: number; errors: number; last: string }>();
  for (const { at, value: run } of entries) {
    if (!isSuccess(run.result) && !isError(run.result)) continue;
    const entry = byCommand.get(run.command) ?? { total: 0, timed: 0, longest: 0, runs: 0, errors: 0, last: at };
    entry.runs += 1;
    if (isError(run.result)) entry.errors += 1;
    if (at > entry.last) entry.last = at;
    if (run.durationMs > 0) {
      entry.total += run.durationMs;
      entry.timed += 1;
      entry.longest = Math.max(entry.longest, run.durationMs);
    }
    byCommand.set(run.command, entry);
  }
  return [...byCommand.entries()]
    .filter(([, e]) => e.timed > 0)
    .map(([command, e]) => ({ command, averageMs: e.total / e.timed, longestMs: e.longest, runs: e.runs, errors: e.errors, lastAt: e.last }))
    .sort((a, b) => b.averageMs - a.averageMs || b.runs - a.runs || a.command.localeCompare(b.command));
}

/** Day (app time zone) a run ended on; null for an unparsable timestamp. */
function endedDay(at: string): string | null {
  const ended = new Date(at);
  return Number.isNaN(ended.getTime()) ? null : dayKey(ended);
}

/** Runs ended per app-time-zone day over the last `days` days, oldest first, ending with the day of `now`. */
export function runsPerDay(entries: readonly Entry<JobRun>[], days: number, now: Date): { start: string; counts: number[] } {
  const counts = new Map<string, number>();
  for (const { at } of entries) {
    const key = endedDay(at);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const start = addDays(dayKey(now), -(days - 1));
  return { start, counts: Array.from({ length: days }, (_, i) => counts.get(addDays(start, i)) ?? 0) };
}

/** Durations per command and the daily run count over the last `days` days. */
export function jobsView(entries: readonly Entry<JobRun>[], days: number, now: Date): JobsView {
  const start = addDays(dayKey(now), -(days - 1));
  const inWindow = entries.filter(e => (endedDay(e.at) ?? '') >= start);
  const per = runsPerDay(inWindow, days, now);
  return { durations: commandDurations(inWindow), perDay: per.counts, start: per.start };
}

export function readJobs(ws: string, days: number, now: Date = new Date()): JobsView {
  // One day of slack: the dataset filters on the UTC date of `at`, the window on the app-time-zone day.
  const from = addDays(dayKey(now), -days);
  return jobsView(dataset<JobRun, JobRun>('jobs', ws).range(from, '9999-12-31'), days, now);
}
