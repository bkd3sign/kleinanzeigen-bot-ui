import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';
import { DEFAULT_LAYOUT, WIDGET_META } from '@/lib/dashboard/widget-meta';
import { catalogFamilies } from '@/lib/dashboard/seen-widgets';

const ALL = catalogFamilies(WIDGET_META);

const { currentUser } = vi.hoisted(() => ({
  currentUser: { id: 'u1', workspace: '', unauthenticated: false },
}));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => {
    if (currentUser.unauthenticated) throw new ApiError(401, 'Not authenticated');
    return { id: currentUser.id, email: `${currentUser.id}@example.com`, role: 'admin', display_name: 'U', workspace: currentUser.workspace };
  },
}));

import { GET, PUT } from '../route';
import { setSetting } from '@/lib/store/settings';

let root: string;
const workspaces: Record<string, string> = {};

const as = (id: string) => {
  currentUser.id = id;
  currentUser.workspace = workspaces[id];
};
const get = () => GET(new NextRequest('http://localhost/api/dashboard/layout'));
const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/dashboard/layout', {
  method: 'PUT',
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json' },
}));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-route-'));
  for (const id of ['a', 'b']) {
    workspaces[id] = path.join(root, id);
    fs.mkdirSync(workspaces[id]);
  }
  currentUser.unauthenticated = false;
  as('a');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('GET /api/dashboard/layout', () => {
  it('rejects an unauthenticated request', async () => {
    currentUser.unauthenticated = true;
    expect((await get()).status).toBe(401);
  });

  it('returns the default layout for a new workspace', async () => {
    expect(await (await get()).json()).toEqual({ layout: DEFAULT_LAYOUT, seen_widgets: ALL, revision: 0 });
  });

  it('returns the stored layout normalized (unknown id dropped)', async () => {
    await setSetting(workspaces.a, 'dashboard.layout', [{ id: 'gone', size: 's' }, { id: 'quota', size: 'm' }]);
    expect(await (await get()).json()).toEqual({ layout: [{ id: 'quota', size: 'm' }], seen_widgets: ALL, revision: 1 });
  });

  it('keeps a stored seen list, so a family missing from it stays new', async () => {
    await setSetting(workspaces.a, 'dashboard.layout', []);
    await setSetting(workspaces.a, 'dashboard.seenWidgets', ['quota']);
    expect(await (await get()).json()).toEqual({ layout: [], seen_widgets: ['quota'], revision: 1 });
  });
});

describe('PUT /api/dashboard/layout', () => {
  it('rejects an unauthenticated request without writing', async () => {
    currentUser.unauthenticated = true;
    expect((await put({ layout: [] })).status).toBe(401);
    expect(fs.existsSync(path.join(workspaces.a, '.data', 'settings.json'))).toBe(false);
  });

  it('rejects an invalid size with a German message', async () => {
    const res = await put({ layout: [{ id: 'quota', size: 'xl' }] });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Ungültige Widget-Größe');
  });

  it('rejects more than 50 items', async () => {
    const res = await put({ layout: Array.from({ length: 51 }, () => ({ id: 'quota', size: 's' })) });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Zu viele Widgets');
  });

  it('rejects a body without a layout', async () => {
    expect((await put({})).status).toBe(400);
  });

  it('stores the normalized layout and returns it', async () => {
    const res = await put({ layout: [{ id: 'quota', size: 'm' }, { id: 'quota', size: 's' }, { id: 'gone', size: 's' }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ layout: [{ id: 'quota', size: 'm' }], seen_widgets: ALL, revision: 1 });
    expect(await (await get()).json()).toEqual({ layout: [{ id: 'quota', size: 'm' }], seen_widgets: ALL, revision: 1 });
  });

  it('keeps only the first look of a family and drops a variant field', async () => {
    const res = await put({ layout: [{ id: 'quota', size: 'm', variant: 'gauge' }, { id: 'quota-gauge', size: 's' }] });
    expect(res.status).toBe(200);
    const expected = { layout: [{ id: 'quota', size: 'm' }], seen_widgets: ALL, revision: 1 };
    expect(await res.json()).toEqual(expected);
    expect(await (await get()).json()).toEqual(expected);
  });

  it('stores and returns a stack', async () => {
    const res = await put({ layout: [{ id: 'quota', size: 'm' }, { id: 'hero', size: 'm', stacked: true }] });
    expect(res.status).toBe(200);
    const expected = { layout: [{ id: 'quota', size: 'm' }, { id: 'hero', size: 'm', stacked: true }], seen_widgets: ALL, revision: 1 };
    expect(await res.json()).toEqual(expected);
    expect(await (await get()).json()).toEqual(expected);
  });

  it('rejects a non-boolean stack flag with a German message', async () => {
    const res = await put({ layout: [{ id: 'quota', size: 'm' }, { id: 'hero', size: 'm', stacked: 'yes' }] });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Ungültige Stapel-Angabe');
  });

  it("never shows one user's layout to another", async () => {
    await put({ layout: [{ id: 'quota', size: 'm' }] });
    as('b');
    expect(await (await get()).json()).toEqual({ layout: DEFAULT_LAYOUT, seen_widgets: ALL, revision: 0 });
  });

  it('stores the seen list with the layout in one request', async () => {
    await setSetting(workspaces.a, 'dashboard.seenWidgets', ['quota']);
    const res = await put({ layout: [{ id: 'quota', size: 'm' }], seen_widgets: ['quota', 'hero', 'unknown'] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.layout).toEqual([{ id: 'quota', size: 'm' }]);
    expect(body.seen_widgets).toEqual(['quota', 'hero']);
    expect((await (await get()).json()).seen_widgets).toEqual(['quota', 'hero']);
  });

  it('a save without a seen list keeps the stored one', async () => {
    await setSetting(workspaces.a, 'dashboard.seenWidgets', ['quota']);
    expect((await (await put({ layout: [] })).json()).seen_widgets).toEqual(['quota']);
  });

  it('rejects a seen list that is not a list of ids', async () => {
    expect((await put({ layout: [], seen_widgets: 'quota' })).status).toBe(400);
    expect((await put({ layout: [], seen_widgets: [3] })).status).toBe(400);
  });

  it('answers a save that carries an outdated revision with 409 and the hint text, and stores nothing', async () => {
    const first = await (await put({ layout: [{ id: 'quota', size: 'm' }], expectedRevision: 0 })).json();
    expect(first.revision).toBe(1);
    // a second device still holds revision 0
    const stale = await put({ layout: [{ id: 'hero', size: 'm' }], expectedRevision: 0 });
    expect(stale.status).toBe(409);
    expect((await stale.json()).detail).toBe('Wurde auf einem anderen Gerät geändert');
    expect((await (await get()).json()).layout).toEqual([{ id: 'quota', size: 'm' }]);
  });

  it('quick saves that each carry the revision of the one before all go through', async () => {
    let revision = 0;
    for (const size of ['s', 'm', 's']) {
      const res = await put({ layout: [{ id: 'quota', size }], expectedRevision: revision });
      expect(res.status).toBe(200);
      revision = (await res.json()).revision;
    }
    expect(revision).toBe(3);
  });
});
