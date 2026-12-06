import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { sync } = vi.hoisted(() => ({
  sync: { loaded: true, lastUpdated: new Date(Date.now() - 12 * 60_000).toISOString(), busy: false, deferred: false, cooldownSeconds: 0, refresh: vi.fn() },
}));
vi.mock('@/hooks/useLiveDataSync', () => ({ useLiveDataSync: () => sync }));
vi.mock('@/components/ui', async () => {
  const { Badge } = await import('@/components/ui/Badge/Badge');
  const { PageAction } = await import('@/components/ui/PageHeader/PageHeader');
  const { UiIcon } = await import('@/components/ui/UiIcon/UiIcon');
  return { Badge, PageAction, UiIcon, Spinner: () => <span data-testid="spinner" /> };
});

import { LiveDataStatus } from '../LiveDataStatus';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const render = () => act(async () => { root.render(<LiveDataStatus />); });
const button = () => host.querySelector('button') as HTMLButtonElement;
const status = () => host.querySelector('[role="status"]') as HTMLElement | null;

beforeEach(() => {
  sync.busy = false;
  sync.deferred = false;
  sync.cooldownSeconds = 0;
  sync.loaded = true;
  sync.refresh.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('LiveDataStatus', () => {
  it('shows the age and an enabled „Aktualisieren“ with an empty live region', async () => {
    await render();
    expect(host.textContent).toContain('Stand: vor 12 Min');
    expect(button().textContent).toBe('Aktualisieren');
    expect(button().getAttribute('aria-disabled')).toBe('false');
    expect(status()?.textContent).toBe(''); // rendered even when idle, so the announcement of „Aktualisiere …“ works
    button().click();
    expect(sync.refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the button mounted (and focusable) while running, announces it, and ignores clicks', async () => {
    sync.busy = true;
    await render();
    expect(button().disabled).toBe(false); // not `disabled`: a focused button would lose the keyboard focus
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(status()?.textContent).toBe('Aktualisiere …');
    expect(host.querySelector('[data-testid="spinner"]')).not.toBeNull();
    button().click();
    expect(sync.refresh).not.toHaveBeenCalled();
  });

  it('shows the remaining wait after a refresh and ignores clicks until it ends', async () => {
    sync.cooldownSeconds = 45;
    await render();
    expect(button().textContent).toBe('Aktualisieren (in 45 s)');
    expect(button().getAttribute('aria-disabled')).toBe('true');
  });

  it('shows no error text of its own — the reason of a failure is a toast after a click', async () => {
    await render();
    expect(host.textContent).not.toMatch(/abgelaufen|abgelehnt|nicht erreichbar/);
  });

  it('says the sync follows when the browser was busy: muted pill, no warning sign', async () => {
    sync.deferred = true;
    await render();
    expect(host.textContent).toContain('Abgleich folgt, sobald der Browser frei ist');
    expect(host.textContent).not.toContain('⚠');
    expect(button().getAttribute('aria-disabled')).toBe('false');
  });

  it('renders nothing before the first answer', async () => {
    sync.loaded = false;
    await render();
    expect(host.innerHTML).toBe('');
  });
});
