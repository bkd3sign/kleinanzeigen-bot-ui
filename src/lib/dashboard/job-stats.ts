import { jobGroup } from '@/components/bot/jobSummary';
import type { Job } from '@/types/bot';

export interface CommandDuration {
  command: string;
  /** Average run time of the finished runs, in ms. */
  averageMs: number;
  /** Run time of the longest finished run, in ms. */
  longestMs: number;
  runs: number;
  errors: number;
  /** Start of the most recent finished run (ISO). */
  lastStartedAt: string;
}

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Average duration per command over the jobs that have a start and an end, the slowest first (more runs, then the
 * name break a tie). Errors count the runs that failed or completed with errors (also those without a usable end time).
 */
export function commandDurations(jobs: readonly Job[]): CommandDuration[] {
  const byCommand = new Map<string, { total: number; timed: number; longest: number; runs: number; errors: number; last: string }>();
  for (const job of jobs) {
    const group = jobGroup(job.status);
    if (group !== 'success' && group !== 'error') continue;
    const entry = byCommand.get(job.command) ?? { total: 0, timed: 0, longest: 0, runs: 0, errors: 0, last: job.started_at };
    entry.runs += 1;
    if (group === 'error') entry.errors += 1;
    if (new Date(job.started_at).getTime() > new Date(entry.last).getTime()) entry.last = job.started_at;
    const ms = job.finished_at ? new Date(job.finished_at).getTime() - new Date(job.started_at).getTime() : NaN;
    if (Number.isFinite(ms) && ms >= 0) {
      entry.total += ms;
      entry.timed += 1;
      entry.longest = Math.max(entry.longest, ms);
    }
    byCommand.set(job.command, entry);
  }
  return [...byCommand.entries()]
    .filter(([, e]) => e.timed > 0)
    .map(([command, e]) => ({ command, averageMs: e.total / e.timed, longestMs: e.longest, runs: e.runs, errors: e.errors, lastStartedAt: e.last }))
    .sort((a, b) => b.averageMs - a.averageMs || b.runs - a.runs || a.command.localeCompare(b.command));
}

/** Jobs started per local day over the last `days` days, oldest first, ending with today. */
export function jobsPerDay(jobs: readonly Job[], days = 7, today: Date = new Date()): number[] {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    const started = new Date(job.started_at);
    if (Number.isNaN(started.getTime())) continue;
    const key = dayKey(started);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Array.from({ length: days }, (_, i) => counts.get(dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - (days - 1 - i)))) ?? 0);
}

/** Short duration label for ms: one-decimal seconds below 10 s, whole seconds below 90 s, else minutes. */
export function formatDurationShort(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1).replace('.', ',')} s`;
  if (seconds < 90) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} Min`;
}
