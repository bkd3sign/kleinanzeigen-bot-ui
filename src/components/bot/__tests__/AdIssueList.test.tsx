import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AdIssueList } from '../AdIssueList';
import type { AdIssue } from '@/types/bot';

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

describe('AdIssueList', () => {
  it('renders two same-titled ads without a file as two rows and no duplicate-key warning', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cause = 'Steht nicht in deinem Kleinanzeigen-Konto – übersprungen, Datei unverändert';
    const issues: AdIssue[] = [
      { title: 'Stuhl', id: 11, area: 'account', cause },
      { title: 'Stuhl', id: 12, area: 'account', cause },
    ];
    await act(async () => { root.render(<AdIssueList issues={issues} jobId="j1" linkable />); });
    expect([...host.querySelectorAll('[title="Stuhl"]')]).toHaveLength(2);
    expect(error.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
    error.mockRestore();
  });
});
