import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';

const { ws } = vi.hoisted(() => ({ ws: { dir: '' } }));

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', role: 'admin', workspace: ws.dir }),
}));
// Saving restarts or stops the responder/browser — not under test here.
vi.mock('@/lib/messaging/responder', () => ({ startResponder: vi.fn(), stopResponder: vi.fn(), markOooActivated: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopSession: vi.fn() }));

import { GET, PUT } from '../route';
import { LEGACY_PROTECTION } from '@/lib/messaging/protection-options';

const rulesFile = () => path.join(ws.dir, '.messaging-rules.yaml');
const get = async () => (await GET(new NextRequest('http://localhost/api/messages/responder/config'))).json();
const put = (body: object) => PUT(new NextRequest('http://localhost/api/messages/responder/config', { method: 'PUT', body: JSON.stringify(body) }));

beforeEach(() => { ws.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')); });
afterEach(() => fs.rmSync(ws.dir, { recursive: true, force: true }));

describe('responder config protection for existing users', () => {
  it('shows the old behaviour, and saving it writes the block so it stays the same', async () => {
    fs.writeFileSync(rulesFile(), 'mode: review\npersonality: freundlich\n');
    const before = await get();
    expect(before.effectiveProtection).toEqual(LEGACY_PROTECTION);

    // The settings form sends exactly what it showed.
    expect((await put({ mode: 'review', protection: before.effectiveProtection })).status).toBe(200);

    const rules = yaml.load(fs.readFileSync(rulesFile(), 'utf-8')) as Record<string, unknown>;
    expect(rules.protection).toEqual({ auto_relogin: true, max_logins_per_day: 3, max_replies_per_hour: 0, max_replies_per_conversation: 0 });
    expect(rules.personality).toBe('freundlich');  // other rules untouched
    expect((await get()).effectiveProtection).toEqual(LEGACY_PROTECTION);
  });

  it('rejects values outside the offered choices with a German message', async () => {
    const res = await put({ mode: 'off', protection: { ...LEGACY_PROTECTION, maxRepliesPerHour: 7 } });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toContain('Max. Auto-Antworten pro Stunde');
  });
});
