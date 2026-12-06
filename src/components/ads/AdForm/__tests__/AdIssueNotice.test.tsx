import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AdIssueNotice } from '../AdIssueNotice';
import type { AdIssueArea } from '@/types/bot';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no layout: the notice scrolls itself into view on mount.
Element.prototype.scrollIntoView = () => {};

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

async function render(area?: AdIssueArea) {
  await act(async () => { root.render(<AdIssueNotice jobId="j1" cause="Ursache" area={area} />); });
  return host.querySelector('[role]');
}

describe('AdIssueNotice', () => {
  it('keeps the publish rejection as a danger alert', async () => {
    const box = await render('category');
    expect(box?.getAttribute('role')).toBe('alert');
    expect(host.textContent).toContain('Beim letzten Veröffentlichen abgelehnt');
  });

  it('shows an ad that is not in the account as a status, not as a rejection', async () => {
    const box = await render('account');
    expect(box?.getAttribute('role')).toBe('status');
    expect(host.textContent).toContain('Nicht in deinem Kleinanzeigen-Konto');
    expect(host.textContent).not.toContain('abgelehnt');
  });

  it('shows a failed bot action under its own title', async () => {
    const box = await render('action');
    expect(box?.getAttribute('role')).toBe('status');
    expect(host.textContent).toContain('Beim letzten Bot-Lauf fehlgeschlagen');
  });

  it('titles an unconfirmed draft as a possible save, not as a rejected publish', async () => {
    await act(async () => { root.render(<AdIssueNotice jobId="j1" cause="Ursache" area="submitted" draft="uncertain" />); });
    expect(host.querySelector('[role]')?.getAttribute('role')).toBe('status');
    expect(host.textContent).toContain('Entwurf eventuell gespeichert');
    expect(host.textContent).not.toContain('abgelehnt');
  });

  it('titles a failed draft as not saved', async () => {
    await act(async () => { root.render(<AdIssueNotice jobId="j1" cause="Ursache" area="action" draft="failed" />); });
    expect(host.textContent).toContain('Entwurf nicht gespeichert');
  });

  it('words a draft rejected at the category as a draft, not as a publish', async () => {
    await act(async () => { root.render(<AdIssueNotice jobId="j1" cause="Kategorie gibt es nicht mehr" area="category" draft="failed" intro="Diese Kategorie gibt es bei Kleinanzeigen nicht mehr." resolved />); });
    expect(host.textContent).toContain('Entwurf nicht gespeichert');
    expect(host.textContent).toContain('Entwurf beim letzten Lauf abgelehnt (Job j1)');
    expect(host.textContent).toContain('beim nächsten Entwurf-Lauf wieder dabei');
    expect(host.textContent).not.toContain('Veröffentlichen');
  });
});
