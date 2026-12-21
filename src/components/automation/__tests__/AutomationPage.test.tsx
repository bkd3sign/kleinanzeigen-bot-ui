import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Schedule } from '@/types/bot';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  toast: vi.fn(),
  confirm: vi.fn(),
  del: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post, put: mocks.put, delete: mocks.del } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'user' } }) }));
vi.mock('@/hooks/usePublishQueue', () => ({ usePublishQueue: () => ({ data: undefined }) }));
vi.mock('@/hooks/useBotCommands', () => ({ useBotCommands: () => ({ supports: () => true, hasFeature: () => true, known: () => false }) }));
vi.mock('@/components/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useToast: () => ({ toast: mocks.toast }),
  showConfirm: mocks.confirm,
}));

import { AutomationPage } from '../AutomationPage';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

let root: Root;
let host: HTMLElement;

const schedule = (over: Partial<Schedule>): Schedule => ({ id: 'custom-1', name: 'Neue', command: 'publish --ads=new', cron: '0 6 * * *', enabled: true, created_by: 'u1', ...over });

async function render(list: Schedule[]): Promise<void> {
  mocks.get.mockResolvedValue({ schedules: list });
  await act(async () => { root.render(<AutomationPage />); });
}

const byLabel = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const click = (el: HTMLElement | null | undefined) => act(async () => { el?.click(); });
const openNewForm = () => click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Neuer Zeitplan')));
const maxInput = () => host.querySelector<HTMLInputElement>('input[placeholder="Unbegrenzt"]');
const createButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Zeitplan erstellen');

