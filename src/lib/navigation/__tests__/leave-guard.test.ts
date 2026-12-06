import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ showConfirm: vi.fn() }));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));

import {
  registerLeaveGuard,
  confirmLeave,
  releaseLeaveGuard,
  isLeaveGuardDirty,
  takeLeaveSentinel,
  setLeaveSentinel,
} from '../leave-guard';

beforeEach(() => {
  mocks.showConfirm.mockReset();
  takeLeaveSentinel();
});

describe('confirmLeave', () => {
  it('is true without a prompt when nothing is registered or the page is clean', async () => {
    expect(await confirmLeave()).toBe(true);
    const off = registerLeaveGuard(() => false);
    expect(await confirmLeave()).toBe(true);
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    off();
  });

  it('asks with the agreed copy while a page is dirty', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    const off = registerLeaveGuard(() => true);
    await confirmLeave();
    expect(mocks.showConfirm).toHaveBeenCalledWith('Änderungen verwerfen?', 'Deine Eingaben auf dieser Seite gehen verloren.', 'Verwerfen', 'Weiterbearbeiten');
    off();
  });

  it('„Weiterbearbeiten“ keeps the guard, „Verwerfen“ releases it', async () => {
    const off = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValueOnce(false);
    expect(await confirmLeave()).toBe(false);
    expect(isLeaveGuardDirty()).toBe(true);
    mocks.showConfirm.mockResolvedValueOnce(true);
    expect(await confirmLeave()).toBe(true);
    expect(isLeaveGuardDirty()).toBe(false);
    expect(await confirmLeave()).toBe(true);
    expect(mocks.showConfirm).toHaveBeenCalledTimes(2);
    off();
  });

  it('shares one dialog between concurrent callers', async () => {
    const answer = Promise.withResolvers<boolean>();
    mocks.showConfirm.mockReturnValue(answer.promise);
    const off = registerLeaveGuard(() => true);
    const a = confirmLeave();
    const b = confirmLeave();
    answer.resolve(false);
    expect(await Promise.all([a, b])).toEqual([false, false]);
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    off();
  });

  it('uses the copy a dirty page supplies', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    const off = registerLeaveGuard(() => true, () => ({ title: 'T', message: 'M' }));
    await confirmLeave();
    expect(mocks.showConfirm).toHaveBeenCalledWith('T', 'M', 'Verwerfen', 'Weiterbearbeiten');
    off();
  });
});

describe('registry lifecycle', () => {
  it('stops asking after the page unregisters (unmount)', async () => {
    const off = registerLeaveGuard(() => true);
    off();
    expect(await confirmLeave()).toBe(true);
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('releaseLeaveGuard lets the next navigation pass, a new page asks again', async () => {
    const off = registerLeaveGuard(() => true);
    releaseLeaveGuard();
    expect(await confirmLeave()).toBe(true);
    off();
    mocks.showConfirm.mockResolvedValue(false);
    const off2 = registerLeaveGuard(() => true);
    expect(await confirmLeave()).toBe(false);
    off2();
  });
});

describe('history sentinel flag', () => {
  it('is taken exactly once', () => {
    expect(takeLeaveSentinel()).toBe(false);
    setLeaveSentinel(true);
    expect(takeLeaveSentinel()).toBe(true);
    expect(takeLeaveSentinel()).toBe(false);
  });
});
