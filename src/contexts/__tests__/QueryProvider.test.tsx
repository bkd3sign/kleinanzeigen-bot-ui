import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useQueryClient } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ broadcastInvalidate: vi.fn() }));
vi.mock('@/lib/pwa/tab-sync', () => ({ broadcastInvalidate: mocks.broadcastInvalidate }));
vi.mock('@/lib/api/client', () => ({ tryRefreshToken: vi.fn(async () => null) }));

import { QueryProvider } from '../QueryProvider';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function Holder() {
  const client = useQueryClient();
  return <button id="go" onClick={() => { client.setQueryData(['ads'], []); void client.invalidateQueries({ queryKey: ['ads'], refetchType: 'none' }); }}>go</button>;
}

beforeEach(() => {
  mocks.broadcastInvalidate.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('QueryProvider window sync', () => {
  it('a query invalidated here is announced to the other windows by its root key', async () => {
    await act(async () => { root.render(<QueryProvider><Holder /></QueryProvider>); });
    await act(async () => { document.getElementById('go')!.click(); });
    await vi.waitFor(() => expect(mocks.broadcastInvalidate).toHaveBeenCalledWith(['ads']));
  });
});
