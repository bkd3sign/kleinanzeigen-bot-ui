import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StrictMode } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

const toast = vi.fn();
const register = vi.fn();
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/pwa/sw-client', () => ({ registerServiceWorker: (...args: unknown[]) => register(...args) }));

import { ServiceWorkerRegistration } from '../ServiceWorkerRegistration';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => { toast.mockReset(); register.mockReset().mockResolvedValue(null); });

describe('ServiceWorkerRegistration', () => {
  it('a remount (React dev double effect) shows the update toast once', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => { root.render(<StrictMode><ServiceWorkerRegistration /></StrictMode>); });
    expect(register.mock.calls.length).toBeGreaterThanOrEqual(2);
    const apply = vi.fn();
    for (const call of register.mock.calls) (call[1] as (fn: () => void) => void)(apply);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith('info', 'Neue Version verfügbar', undefined, {
      sticky: true,
      action: { label: 'Neu laden', onClick: apply },
    });
    await act(async () => { root.unmount(); });
  });
});
