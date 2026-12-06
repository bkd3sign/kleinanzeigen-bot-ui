// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import type { ChildProcess } from 'child_process';
import { stopBrowserProcess } from '../stop-browser';

let killSpy: ReturnType<typeof vi.spyOn>;
const fakeProc = (pid: number | undefined) => Object.assign(new EventEmitter(), { pid }) as unknown as ChildProcess;
const calls = (sig: string, pid: number) => killSpy.mock.calls.filter((c: unknown[]) => c[0] === pid && c[1] === sig).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
});
afterEach(() => {
  killSpy.mockRestore();
  vi.useRealTimers();
});

describe('stopBrowserProcess', () => {
  // Only the main process flushes the cookie database on SIGTERM; its helpers would exit at once.
  it('asks the main process to exit, not the process group', () => {
    stopBrowserProcess(fakeProc(4242));
    expect(calls('SIGTERM', 4242)).toBe(1);
    expect(calls('SIGTERM', -4242)).toBe(0);
    expect(calls('SIGKILL', -4242)).toBe(0);
  });

  it('kills the group after 3 s when the process ignores SIGTERM', async () => {
    stopBrowserProcess(fakeProc(4242));
    await vi.advanceTimersByTimeAsync(2900);
    expect(calls('SIGKILL', -4242)).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls('SIGKILL', -4242)).toBe(1);
  });

  it('sweeps leftover helpers once when the main process has exited and never fires again', async () => {
    const proc = fakeProc(4242);
    stopBrowserProcess(proc);
    proc.emit('exit', 0, null);
    expect(calls('SIGKILL', -4242)).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls('SIGKILL', -4242)).toBe(1);
  });

  // The caller stops the browser's display afterwards: it must not do so while the browser still writes.
  it('resolves when the main process has exited', async () => {
    const proc = fakeProc(4242);
    let done = false;
    void stopBrowserProcess(proc).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    proc.emit('exit', 0, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it('resolves after the grace period when the process ignores SIGTERM', async () => {
    let done = false;
    void stopBrowserProcess(fakeProc(4242)).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(2900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
  });

  it('does nothing for a process without pid (spawn failed)', () => {
    stopBrowserProcess(fakeProc(undefined));
    expect(killSpy).not.toHaveBeenCalled();
  });
});
