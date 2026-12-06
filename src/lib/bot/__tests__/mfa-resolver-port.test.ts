import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';

const { fakeBrowser, argsFile, cdpPorts } = await vi.hoisted(async () => {
  const fs = await import('fs');
  const os = await import('os');
  const path = await import('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfa-port-'));
  const argsFile = path.join(dir, 'args.txt');
  // Stand-in for Chromium: records its arguments and exits shortly after.
  const fakeBrowser = path.join(dir, 'browser.sh');
  fs.writeFileSync(fakeBrowser, `#!/bin/sh\necho "$@" >> '${argsFile}'\nsleep 5\n`, { mode: 0o755 });
  return { fakeBrowser, argsFile, cdpPorts: [] as number[] };
});
vi.mock('ws', async () => {
  const { EventEmitter } = await import('events');
  class FakeWs extends EventEmitter {
    constructor() {
      super();
      setImmediate(() => this.emit('open'));
    }
    close() {}
  }
  return { default: FakeWs };
});
vi.mock('@/lib/yaml/config', () => ({
  readMergedConfig: () => ({ login: { username: 'u@example.test', password: 'pw' } }),
}));
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch: vi.fn(async () => {}),
  detectBrowserBin: () => fakeBrowser,
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => false }));
vi.mock('@/lib/bot/jobs', () => ({ jobs: new Map() }));
vi.mock('@/lib/bot/runner', () => ({ jobStdins: new Map() }));
vi.mock('@/lib/browser/stealth', () => ({ STEALTH_ARGS: [], injectStealthScript: vi.fn(async () => {}) }));
vi.mock('@/lib/browser/cdp', async (orig) => ({
  ...(await orig<typeof import('@/lib/browser/cdp')>()),
  createCdpClient: () => ({ send: async () => ({}), evaluate: async () => 'https://www.kleinanzeigen.de/' }),
  waitForCdp: async (port: number) => { cdpPorts.push(port); },
  cdpHttpGet: async () => [{ id: 't1', type: 'page', url: 'about:blank' }],
  waitForCondition: async () => true,
  sleep: async () => {},
}));
vi.mock('@/lib/browser/login', () => ({
  LOGIN_URL: 'https://login.example.test',
  MFA_CODE_INPUT_SELECTOR: 'input',
  requestSmsCodeIfNeeded: vi.fn(async () => false),
  dismissConsentBanner: vi.fn(async () => {}),
  fillLoginForm: vi.fn(async () => ({ success: true })),
  fillInput: vi.fn(async () => true),
  detectLoginState: vi.fn(async () => 'mfa'),
}));

import { prepareMfaSession, submitMfaCode } from '../mfa-resolver';

function portOf(line: string): number {
  return Number(/--remote-debugging-port=(\d+)/.exec(line)![1]);
}

beforeEach(() => {
  fs.writeFileSync(argsFile, '');
  cdpPorts.length = 0;
});

describe('prepareMfaSession debugging port', () => {
  it('gives every session its own port, never the fixed 9222 that another user could be holding', async () => {
    expect(await prepareMfaSession('/ws/a', 'job-a')).toEqual({ success: true });
    expect(await prepareMfaSession('/ws/b', 'job-b')).toEqual({ success: true });

    await vi.waitFor(() => expect(fs.readFileSync(argsFile, 'utf8').trim().split('\n')).toHaveLength(2), { timeout: 8000 });
    const [a, b] = fs.readFileSync(argsFile, 'utf8').trim().split('\n').map(portOf);
    expect(a).not.toBe(9222);
    expect(b).not.toBe(9222);
    expect(a).not.toBe(b);
    // Each browser is only ever contacted on the port it was started with
    expect([...cdpPorts].sort()).toEqual([a, b].sort());

    await submitMfaCode('job-a', '123456');
    await submitMfaCode('job-b', '123456');
  });
});
