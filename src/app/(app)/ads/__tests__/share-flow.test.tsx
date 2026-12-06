import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

interface SharedFake { files: File[]; title: string; text: string; loading: boolean }

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  toast: vi.fn(),
  ai: { isAiAvailable: true, isLoading: false },
  summary: { count: 2, hasText: false, loading: false },
  shared: { files: [] as File[], title: '', text: '', loading: false } as SharedFake,
  sharedEnabled: [] as boolean[],
  formProps: null as null | { initialFiles?: File[]; defaultValues?: { title?: string; description?: string }; unsavedStart?: boolean },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams('shared=abc'),
  usePathname: () => '/ads/new',
}));
vi.mock('@/components/ui', async () => {
  const { Modal, ModalText } = await import('@/components/ui/Modal/Modal');
  const { UiIcon } = await import('@/components/ui/UiIcon/UiIcon');
  return {
    Modal,
    ModalText,
    UiIcon,
    Button: ({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...rest}>{children}</button>,
    PageLoader: () => <div data-testid="loader" />,
    useToast: () => ({ toast: mocks.toast }),
    showConfirm: vi.fn(),
  };
});
vi.mock('@/hooks/useAds', () => ({ useCreateAd: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => mocks.ai }));
vi.mock('@/hooks/useSharedContent', () => ({
  useSharedSummary: () => mocks.summary,
  useSharedContent: (_id: string | null, opts?: { enabled?: boolean }) => {
    mocks.sharedEnabled.push(opts?.enabled ?? true);
    return opts?.enabled === false ? { files: [], title: '', text: '', loading: false } : mocks.shared;
  },
}));
vi.mock('@/lib/api/queries/system', () => ({ useConfigDefaults: () => ({ data: { ad_defaults: {} }, isLoading: false }) }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: null, catalog: null }) }));
vi.mock('@/hooks/usePublishWithQuota', () => ({ usePublishWithQuota: () => vi.fn(), reportPublishOutcome: vi.fn() }));
vi.mock('@/lib/ads/confirmations', () => ({ confirmOutdatedRun: async () => true }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), upload: vi.fn() } }));
vi.mock('@/components/ads/AdForm/AdForm', () => ({
  AdForm: (p: NonNullable<typeof mocks.formProps>) => {
    mocks.formProps = p;
    return <div data-testid="form" />;
  },
}));

import NewAdPage from '../new/page';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const byText = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text);
const mount = async () => {
  await act(async () => { root.render(<NewAdPage />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

beforeEach(() => {
  mocks.toast.mockReset();
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.ai.isAiAvailable = true;
  mocks.ai.isLoading = false;
  mocks.summary = { count: 2, hasText: false, loading: false };
  mocks.shared = { files: [], title: '', text: '', loading: false };
  mocks.sharedEnabled = [];
  mocks.formProps = null;
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('shared content on /ads/new', () => {
  it('share dialog shown only when AI is available', async () => {
    await mount();
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Geteilte Fotos (2)');
    expect(byText('Mit KI erstellen')).toBeTruthy();
    expect(byText('Selbst ausfüllen')).toBeTruthy();
    expect(mocks.formProps).toBeNull();
  });

  it('without AI it goes straight to the manual form', async () => {
    mocks.ai.isAiAvailable = false;
    mocks.shared = { files: [photo('a.jpg'), photo('b.jpg')], title: '', text: '', loading: false };
    await mount();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.formProps?.initialFiles?.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('KI choice moves the id to /ads/ai without consuming it', async () => {
    await mount();
    await act(async () => { byText('Mit KI erstellen')!.click(); });
    expect(mocks.router.replace).toHaveBeenCalledWith('/ads/ai?shared=abc');
    // the consuming hook was never enabled on this page
    expect(mocks.sharedEnabled.every((enabled) => enabled === false)).toBe(true);
  });

  it('manual choice fills the gallery', async () => {
    mocks.shared = { files: [photo('a.jpg')], title: '', text: '', loading: false };
    await mount();
    await act(async () => { byText('Selbst ausfüllen')!.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.sharedEnabled.at(-1)).toBe(true);
    expect(mocks.formProps?.initialFiles?.map((f) => f.name)).toEqual(['a.jpg']);
    expect(mocks.formProps?.unsavedStart).toBe(true);
  });

  it('text-only share prefills title and description', async () => {
    mocks.summary = { count: 0, hasText: true, loading: false };
    mocks.ai.isAiAvailable = false;
    mocks.shared = { files: [], title: 'Fahrrad', text: 'Fast neu\nhttps://example.com/x', loading: false };
    await mount();
    expect(mocks.formProps?.defaultValues).toMatchObject({ title: 'Fahrrad', description: 'Fast neu\nhttps://example.com/x' });
    expect(mocks.formProps?.initialFiles).toBeUndefined();
  });

  it('text-only share opens the dialog with the heading „Geteilter Text“', async () => {
    mocks.summary = { count: 0, hasText: true, loading: false };
    await mount();
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Geteilter Text');
  });

  it('text over 4000 is cut with a toast', async () => {
    mocks.ai.isAiAvailable = false;
    mocks.shared = { files: [], title: '', text: 'a'.repeat(4500), loading: false };
    await mount();
    expect(mocks.formProps?.defaultValues?.description).toHaveLength(4000);
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('gekürzt'));
  });

  it('share with photos and text fills both', async () => {
    mocks.ai.isAiAvailable = false;
    mocks.shared = { files: [photo('a.jpg')], title: 'Sofa', text: 'Grau, 3 Sitzer', loading: false };
    await mount();
    expect(mocks.formProps?.initialFiles).toHaveLength(1);
    expect(mocks.formProps?.defaultValues).toMatchObject({ title: 'Sofa', description: 'Grau, 3 Sitzer' });
  });

  it('an expired share says so and opens the normal empty form', async () => {
    mocks.summary = { count: 0, hasText: false, loading: false };
    await mount();
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('nicht mehr verfügbar'));
    expect(mocks.formProps).not.toBeNull();
  });

  it('waits (loader, no form) while the share is still being read', async () => {
    mocks.ai.isAiAvailable = false;
    mocks.shared = { files: [], title: '', text: '', loading: true };
    await mount();
    expect(document.querySelector('[data-testid="loader"]')).not.toBeNull();
    expect(mocks.formProps).toBeNull();
  });
});
