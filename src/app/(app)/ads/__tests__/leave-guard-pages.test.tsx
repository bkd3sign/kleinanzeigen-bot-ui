import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  createAd: vi.fn(),
  updateAd: vi.fn(),
  deleteAd: vi.fn(),
  duplicateAd: vi.fn(),
  publish: vi.fn(),
  runViewTransition: vi.fn(),
  api: { get: vi.fn(), post: vi.fn() },
  search: { value: 'file=ads%2Fsofa%2Fad.yaml' },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams(mocks.search.value),
  usePathname: () => '/ads/new',
}));
vi.mock('@/lib/pwa/view-transition', () => ({
  runViewTransition: (navigate: () => void) => { mocks.runViewTransition(); navigate(); },
}));
vi.mock('@/components/ui', () => ({
  PageLoader: () => null,
  useToast: () => ({ toast: vi.fn() }),
  showConfirm: mocks.showConfirm,
}));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));
vi.mock('@/hooks/useAds', () => ({
  useCreateAd: () => ({ mutateAsync: mocks.createAd }),
  useAdByFile: () => ({ data: { title: 'Sofa', id: 7, images: [] }, isLoading: false, isError: false }),
  useUpdateAdByFile: () => ({ mutateAsync: mocks.updateAd, isPending: false }),
  useDeleteAdByFile: () => ({ mutateAsync: mocks.deleteAd }),
  useDuplicateAd: () => ({ mutateAsync: mocks.duplicateAd }),
}));
vi.mock('@/hooks/useJobs', () => ({ useAdIssue: () => ({ data: undefined }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false, isLoading: false }) }));
vi.mock('@/hooks/useSharedContent', () => ({
  useSharedContent: () => ({ files: [], title: '', text: '', loading: false }),
  useSharedSummary: () => ({ count: 0, hasText: false, loading: false }),
}));
vi.mock('@/lib/api/queries/system', () => ({ useConfigDefaults: () => ({ data: { ad_defaults: {} }, isLoading: false }) }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: null, catalog: null }) }));
vi.mock('@/hooks/usePublishWithQuota', () => ({ usePublishWithQuota: () => mocks.publish, reportPublishOutcome: vi.fn() }));
vi.mock('@/lib/ads/confirmations', () => ({ confirmOutdatedRun: async () => true, confirmRemoveAds: async () => true }));
vi.mock('@/lib/api/client', () => ({ api: mocks.api }));
vi.mock('@/components/ads/SaveAsTemplateModal', () => ({ SaveAsTemplateModal: () => null }));
// The form is a stand-in that holds unsaved input and exposes the page's handlers.
vi.mock('@/components/ads/AdForm/AdForm', async () => {
  const { useLeaveGuard } = await import('@/hooks/useLeaveGuard');
  return {
    AdForm: (p: Record<string, (...a: unknown[]) => unknown> & { guardLeave?: boolean; unsavedStart?: boolean }) => {
      // Like the real form: an edit form counts as holding input, a new form only when it starts with unsaved content.
      useLeaveGuard(!!p.guardLeave && (p.unsavedStart ?? true));
      return (
        <div>
          <button id="save" onClick={() => p.onSubmit({ title: 'x' })} />
          <button id="publish" onClick={() => p.onPublishAndSave?.({ title: 'x' })} />
          <button id="update" onClick={() => p.onUpdateAndSave?.({ title: 'x' })} />
          <button id="discard" onClick={() => p.onDelete?.()} />
          <button id="duplicate" onClick={() => p.onDuplicate?.()} />
        </div>
      );
    },
  };
});

