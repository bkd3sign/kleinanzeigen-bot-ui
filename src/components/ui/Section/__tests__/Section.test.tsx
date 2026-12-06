import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Section, SectionsControlContext, type SectionsCommand } from '../Section';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const header = () => host.querySelector('button') as HTMLButtonElement;
const body = () => host.querySelector('[id]') as HTMLElement;
const show = (node: React.ReactNode) => act(async () => { root.render(node); });

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('Section', () => {
  it('starts open and toggles itself when uncontrolled', async () => {
    await show(<Section title="A" variant="form">x</Section>);
    expect(header().getAttribute('aria-expanded')).toBe('true');
    expect(header().getAttribute('aria-controls')).toBe(body().id);
    await act(async () => { header().click(); });
    expect(header().getAttribute('aria-expanded')).toBe('false');
    expect(body().hasAttribute('inert')).toBe(true);
  });

  it('honours defaultCollapsed', async () => {
    await show(<Section title="A" defaultCollapsed>x</Section>);
    expect(header().getAttribute('aria-expanded')).toBe('false');
  });

  it('is driven by the caller when `open` is set', async () => {
    const onToggle = vi.fn();
    await show(<Section title="A" open={false} onToggle={onToggle}>x</Section>);
    expect(header().getAttribute('aria-expanded')).toBe('false');
    await act(async () => { header().click(); });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(header().getAttribute('aria-expanded')).toBe('false');
  });

  it('skips an empty meta pill in the form variant only', async () => {
    const spans = () => host.querySelectorAll('span').length;
    await show(<Section title="A" variant="form">x</Section>);
    const withoutMeta = spans();
    await show(<Section title="A" variant="form" meta="">x</Section>);
    expect(spans()).toBe(withoutMeta);
    await show(<Section title="A" meta="">x</Section>);
    expect(spans()).toBe(withoutMeta + 1);
    await show(<Section title="A" variant="form" meta="3 Parameter">x</Section>);
    expect(host.textContent).toContain('3 Parameter');
  });

  it('follows the open/close-all command and registers cards but not compact sections', async () => {
    const unregister = vi.fn();
    const register = vi.fn(() => unregister);
    const wrap = (command: SectionsCommand | null) => (
      <SectionsControlContext.Provider value={{ command, register }}>
        <Section title="Card">x</Section>
        <Section title="Inline" compact variant="form">y</Section>
      </SectionsControlContext.Provider>
    );
    await show(wrap(null));
    expect(register).toHaveBeenCalledTimes(1);
    await show(wrap({ open: false, seq: 1 }));
    const [card, inline] = Array.from(host.querySelectorAll('button'));
    expect(card.getAttribute('aria-expanded')).toBe('false');
    expect(inline.getAttribute('aria-expanded')).toBe('true');
  });
});
