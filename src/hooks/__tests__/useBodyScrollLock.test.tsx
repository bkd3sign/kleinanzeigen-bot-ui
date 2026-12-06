import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useBodyScrollLock } from '../useBodyScrollLock';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Overlay({ active }: { active: boolean }) {
  useBodyScrollLock(active);
  return null;
}

let roots: Root[] = [];
const mount = async (active: boolean): Promise<Root> => {
  const root = createRoot(document.createElement('div'));
  roots.push(root);
  await act(async () => { root.render(<Overlay active={active} />); });
  return root;
};
const unmount = async (root: Root) => {
  await act(async () => { root.unmount(); });
  roots = roots.filter((r) => r !== root);
};

beforeEach(() => { document.body.style.overflow = ''; });
afterEach(async () => {
  for (const root of [...roots]) await unmount(root);
});

describe('useBodyScrollLock', () => {
  it('stops the page from scrolling while active and gives it back afterwards', async () => {
    const root = await mount(true);
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => { root.render(<Overlay active={false} />); });
    expect(document.body.style.overflow).toBe('');
  });

  it('keeps the page locked until the last overlay closes, in any closing order', async () => {
    const filter = await mount(true);
    const dialog = await mount(true);
    // The overlay opened first closes first: the one still open keeps the lock
    await unmount(filter);
    expect(document.body.style.overflow).toBe('hidden');
    await unmount(dialog);
    expect(document.body.style.overflow).toBe('');
  });

  it('gives back what the page had before the first overlay', async () => {
    document.body.style.overflow = 'auto';
    const root = await mount(true);
    expect(document.body.style.overflow).toBe('hidden');
    await unmount(root);
    expect(document.body.style.overflow).toBe('auto');
  });

  it('does nothing while inactive', async () => {
    document.body.style.overflow = 'auto';
    await mount(false);
    expect(document.body.style.overflow).toBe('auto');
  });
});
