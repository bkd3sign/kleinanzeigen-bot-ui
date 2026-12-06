import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  jobs: [] as unknown[],
  msgStatus: undefined as undefined | { status: string },
  mode: 'off',
  wake: vi.fn(),
}));

vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({ data: { jobs: mocks.jobs } }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useMessages', () => ({
  useMessagingStatus: () => ({ data: mocks.msgStatus }),
  useSubmitMessagingMfa: () => ({ mutateAsync: vi.fn() }),
  usePrepareMessagingMfa: () => ({ mutateAsync: vi.fn() }),
  useResponderStatus: () => ({ data: { mode: mocks.mode } }),
}));
vi.mock('@/hooks/useWakeLock', () => ({ useWakeLock: (active: boolean) => mocks.wake(active) }));
vi.mock('@/components/ui', async () => {
  const { UiIcon } = await import('@/components/ui/UiIcon/UiIcon');
  return { Modal: () => null, UiIcon };
});
vi.mock('../MfaBanner', () => ({ MfaBanner: () => null }));
vi.mock('../MfaCodeInput', () => ({ MfaCodeInput: () => null }));

import { MfaOverlay } from '../MfaOverlay';
import { jobModalState } from '@/lib/bot/job-modal-state';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const mfaJob = { job_id: 'j1', user_id: 'u1', mfa_required: true, status: 'running', started_at: new Date().toISOString() };
const lastActive = () => mocks.wake.mock.calls.at(-1)?.[0];
const mount = () => act(async () => { root.render(<MfaOverlay />); });

beforeEach(() => {
  mocks.jobs = [];
  mocks.msgStatus = undefined;
  mocks.mode = 'off';
  mocks.wake.mockReset();
  jobModalState.setOpen(false);
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
});

describe('MfaOverlay wake lock', () => {
  it('off while nothing asks for a code', async () => {
    await mount();
    expect(lastActive()).toBe(false);
  });

  it('on while a job needs MFA', async () => {
    mocks.jobs = [mfaJob];
    await mount();
    expect(lastActive()).toBe(true);
  });

  it('stays on when the code is entered in the job log (this modal is suppressed)', async () => {
    mocks.jobs = [mfaJob];
    jobModalState.setOpen(true);
    await mount();
    expect(lastActive()).toBe(true);
  });

  it('on for the messaging MFA only while the responder is active', async () => {
    mocks.msgStatus = { status: 'awaiting_mfa' };
    await mount();
    expect(lastActive()).toBe(false);
    mocks.mode = 'auto';
    await mount();
    expect(lastActive()).toBe(true);
  });
});
