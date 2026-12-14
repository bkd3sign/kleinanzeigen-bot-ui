import { describe, it, expect } from 'vitest';
import { commandDurations, dayKey, formatDurationShort, jobsPerDay } from '../job-stats';
import { job } from './fixtures';

const at = (finishedAfterMs: number, extra: Parameters<typeof job>[0] = {}) =>
  job({ started_at: '2026-12-02T10:00:00.000Z', finished_at: new Date(Date.parse('2026-12-02T10:00:00.000Z') + finishedAfterMs).toISOString(), ...extra });

describe('commandDurations', () => {
  it('averages finished runs per command with the longest run and the latest start', () => {
    const out = commandDurations([
      at(1000, { command: 'publish', started_at: '2026-12-01T10:00:00.000Z', finished_at: '2026-12-01T10:00:01.000Z' }),
      at(3000, { command: 'publish' }),
      at(500, { command: 'download' }),
    ]);
    expect(out).toEqual([
      { command: 'publish', averageMs: 2000, longestMs: 3000, runs: 2, errors: 0, lastStartedAt: '2026-12-02T10:00:00.000Z' },
      { command: 'download', averageMs: 500, longestMs: 500, runs: 1, errors: 0, lastStartedAt: '2026-12-02T10:00:00.000Z' },
    ]);
  });

  it('puts the slowest command first, more runs and then the name breaking a tie', () => {
    const out = commandDurations([
      at(500, { command: 'download' }),
      at(500, { command: 'download' }),
      at(9000, { command: 'verify' }),
      at(500, { command: 'extend' }),
      at(2000, { command: 'publish' }),
    ]);
    expect(out.map((d) => d.command)).toEqual(['verify', 'publish', 'download', 'extend']);
  });

  it('counts failed runs as errors and keeps them in the average', () => {
    const out = commandDurations([at(2000, { status: 'failed' }), at(4000, { status: 'completed_with_errors' }), at(6000)]);
    expect(out[0]).toMatchObject({ runs: 3, errors: 2, averageMs: 4000 });
  });

  it('ignores running, queued and waiting jobs and runs without an end', () => {
    const out = commandDurations([
      job({ status: 'running', finished_at: undefined }),
      job({ status: 'queued', finished_at: undefined }),
      job({ status: 'waiting_for_user' }),
      job({ status: 'completed', finished_at: undefined }),
    ]);
    expect(out).toEqual([]);
  });
});

describe('jobsPerDay', () => {
  const today = new Date(2026, 11, 2, 15);

  it('counts the jobs of the last 7 local days, oldest first, ending today', () => {
    const jobs = [
      job({ started_at: new Date(2026, 11, 2, 9).toISOString() }),
      job({ started_at: new Date(2026, 11, 2, 11).toISOString() }),
      job({ started_at: new Date(2026, 11, 1, 23).toISOString() }),
      job({ started_at: new Date(2026, 10, 26, 8).toISOString() }),
      job({ started_at: new Date(2026, 10, 25, 8).toISOString() }), // before the window
    ];
    expect(jobsPerDay(jobs, 7, today)).toEqual([1, 0, 0, 0, 0, 1, 2]);
  });

  it('is all zeros without jobs and skips an unparsable start', () => {
    expect(jobsPerDay([job({ started_at: 'nope' })], 3, today)).toEqual([0, 0, 0]);
  });
});

describe('dayKey', () => {
  it('formats the local day with zero padding', () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('formatDurationShort', () => {
  it('uses one decimal under 10 s, whole seconds under 90 s, then minutes', () => {
    expect(formatDurationShort(1234)).toBe('1,2 s');
    expect(formatDurationShort(45_000)).toBe('45 s');
    expect(formatDurationShort(180_000)).toBe('3 Min');
  });
});
