import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { MutableRefObject } from 'react';

interface FormProps {
  initialFiles?: File[];
  defaultValues?: { title?: string };
  pendingFilesRef: MutableRefObject<File[]>;
  onSubmit: (data: Record<string, unknown>) => Promise<void>;
}

const DRAFT_ID = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  toast: vi.fn(),
  createAd: vi.fn(),
  upload: vi.fn(),
  del: vi.fn(),
  form: null as unknown,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/ads/new',
}));
vi.mock('@/components/ui', () => ({
  PageLoader: () => <div data-testid="loader" />,
  useToast: () => ({ toast: mocks.toast }),
  showConfirm: vi.fn(),
}));
vi.mock('@/hooks/useAds', () => ({ useCreateAd: () => ({ mutateAsync: mocks.createAd }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false, isLoading: false }) }));
vi.mock('@/hooks/useSharedContent', () => ({
  useSharedSummary: () => ({ count: 0, hasText: false, loading: false }),
  useSharedContent: () => ({ files: [], title: '', text: '', loading: false }),
}));
vi.mock('@/lib/api/queries/system', () => ({ useConfigDefaults: () => ({ data: { ad_defaults: {} }, isLoading: false }) }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: null, catalog: null }) }));
vi.mock('@/hooks/usePublishWithQuota', () => ({ usePublishWithQuota: () => vi.fn(), reportPublishOutcome: vi.fn() }));
vi.mock('@/lib/ads/confirmations', () => ({ confirmOutdatedRun: async () => true }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), upload: mocks.upload, delete: mocks.del } }));
vi.mock('@/components/ads/AdForm/AdForm', () => ({
  AdForm: (props: unknown) => {
    mocks.form = props;
    return <div data-testid="form" />;
  },
}));

import NewAdPage from '../new/page';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const form = () => mocks.form as FormProps;
const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

async function mountAdopted() {
  sessionStorage.setItem('ai_ad_data', JSON.stringify({ title: 'Fahrrad' }));
  sessionStorage.setItem('offline_draft_id', DRAFT_ID);
  (window as unknown as Record<string, unknown>).__aiStagedFiles = [photo('foto-1.jpg')];
  await act(async () => { root.render(<NewAdPage />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const save = async (files: File[] = [photo('foto-1.jpg')]) => {
  form().pendingFilesRef.current = files;
  await act(async () => { await form().onSubmit({ title: 'Fahrrad' }); });
};

beforeEach(() => {
  Object.values(mocks).forEach((m) => { if (typeof m === 'function') (m as ReturnType<typeof vi.fn>).mockReset(); });
  mocks.createAd.mockResolvedValue({ file: 'ads/fahrrad/ad_fahrrad.yaml' });
  mocks.upload.mockResolvedValue({ rejected: [] });
  mocks.del.mockResolvedValue({});
  mocks.form = null;
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  delete (window as unknown as Record<string, unknown>).__aiStagedFiles;
});

describe('adopting an offline draft on /ads/new', () => {
  it('prefills the form with the draft text and its photos, once', async () => {
    await mountAdopted();
    expect(form().defaultValues?.title).toBe('Fahrrad');
    expect(form().initialFiles?.map((f) => f.name)).toEqual(['foto-1.jpg']);
    expect(sessionStorage.getItem('offline_draft_id')).toBeNull();
    expect((window as unknown as Record<string, unknown>).__aiStagedFiles).toBeUndefined();
  });

  it('offline draft deleted only after successful save', async () => {
    await mountAdopted();
    await save();
    expect(mocks.createAd).toHaveBeenCalledTimes(1);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.del).toHaveBeenCalledWith(`/api/offline-drafts/${DRAFT_ID}`);
    expect(mocks.push).toHaveBeenCalledWith('/ads');
  });

  it('keeps the draft when the ad could not be saved', async () => {
    mocks.createAd.mockRejectedValue(new Error('Speichern fehlgeschlagen'));
    await mountAdopted();
    await save();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Speichern fehlgeschlagen');
  });

  it('keeps the draft when a photo failed to upload (the photos live only there)', async () => {
    mocks.upload.mockRejectedValue(new Error('Netzwerk'));
    await mountAdopted();
    await save();
    expect(mocks.del).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith('error', expect.stringContaining('konnte nicht hochgeladen werden'));
  });

  it('keeps the draft when a photo was rejected by the server', async () => {
    mocks.upload.mockResolvedValue({ rejected: [{ name: 'foto-1.jpg', reason: 'zu groß' }] });
    await mountAdopted();
    await save();
    expect(mocks.del).not.toHaveBeenCalled();
  });

  it('a failing delete only tells the user, the ad is saved', async () => {
    mocks.del.mockRejectedValue(new Error('offline'));
    await mountAdopted();
    await save();
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('Offline-Entwurf konnte nicht entfernt werden'));
    expect(mocks.push).toHaveBeenCalledWith('/ads');
  });

  it('a normal new ad never deletes any draft', async () => {
    sessionStorage.setItem('ai_ad_data', JSON.stringify({ title: 'Sofa' }));
    await act(async () => { root.render(<NewAdPage />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await save([]);
    expect(mocks.del).not.toHaveBeenCalled();
  });
});
