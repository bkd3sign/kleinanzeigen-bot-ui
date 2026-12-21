// Sample bot runs for cards that summarise finished jobs before the first one ran. Deterministic and relative to the
// moment of the call.
import { addDays, dayKey, type JobsView } from '../sdk';

const DAYS = 30;
const MINUTE = 60_000;
const HOUR = 3_600_000;

/** [command, average ms, longest ms, runs, errors, hours since the last run], slowest average first. */
const COMMANDS = [
  ['publish', 312_000, 540_000, 14, 1, 3],
  ['update', 148_000, 260_000, 9, 0, 27],
  ['download', 96_000, 151_000, 12, 0, 8],
  ['extend', 71_000, 118_000, 6, 0, 52],
  ['sync-status', 38_000, 64_000, 22, 0, 2],
  ['verify', 21_000, 33_000, 8, 0, 76],
  ['delete', 17_000, 29_000, 3, 0, 120],
] as const;

/** The jobs summary of the last 30 days as the `jobs/summary` view answers it. */
export function sampleJobs(now: number): JobsView {
  return {
    durations: COMMANDS.map(([command, averageMs, longestMs, runs, errors, ago]) => ({
      command,
      averageMs,
      longestMs,
      runs,
      errors,
      lastAt: new Date(now - ago * HOUR - 7 * MINUTE).toISOString(),
    })),
    perDay: Array.from({ length: DAYS }, (_, i) => (i * 5) % 4 + (i % 7 === 0 ? 2 : 0)),
    start: addDays(dayKey(new Date(now)), -(DAYS - 1)),
  };
}