function type(input: HTMLInputElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function choose(select: HTMLSelectElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const commandSelect = () => [...host.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'update --ads=all'));

beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.post.mockResolvedValue(schedule({ id: 'custom-2', name: 'Neue (Kopie)', enabled: false }));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('new schedule form: max_ads', () => {
  it('shows the field for a publish command and sends the typed cap', async () => {
    await render([]);
    await openNewForm();
    expect(host.textContent).toContain('Max. Anzeigen pro Lauf');
    expect(host.textContent).not.toContain('Leer = unbegrenzt.');
    await type(maxInput()!, '5');
    await click(createButton());
    expect(mocks.post).toHaveBeenCalledWith('/api/schedules', expect.objectContaining({ command: 'publish --ads=new', max_ads: 5 }));
  });

  it('sends null while the field is empty', async () => {
    await render([]);
    await openNewForm();
    await click(createButton());
    expect(mocks.post).toHaveBeenCalledWith('/api/schedules', expect.objectContaining({ max_ads: null }));
  });

  it('hides the field for another command and does not send the typed value', async () => {
    await render([]);
    await openNewForm();
    await type(maxInput()!, '5');
    await choose(commandSelect()!, 'update --ads=all');
    expect(maxInput()).toBeNull();
    await click(createButton());
    expect(mocks.post).toHaveBeenCalledWith('/api/schedules', expect.objectContaining({ command: 'update --ads=all', max_ads: null }));
  });

  it.each(['0', '-1', '1.5'])('blocks saving the value "%s" with an error', async (value) => {
    await render([]);
    await openNewForm();
    await type(maxInput()!, value);
    expect(host.textContent).toContain('Bitte eine ganze Zahl von 1 bis 500 eingeben');
    expect(createButton()?.disabled).toBe(true);
    expect(mocks.post).not.toHaveBeenCalled();
  });
});

describe('schedule card', () => {
  it('shows the chip only when a cap is set', async () => {
    await render([schedule({ max_ads: 3 }), schedule({ id: 'custom-3', name: 'Ohne' })]);
    expect(host.textContent).toContain('max. 3 je Lauf');
    expect(host.textContent?.match(/je Lauf/g)).toHaveLength(1);
  });
});

describe('delete and standard schedules', () => {
  const edit = (id = 0) => click(host.querySelectorAll<HTMLElement>('[aria-label="Bearbeiten"]')[id]);
  const deleteButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Löschen');

  it('asks first with the schedule name and deletes nothing on cancel', async () => {
    await render([schedule({})]);
    mocks.confirm.mockResolvedValue(false);
    await edit();
    await click(deleteButton());
    expect(mocks.confirm).toHaveBeenCalledWith('Zeitplan löschen?', 'Zeitplan „Neue“ löschen?', 'Löschen', 'Abbrechen', undefined, 'dangerSolid');
    expect(mocks.del).not.toHaveBeenCalled();
  });

  it('deletes after the confirmation', async () => {
    await render([schedule({})]);
    mocks.confirm.mockResolvedValue(true);
    await edit();
    await click(deleteButton());
    expect(mocks.del).toHaveBeenCalledWith('/api/schedules', { id: 'custom-1' });
  });

  it('offers Löschen for an own schedule but not for a standard one', async () => {
    await render([schedule({ id: 'verify', command: 'verify --verbose', created_by: 'system', system: true }), schedule({ id: 'custom-9', name: 'Eigener' })]);
    await edit(0);
    expect(deleteButton()).toBeUndefined();
    await edit(0);
    await edit(1);
    expect(deleteButton()).toBeDefined();
  });

  it('toggling a standard schedule sends the plain enable request (the API forks it)', async () => {
    await render([schedule({ id: 'verify', command: 'verify --verbose', created_by: 'system', system: true, enabled: false })]);
    await click(host.querySelector<HTMLElement>('input[type="checkbox"]'));
    expect(mocks.put).toHaveBeenCalledWith('/api/schedules', { id: 'verify', enabled: true });
  });

  it('treats an owned schedule without a custom- id as deletable', async () => {
    mocks.confirm.mockResolvedValue(true);
    await render([schedule({ id: 'demo-publish-daily', name: 'Demo', system: false })]);
    await edit();
    await click(deleteButton());
    expect(mocks.del).toHaveBeenCalledWith('/api/schedules', { id: 'demo-publish-daily' });
  });

  it('names the returning default in the confirm text of a forked schedule only', async () => {
    mocks.confirm.mockResolvedValue(false);
    await render([schedule({ forked_from: 'verify' })]);
    await edit();
    await click(deleteButton());
    expect(mocks.confirm.mock.calls[0][1]).toBe('Zeitplan „Neue“ löschen? Der Standard-Zeitplan erscheint danach wieder.');
  });
});

describe('duplicate', () => {
  it('copies an own schedule disabled with the cap and opens the copy in the edit panel', async () => {
    await render([schedule({ max_ads: 3 })]);
    mocks.post.mockResolvedValue(schedule({ id: 'custom-2', name: 'Neue (Kopie)', enabled: false, max_ads: 3 }));
    mocks.get.mockResolvedValue({ schedules: [schedule({ max_ads: 3 }), schedule({ id: 'custom-2', name: 'Neue (Kopie)', enabled: false, max_ads: 3 })] });
    await click(byLabel('Duplizieren'));
    expect(mocks.post).toHaveBeenCalledWith('/api/schedules', { name: 'Neue (Kopie)', command: 'publish --ads=new', cron: '0 6 * * *', enabled: false, max_ads: 3 });
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Zeitplan dupliziert');
    expect(host.querySelector<HTMLInputElement>('input[value="Neue (Kopie)"]')).not.toBeNull();
    expect(maxInput()?.value).toBe('3');
  });

  it('unfolds the list when the copy lands beyond the fold, so its edit panel is visible', async () => {
    const defaults = ['a', 'b', 'c', 'd', 'e'].map((id) => schedule({ id: `sys-${id}`, name: `Standard ${id}`, command: 'verify --verbose', created_by: 'system', system: true }));
    await render(defaults);
    const copy = schedule({ id: 'custom-9', name: 'Standard a (Kopie)', enabled: false });
    mocks.post.mockResolvedValue(copy);
    mocks.get.mockResolvedValue({ schedules: [...defaults, copy] });
    await click(byLabel('Duplizieren'));
    expect(host.querySelector<HTMLInputElement>('input[value="Standard a (Kopie)"]')).not.toBeNull();
  });

  it('copies a system schedule without a cap as a plain request', async () => {
    await render([schedule({ id: 'verify', name: 'Anzeigen prüfen', command: 'verify --verbose', created_by: 'system', system: true })]);
    await click(byLabel('Duplizieren'));
    expect(mocks.post).toHaveBeenCalledWith('/api/schedules', { name: 'Anzeigen prüfen (Kopie)', command: 'verify --verbose', cron: '0 6 * * *', enabled: false });
  });

  it('shows an error toast and keeps the list when the copy fails', async () => {
    await render([schedule({})]);
    mocks.post.mockRejectedValue(new Error('Zu viele Zeitpläne'));
    await click(byLabel('Duplizieren'));
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Zu viele Zeitpläne');
    expect(byLabel('Duplizieren')?.hasAttribute('disabled')).toBe(false);
  });
});
