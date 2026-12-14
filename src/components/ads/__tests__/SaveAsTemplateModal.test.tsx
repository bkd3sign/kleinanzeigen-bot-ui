import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  api: { get: vi.fn(), post: vi.fn() },
}));

vi.mock('@/lib/api/client', () => ({ api: mocks.api, ApiError: class extends Error {} }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));

import { SaveAsTemplateModal } from '../SaveAsTemplateModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

async function saveTemplate() {
  await act(async () => {
    root.render(<SaveAsTemplateModal open onClose={() => {}} adFile="ads/ad_helm/ad_helm.yaml" adTitle="Fahrradhelm" />);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const save = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === 'Vorlage speichern');
  expect(save, 'save button not rendered').toBeTruthy();
  await act(async () => { save!.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  mocks.toast.mockReset();
  mocks.api.get.mockReset().mockResolvedValue({ title: 'Fahrradhelm', images: ['*.jpg'] });
  mocks.api.post.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('SaveAsTemplateModal', () => {
  it('confirms a template whose images were all copied', async () => {
    mocks.api.post.mockResolvedValue({ skipped_images: [] });
    await saveTemplate();
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Vorlage „Fahrradhelm“ gespeichert');
  });

  it('names the images that could not be copied', async () => {
    mocks.api.post.mockResolvedValue({ skipped_images: ['b/1.jpg'] });
    await saveTemplate();
    expect(mocks.toast).toHaveBeenCalledWith('info', 'Vorlage „Fahrradhelm“ gespeichert – 1 Bild konnte nicht übernommen werden: b/1.jpg');
  });

  it('uses the plural for several images', async () => {
    mocks.api.post.mockResolvedValue({ skipped_images: ['b/1.jpg', 'c/1.jpg'] });
    await saveTemplate();
    expect(mocks.toast).toHaveBeenCalledWith('info', 'Vorlage „Fahrradhelm“ gespeichert – 2 Bilder konnten nicht übernommen werden: b/1.jpg, c/1.jpg');
  });
});
