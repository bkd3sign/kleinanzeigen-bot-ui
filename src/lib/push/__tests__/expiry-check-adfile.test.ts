import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, rec } from './helpers';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }) }));

const NOW = new Date(2026, 10, 28, 9, 0, 0);
// File permissions do not stop root, so the unreadable ad cannot be made in that case.
const canBlockReads = typeof process.getuid === 'function' && process.getuid() !== 0;

let dir: string;
let adFile: string;

beforeEach(() => {
  dir = makeTmpBotDir();
  vi.resetModules();
  vi.doMock('../send', () => ({ notify: vi.fn() }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('../send');
  if (adFile && fs.existsSync(adFile)) fs.chmodSync(adFile, 0o600);
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('log sweep with a real ad file (nothing mocked below the check)', () => {
  it.skipIf(!canBlockReads)('an ad that cannot be read is logged by reason class only, never with its folder name or contact data', async () => {
    // The ad lives in a folder named after the person, and holds name, street and phone: none of it may reach the log.
    const folder = path.join(dir, 'ads', 'Anna Muster Musterstrasse 5');
    fs.mkdirSync(folder, { recursive: true });
    adFile = path.join(folder, 'ad_sofa.yaml');
    fs.writeFileSync(adFile, 'title: Sofa\ncontact:\n  name: Anna Muster\n  street: Musterstrasse 5\n  phone: "+49 170 1234567"\n');
    fs.chmodSync(adFile, 0o000);

    await (await import('../store')).upsertSubscription(dir, rec('https://fcm.googleapis.com/a'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      await expect((await import('../expiry-check')).checkExpiringAds(NOW)).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }

    const logged = warn.mock.calls.flat().join(' ');
    expect(warn).toHaveBeenCalled();
    expect(logged).toContain('EACCES');
    for (const secret of ['Anna', 'Muster', 'Musterstrasse', '1234567', 'ad_sofa']) expect(logged).not.toContain(secret);
  });
});
