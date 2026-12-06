import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ShowMoreButton, ShowMoreList } from '../ShowMoreList';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const numbers = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = () => host.querySelector<HTMLButtonElement>('button');
const rows = () => host.querySelectorAll('li').length;

async function show(items: number[], props: Partial<React.ComponentProps<typeof ShowMoreList<number>>> = {}) {
  await act(async () => {
    root.render(
      <ShowMoreList items={items} {...props}>
        {(visible, id) => <ul id={id}>{visible.map((n) => <li key={n}>{n}</li>)}</ul>}
      </ShowMoreList>,
    );
  });
}

describe('ShowMoreList', () => {
  it('shows everything without a control up to the initial count', async () => {
    await show(numbers(5));
    expect(rows()).toBe(5);
    expect(button()).toBeNull();
  });

  it('folds to 5 by default and offers „Alle N anzeigen“', async () => {
    await show(numbers(8));
    expect(rows()).toBe(5);
    expect(button()!.textContent).toBe('Alle 8 anzeigen');
    expect(button()!.getAttribute('aria-expanded')).toBe('false');
  });

  it('unfolds to all entries and folds back with „Weniger anzeigen“', async () => {
    await show(numbers(8));
    await click(button()!);
    expect(rows()).toBe(8);
    expect(button()!.textContent).toBe('Weniger anzeigen');
    expect(button()!.getAttribute('aria-expanded')).toBe('true');
    await click(button()!);
    expect(rows()).toBe(5);
  });

  it('points aria-controls at the id handed to the list', async () => {
    await show(numbers(7));
    const id = button()!.getAttribute('aria-controls')!;
    expect(id).toBeTruthy();
    expect(host.querySelector('ul')!.id).toBe(id);
  });

  it('honours a smaller initial count and custom labels', async () => {
    await show(numbers(7), { initial: 3, moreLabel: (hidden) => `+ ${hidden} weitere`, lessLabel: 'weniger' });
    expect(rows()).toBe(3);
    expect(button()!.textContent).toBe('+ 4 weitere');
    await click(button()!);
    expect(button()!.textContent).toBe('weniger');
  });

  it('renders the link control inline after the separator', async () => {
    await show(numbers(5), { initial: 2, control: 'link', separator: <span data-testid="sep">·</span> });
    expect(host.querySelector('[data-testid="sep"]')).not.toBeNull();
    expect(host.querySelector('.footer, [class*="footer"]')).toBeNull();
    expect(button()!.textContent).toBe('Alle 5 anzeigen');
  });

  it('ShowMoreButton without `expanded` carries no aria-expanded and reports clicks', async () => {
    const onClick = vi.fn();
    await act(async () => { root.render(<ShowMoreButton label="Mehr laden" onClick={onClick} />); });
    expect(button()!.hasAttribute('aria-expanded')).toBe(false);
    await click(button()!);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
