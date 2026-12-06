import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

// BOT_DIR / BOT_CMD are read at module load, so the temp dir must exist before the route import.
const { botDir } = vi.hoisted(() => {
  const nodeFs = require('fs') as typeof import('fs');
  const nodeOs = require('os') as typeof import('os');
  const nodePath = require('path') as typeof import('path');
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'channel-status-'));
  process.env.BOT_DIR = dir;
  process.env.BOT_CMD = nodePath.join(dir, 'kleinanzeigen-bot');
  return { botDir: dir };
});

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: botDir }),
}));

import { GET } from '../route';
import { botAssetName } from '@/lib/bot/release-asset';

const sha = (content: string): string => crypto.createHash('sha256').update(content).digest('hex');

const release = (content: string, commit: string) => ({
  target_commitish: commit.padEnd(40, '0'),
  published_at: '2026-11-20T14:32:37Z',
  assets: [{
    name: botAssetName(),
    url: 'https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/assets/1',
    size: content.length,
    digest: `sha256:${sha(content)}`,
  }],
});

function stubReleases(byTag: Partial<Record<'latest' | 'preview', object>>): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const tag = String(url).split('/').pop() as 'latest' | 'preview';
    const body = byTag[tag];
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response('', { status: 503 });
  }));
}

async function getStatus(): Promise<Response> {
  return GET(new NextRequest('http://localhost/api/bot/channel-status'));
}

beforeEach(() => {
  fs.rmSync(path.join(botDir, '.temp'), { recursive: true, force: true });
});

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/bot/channel-status', () => {
  it('detects the preview channel from the binary digest and preselects nothing new for it', async () => {
    fs.writeFileSync(path.join(botDir, 'kleinanzeigen-bot'), 'preview-build');
    stubReleases({ latest: release('latest-build', 'aaaaaaa'), preview: release('preview-build', 'bbbbbbb') });

    const body = await (await getStatus()).json();
    expect(body.installedChannel).toBe('preview');
    expect(body.channels.preview).toMatchObject({ state: 'current', commit: 'bbbbbbb' });
    expect(body.channels.latest.state).toBe('switch');
    expect(body.defaultChoice).toBe('latest');
  });

  it('hides the choice when both channels ship the installed build', async () => {
    fs.writeFileSync(path.join(botDir, 'kleinanzeigen-bot'), 'same-build');
    stubReleases({ latest: release('same-build', 'ccccccc'), preview: release('same-build', 'ccccccc') });

    const body = await (await getStatus()).json();
    expect(body.channels.latest.state).toBe('current');
    expect(body.channels.preview.state).toBe('current');
    expect(body.defaultChoice).toBeNull();
  });

  // Half a picture could offer a "switch" that is really a downgrade: fail the whole check instead.
  it('reports unreachable when one channel cannot be fetched', async () => {
    fs.writeFileSync(path.join(botDir, 'kleinanzeigen-bot'), 'latest-build');
    stubReleases({ latest: release('latest-build', 'aaaaaaa') });

    const res = await getStatus();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.reason).toBe('unreachable');
    expect(body.detail).toContain('GitHub');
  });

  it('reports no-asset when the release lacks the platform binary', async () => {
    fs.writeFileSync(path.join(botDir, 'kleinanzeigen-bot'), 'latest-build');
    stubReleases({ latest: { ...release('latest-build', 'aaaaaaa'), assets: [] }, preview: release('preview-build', 'bbbbbbb') });

    const res = await getStatus();
    expect(res.status).toBe(502);
    expect((await res.json()).reason).toBe('no-asset');
  });
});
