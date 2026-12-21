import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('@/components/admin/PublishQueuesOverview', () => ({ PublishQueuesOverview: () => <div data-testid="overview" /> }));

import { PublishLimitSection, type PublishLimitMeta, type StoredPublishLimit } from '../PublishLimitSection';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ON: StoredPublishLimit = { enabled: true, per_window: 10, window_hours: 3, scope: 'shared', resume_at_percent: 100, captcha_resume_hours: 6 };
const META: PublishLimitMeta = { accounts: 2, auto_restart: false, restart_delay: '6h' };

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

const render = async (value: StoredPublishLimit, meta = META, onChange = vi.fn(), saved: StoredPublishLimit = value) => {
  await act(async () => { root.render(<PublishLimitSection value={value} saved={saved} onChange={onChange} meta={meta} open onToggle={() => {}} />); });
  return onChange;
};
const toggle = () => document.querySelector<HTMLInputElement>('input[role="switch"]');
const labels = () => [...document.querySelectorAll('label')].map((l) => l.textContent ?? '');
const cooldown = () => [...document.querySelectorAll('select')].find((s) => s.closest('div')?.textContent?.includes('Nach Captcha automatisch fortsetzen'));

describe('PublishLimitSection', () => {
  it('shows only the switch while the protection is off, and the summary says „Aus“', async () => {
    await render({ ...ON, enabled: false });
    expect(toggle()?.checked).toBe(false);
    expect(document.querySelectorAll('select')).toHaveLength(0);
    expect(document.querySelector('[data-testid="overview"]')).toBeNull();
    expect(document.body.textContent).not.toContain('Aktuell:');
    expect(document.body.textContent).toContain('Aus');
  });

  it('turning the switch on reports the whole block with enabled', async () => {
    const onChange = await render({ ...ON, enabled: false });
    await act(async () => { toggle()?.click(); });
    expect(onChange).toHaveBeenCalledWith({ ...ON, enabled: true });
  });

  it('shows the controls and the cooldown with its four choices while on, and reports a change', async () => {
    const onChange = await render(ON);
    expect(labels().some((l) => l.includes('Veröffentlichungs-Schutz'))).toBe(true);
    const select = cooldown();
    expect(select).toBeDefined();
    expect([...select!.options].map((o) => o.textContent)).toEqual(['Nie – nur mit „Jetzt fortsetzen“', 'Nach 6 h', 'Nach 12 h', 'Nach 24 h']);
    expect(select!.value).toBe('6');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, '24');
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith({ ...ON, captcha_resume_hours: 24 });
    expect(document.querySelector('[data-testid="overview"]')).not.toBeNull();
  });

  it('warns about captcha.auto_restart only while on, and says what the bot then does', async () => {
    await render(ON, { ...META, auto_restart: true, restart_delay: '2h' });
    expect(document.body.textContent).toContain('startet denselben Befehl immer wieder');
    expect(document.body.textContent).toContain('`--ads=all`');
    await render({ ...ON, enabled: false }, { ...META, auto_restart: true });
    expect(document.body.textContent).not.toContain('captcha.auto_restart');
  });

  const selectOf = (label: string) => [...document.querySelectorAll('select')].find((s) => s.closest('div')?.textContent?.includes(label)) as HTMLSelectElement;
  const choose = (select: HTMLSelectElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

  it('„Kein Limit“ stores null, shows it selected and disables the Zeitfenster', async () => {
    const onChange = await render(ON);
    expect(selectOf('Anzeigen pro Zeitfenster').value).toBe('10');
    const windowSelect = () => [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent === '3 h'));
    expect(windowSelect()?.disabled).toBe(false);
    await choose(selectOf('Anzeigen pro Zeitfenster'), 'none');
    expect(onChange).toHaveBeenCalledWith({ ...ON, per_window: null });

    await render({ ...ON, per_window: null });
    expect(selectOf('Anzeigen pro Zeitfenster').value).toBe('none');
    expect(document.body.textContent).toContain('Kein Limit');
    expect(windowSelect()?.disabled).toBe(true);
  });

  it('reads the summary line per account, shared, with one account and without a limit', async () => {
    await render({ ...ON, scope: 'account' }, { ...META, accounts: 3 });
    expect(document.body.textContent).toContain('Aktuell: bis zu 10 Anzeigen alle 3 h pro Konto (30 insgesamt)');
    await render(ON, { ...META, accounts: 3 });
    expect(document.body.textContent).toContain('Aktuell: bis zu 10 Anzeigen alle 3 h, insgesamt (3 Konten)');
    await render(ON, { ...META, accounts: 1 });
    expect(document.body.textContent).toContain('Aktuell: bis zu 10 Anzeigen alle 3 h, insgesamt (1 Konto)');
    await render({ ...ON, per_window: null });
    expect(document.body.textContent).toContain('Aktuell: kein Limit · Kontingent-Bremse aktiv');
  });

  it('an unsaved draft shows itself as ungspeichert and keeps the saved state as „Aktuell“', async () => {
    await render({ ...ON, per_window: 20 }, META, vi.fn(), ON);
    expect(document.body.textContent).toContain('Ungespeichert: bis zu 20 Anzeigen alle 3 h, insgesamt (2 Konten)');
    expect(document.body.textContent).toContain('Aktuell (gespeichert): bis zu 10 Anzeigen alle 3 h, insgesamt (2 Konten)');
    expect(document.body.textContent).not.toContain('Ungespeichert: bis zu 10');
  });

  it('an unsaved draft marks the collapsed section meta', async () => {
    await render({ ...ON, per_window: 20 }, META, vi.fn(), ON);
    expect(document.body.textContent).toContain('20 pro 3 h · ungespeichert');
  });

  it('with one account shows two fields in the first row and no „Limit gilt für“', async () => {
    await render(ON, { ...META, accounts: 1 });
    expect(document.body.textContent).not.toContain('Limit gilt für');
    await render(ON, { ...META, accounts: 2 });
    expect(document.body.textContent).toContain('Limit gilt für');
  });

  it('summarizes the state in the collapsed section meta', async () => {
    await render(ON);
    expect(document.body.textContent).toContain('10 pro 3 h');
    await render({ ...ON, per_window: null });
    expect(document.body.textContent).toMatch(/Kein Limit/);
    expect(document.body.textContent).not.toContain('pro 3 h');
  });
});