import NewAdPage from '../new/page';
import EditAdPage from '../edit/page';
import { takeLeaveSentinel, isLeaveGuardDirty } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const press = async (id: string) => {
  await act(async () => { host.querySelector<HTMLButtonElement>(`#${id}`)!.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

beforeEach(() => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  [mocks.showConfirm, mocks.createAd, mocks.updateAd, mocks.deleteAd, mocks.duplicateAd, mocks.publish].forEach((fn) => fn.mockReset());
  // The pages' own confirmations (e.g. „Alle neuen Anzeigen veröffentlichen“) are answered yes; the leave prompt is recorded.
  mocks.showConfirm.mockResolvedValue(true);
  mocks.createAd.mockResolvedValue({ file: 'ads/new/ad.yaml' });
  mocks.updateAd.mockResolvedValue({});
  mocks.deleteAd.mockResolvedValue({});
  mocks.duplicateAd.mockResolvedValue({ file: 'ads/copy/ad.yaml' });
  mocks.publish.mockResolvedValue({ status: 'started' });
  mocks.api.get.mockResolvedValue({ images: [] });
  mocks.api.post.mockResolvedValue({});
  takeLeaveSentinel();
  sessionStorage.clear();
  mocks.search.value = 'file=ads%2Fsofa%2Fad.yaml';
  vi.spyOn(window.history, 'back').mockImplementation(() => {});
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

async function mount(Page: () => React.ReactNode) {
  await act(async () => { root.render(<Page />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** Click a plain link the way a user leaves the page; jsdom cannot navigate, so the click is swallowed after the guard saw it. */
async function leaveByLink() {
  const a = document.createElement('a');
  a.href = '/ads';
  host.appendChild(a);
  const sink = (e: Event) => e.preventDefault();
  window.addEventListener('click', sink);
  await act(async () => { a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
  await act(async () => { await Promise.resolve(); });
  window.removeEventListener('click', sink);
  a.remove();
}

const LEAVE_TITLE = 'Änderungen verwerfen?';

describe('new ad page (handed over by the AI): no prompt on the page\'s own exits', () => {
  beforeEach(() => {
    mocks.search.value = 'from=ai';
    sessionStorage.setItem('ai_ad_data', JSON.stringify({ title: 'Sofa' }));
  });

  it.each([['save', 'save'], ['publish', 'publish'], ['discard', 'Verwerfen']])('%s leaves without asking, replacing the guard entry', async (id) => {
    await mount(NewAdPage);
    await press(id);
    expect(mocks.showConfirm).not.toHaveBeenCalledWith(LEAVE_TITLE, expect.anything(), expect.anything(), expect.anything());
    expect(mocks.router.replace).toHaveBeenCalledWith('/ads');
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it('the generated, unsaved ad is guarded: leaving by link asks', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    await mount(NewAdPage);
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledWith(LEAVE_TITLE, expect.anything(), expect.anything(), expect.anything());
  });

  it('without ai data (reload of the URL) nothing is guarded', async () => {
    sessionStorage.removeItem('ai_ad_data');
    await mount(NewAdPage);
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });
});

describe('new ad page (not from the AI)', () => {
  it('a template or draft prefill is not unsaved content: leaving does not ask', async () => {
    sessionStorage.setItem('ai_ad_data', JSON.stringify({ title: 'Aus Vorlage' }));
    await mount(NewAdPage);
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });
});

describe('edit ad page: navigation runs through the transition router', () => {
  it('edit page save navigates via transition router', async () => {
    await mount(EditAdPage);
    await press('save');
    expect(mocks.runViewTransition).toHaveBeenCalled();
    const navigated = [...mocks.router.replace.mock.calls, ...mocks.router.push.mock.calls].map((c) => c[0]);
    expect(navigated).toContain('/ads');
  });
});

describe('edit ad page: no prompt after save, publish or update', () => {
  it.each([
    ['save', '/ads'],
    ['publish', '/ads'],
    ['update', '/ads'],
  ])('%s', async (id, target) => {
    await mount(EditAdPage);
    await press(id);
    expect(mocks.showConfirm).not.toHaveBeenCalledWith(LEAVE_TITLE, expect.anything(), expect.anything(), expect.anything());
    const navigated = [...mocks.router.replace.mock.calls, ...mocks.router.push.mock.calls].map((c) => c[0]);
    expect(navigated).toContain(target);
  });

  it('„Duplizieren“ asks before the copy is made and does not copy on „Weiterbearbeiten“', async () => {
    mocks.showConfirm.mockImplementation(async (title: string) => title !== LEAVE_TITLE);
    await mount(EditAdPage);
    await press('duplicate');
    expect(mocks.showConfirm).toHaveBeenCalledWith(LEAVE_TITLE, expect.anything(), expect.anything(), expect.anything());
    expect(mocks.duplicateAd).not.toHaveBeenCalled();
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('„Duplizieren“ after „Verwerfen“ copies once and opens the copy without a second prompt', async () => {
    await mount(EditAdPage);
    await press('duplicate');
    expect(mocks.showConfirm.mock.calls.filter((c) => c[0] === LEAVE_TITLE)).toHaveLength(1);
    expect(mocks.duplicateAd).toHaveBeenCalledTimes(1);
    const navigated = [...mocks.router.replace.mock.calls, ...mocks.router.push.mock.calls].map((c) => c[0]);
    expect(navigated).toContain('/ads/edit?file=ads%2Fcopy%2Fad.yaml');
  });

  it('a failed copy after „Verwerfen“ keeps guarding the edits on screen', async () => {
    mocks.duplicateAd.mockRejectedValue(new Error('boom'));
    await mount(EditAdPage);
    await press('duplicate');
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(isLeaveGuardDirty()).toBe(true);
  });

  it('a copy answer without a file keeps guarding too', async () => {
    mocks.duplicateAd.mockResolvedValue({});
    await mount(EditAdPage);
    await press('duplicate');
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(isLeaveGuardDirty()).toBe(true);
  });
});
