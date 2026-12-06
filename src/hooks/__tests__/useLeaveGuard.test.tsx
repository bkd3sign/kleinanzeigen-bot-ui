import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  nav: { pathname: '/ads/new', search: '' },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  usePathname: () => mocks.nav.pathname,
  useSearchParams: () => new URLSearchParams(mocks.nav.search),
}));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));

import { useLeaveGuard } from '../useLeaveGuard';
import { releaseLeaveGuard, takeLeaveSentinel, rearmLeaveGuard, isLeaveSentinelOnTop } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function Page({ dirty, imagesOnly = false }: { dirty: boolean; imagesOnly?: boolean }) {
  useLeaveGuard(dirty, imagesOnly ? { title: 'Nicht gespeicherte Änderungen verwerfen?', message: 'Hochgeladene oder gelöschte Fotos bleiben erhalten.' } : undefined);
  return (
    <div>
      <a id="back" href="/ads">Zurück</a>
      <a id="plain" href="/dashboard?x=1#top">Dashboard</a>
      <a id="blank" href="/ads" target="_blank">neu</a>
      <a id="app" href="/ads/new" data-app-link>Anzeige erstellen</a>
      <a id="external" href="https://example.com/x">extern</a>
      <a id="self" href="/ads/new">hier</a>
      <a id="hash" href="#section">Anker</a>
    </div>
  );
}

const render = (props: { dirty: boolean; imagesOnly?: boolean }) => act(async () => { root.render(<Page {...props} />); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
/** Click and report whether the guard took the click; jsdom cannot navigate, so a click it let through is swallowed after the check. */
const click = async (id: string, init: MouseEventInit = {}) => {
  const el = host.querySelector<HTMLElement>(`#${id}`)!;
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  let seenByPage: boolean | null = null;
  const sink = (e: Event) => { seenByPage = e.defaultPrevented; e.preventDefault(); };
  window.addEventListener('click', sink);
  await act(async () => { el.dispatchEvent(ev); });
  await flush();
  window.removeEventListener('click', sink);
  return { defaultPrevented: seenByPage ?? ev.defaultPrevented };
};

let pushState: ReturnType<typeof vi.spyOn>;
let back: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.showConfirm.mockReset();
  takeLeaveSentinel();
  mocks.nav.search = '';
  pushState = vi.spyOn(window.history, 'pushState');
  back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  window.history.replaceState(null, '', '/ads/new');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  pushState.mockRestore();
  back.mockRestore();
  takeLeaveSentinel();
});

describe('beforeunload', () => {
  it('is registered only while the page is dirty', async () => {
    await render({ dirty: false });
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    await render({ dirty: true });
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);

    await render({ dirty: false });
    const again = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it('stays silent after the page released the guard (saved)', async () => {
    await render({ dirty: true });
    releaseLeaveGuard();
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe('links', () => {
  it('clean page: links work without a prompt', async () => {
    await render({ dirty: false });
    const ev = await click('back');
    expect(ev.defaultPrevented).toBe(false);
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('dirty page: the back arrow asks, „Weiterbearbeiten“ stays', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    await render({ dirty: true });
    const ev = await click('back');
    expect(ev.defaultPrevented).toBe(true);
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('dirty page: „Verwerfen“ navigates to the link target (replacing the sentinel entry)', async () => {
    mocks.showConfirm.mockResolvedValue(true);
    await render({ dirty: true });
    await click('plain');
    expect(mocks.router.replace).toHaveBeenCalledWith('/dashboard?x=1#top');
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it('does not intercept modifier clicks, target=_blank, data-app-link, external, same-page and hash links', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    await render({ dirty: true });
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect((await click('back', init)).defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    for (const id of ['blank', 'app', 'external', 'self', 'hash']) {
      expect((await click(id)).defaultPrevented, id).toBe(false);
    }
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });
});

describe('browser and system back (history sentinel)', () => {
  it('pushes one sentinel entry while dirty and none while clean', async () => {
    await render({ dirty: false });
    expect(pushState).not.toHaveBeenCalled();
    await render({ dirty: true });
    expect(pushState).toHaveBeenCalledTimes(1);
    await render({ dirty: true });
    expect(pushState).toHaveBeenCalledTimes(1);
  });

  it('popstate asks and re-pushes the sentinel on cancel', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    await render({ dirty: true });
    pushState.mockClear();
    window.history.replaceState(null, '', '/ads/new'); // the entry the user lands on after Back
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
  });

  it('popstate + „Verwerfen“ goes back past the sentinel', async () => {
    mocks.showConfirm.mockResolvedValue(true);
    await render({ dirty: true });
    pushState.mockClear();
    window.history.replaceState(null, '', '/ads/new');
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await flush();
    expect(back).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
    // the second popstate (the real leave) is not asked again
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });

  it('removes the sentinel when the form becomes clean again (no ghost entry)', async () => {
    await render({ dirty: true });
    await render({ dirty: false });
    expect(back).toHaveBeenCalledTimes(1);
    // that own back() fires a popstate: it must not ask
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await flush();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('restores the entry once a same-page navigation committed (system back asks again), however long it takes', async () => {
    await render({ dirty: true });
    // What the guarded router does for „Verwerfen“ on a same-page navigation: take the entry, navigate, re-arm
    takeLeaveSentinel();
    pushState.mockClear();
    rearmLeaveGuard(true);
    await render({ dirty: true });
    expect(pushState).not.toHaveBeenCalled(); // the new location has not committed yet
    // the router commits the new URL much later than any fixed cap
    mocks.nav.search = 'other=1';
    await render({ dirty: true });
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(isLeaveSentinelOnTop()).toBe(true);
  });

  it('a form that the navigation unmounts (edit A → edit B) leaves no ghost entry', async () => {
    await render({ dirty: true });
    takeLeaveSentinel();
    pushState.mockClear();
    rearmLeaveGuard(true);
    await act(async () => { root.unmount(); });
    mocks.nav.search = 'file=b';
    root = createRoot(host);
    await render({ dirty: false }); // B's form is clean
    expect(pushState).not.toHaveBeenCalled();
    expect(isLeaveSentinelOnTop()).toBe(false);
  });

  it('a re-arm without a navigation (failed request) restores nothing', async () => {
    await render({ dirty: true });
    pushState.mockClear();
    rearmLeaveGuard();
    mocks.nav.search = 'x=1';
    await render({ dirty: true });
    expect(pushState).not.toHaveBeenCalled();
  });

  it('leaves the history alone when the page unmounts (navigation away)', async () => {
    await render({ dirty: true });
    await act(async () => { root.unmount(); });
    expect(back).not.toHaveBeenCalled();
    root = createRoot(host);
  });
});

describe('prompt copy', () => {
  it('uses the photo-safe copy for an edit page whose only change is photos', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    await render({ dirty: true, imagesOnly: true });
    await click('back');
    expect(mocks.showConfirm).toHaveBeenCalledWith('Nicht gespeicherte Änderungen verwerfen?', 'Hochgeladene oder gelöschte Fotos bleiben erhalten.', 'Verwerfen', 'Weiterbearbeiten');
  });
});
