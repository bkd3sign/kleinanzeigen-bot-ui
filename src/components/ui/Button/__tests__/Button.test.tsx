import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Button } from '../Button';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const show = (node: React.ReactNode) => act(async () => { root.render(node); });
const link = () => host.querySelector('a') as HTMLAnchorElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('Button with href', () => {
  it('renders a real in-app link with the button look', async () => {
    await show(<Button variant="primary" href="/ads">Zu den Anzeigen</Button>);
    expect(host.querySelector('button')).toBeNull();
    expect(link().getAttribute('href')).toBe('/ads');
    expect(link().getAttribute('data-ui')).toBe('button');
    expect(link().hasAttribute('target')).toBe(false);
  });

  it('opens another site in a new tab without handing over the opener', async () => {
    await show(<Button href="https://example.invalid/x" external>Öffnen</Button>);
    expect(link().target).toBe('_blank');
    expect(link().rel).toBe('noopener noreferrer');
  });

  it('a busy link ignores the click and leaves the tab order', async () => {
    const onClick = vi.fn();
    await show(<Button href="/ads" loading onClick={onClick}>Weiter</Button>);
    expect(link().getAttribute('aria-disabled')).toBe('true');
    expect(link().tabIndex).toBe(-1);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => { link().dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });
});
