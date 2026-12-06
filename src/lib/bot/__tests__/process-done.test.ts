import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { describeExecFailure, normalizeExitCode, onProcessDone } from '../process-done';

afterEach(() => {
  vi.useRealTimers();
});

describe('onProcessDone', () => {
  it('finishes on close with its exit code', () => {
    const proc = new EventEmitter();
    const done = vi.fn();
    onProcessDone(proc, done, 3000);
    proc.emit('close', 0);
    expect(done).toHaveBeenCalledWith(0, null);
  });

  // A Chromium the bot spawned inherits stdout/stderr and can outlive the bot: 'close' never fires.
  it('finishes after the grace period when the process exits but its pipes stay open', () => {
    vi.useFakeTimers();
    const proc = new EventEmitter();
    const done = vi.fn();
    onProcessDone(proc, done, 3000);
    proc.emit('exit', 1);
    vi.advanceTimersByTime(2999);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledWith(1, null);
  });

  it('finishes exactly once when close follows exit', () => {
    vi.useFakeTimers();
    const proc = new EventEmitter();
    const done = vi.fn();
    onProcessDone(proc, done, 3000);
    proc.emit('exit', 0);
    proc.emit('close', 0);
    vi.advanceTimersByTime(5000);
    expect(done).toHaveBeenCalledTimes(1);
  });

  // A bot killed by a signal (e.g. SIGILL on a CPU without AVX) has no exit code, only the signal.
  it('passes the signal on when the process was killed', () => {
    const proc = new EventEmitter();
    const done = vi.fn();
    onProcessDone(proc, done, 3000);
    proc.emit('close', null, 'SIGILL');
    expect(done).toHaveBeenCalledWith(null, 'SIGILL');
  });
});

describe('normalizeExitCode', () => {
  it('keeps a real exit code', () => {
    expect(normalizeExitCode(0, null)).toBe(0);
    expect(normalizeExitCode(2, null)).toBe(2);
  });

  // Same convention as a shell, so the job shows 132 for SIGILL instead of a meaningless 1.
  it('maps a signal death to 128 + signal number', () => {
    expect(normalizeExitCode(null, 'SIGILL')).toBe(132);
    expect(normalizeExitCode(null, 'SIGKILL')).toBe(137);
  });

  it('falls back to 1 when neither is known', () => {
    expect(normalizeExitCode(null, null)).toBe(1);
  });
});

// Shape of the error execFile rejects with (Node sets code/signal/killed/stderr on it).
function execError(fields: Record<string, unknown>): Error {
  return Object.assign(new Error('Command failed: /bot version'), fields);
}

describe('describeExecFailure', () => {
  // A bot build that needs AVX dies with SIGILL on older CPUs and prints nothing.
  it('reports a signal death as 128 + signal with the signal name', () => {
    const r = describeExecFailure(execError({ code: null, signal: 'SIGILL', stderr: '' }));
    expect(r.exitCode).toBe(132);
    expect(r.detail).toContain('SIGILL');
  });

  it('keeps a normal exit code and the last stderr lines', () => {
    const r = describeExecFailure(execError({ code: 3, signal: null, stderr: 'a\nb\nlibz.so: not found\n' }));
    expect(r.exitCode).toBe(3);
    expect(r.detail).toContain('Exit-Code 3');
    expect(r.detail).toContain('libz.so: not found');
  });

  it('names a timeout instead of a meaningless SIGTERM', () => {
    const r = describeExecFailure(execError({ code: null, signal: 'SIGTERM', killed: true, stderr: '' }));
    expect(r.detail).toContain('Zeitüberschreitung');
  });

  it('names a missing execute permission (noexec mount)', () => {
    const r = describeExecFailure(execError({ code: 'EACCES', signal: null }));
    expect(r.exitCode).toBe(126);
    expect(r.detail).toContain('EACCES');
  });
});
