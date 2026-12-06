import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ComboSelect, type ComboSelectProps } from '../ComboSelect';
import { filterOptions, hasMatches, isSearchable, placeList, SEARCH_THRESHOLD, typeAheadIndex } from '../combo-logic';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const empty = { value: '', label: 'Keine Angabe' };
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `v${i + 1}`, label: `Option ${i + 1}` }));
const long = [empty, ...many(SEARCH_THRESHOLD), { value: 'switch', label: 'Nintendo Switch' }, { value: 'ÄPFEL', label: 'Äpfel' }];
const short = [empty, { value: 'new', label: 'Neu' }, { value: 'ok', label: 'Gut' }];

let root: Root;
let host: HTMLElement;

function Harness(props: Partial<ComboSelectProps> & { onPick?: (v: string) => void }) {
  const { onPick, options = short, value: initial = '', ...rest } = props;
  const [value, setValue] = useState(initial);
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <ComboSelect label="Modell" options={options} value={value} onChange={(e) => { setValue(e.target.value); onPick?.(e.target.value); }} {...rest} />
    </form>
  );
}

const render = async (props: Parameters<typeof Harness>[0] = {}) => {
  await act(async () => { root.render(<Harness {...props} />); });
};
const trigger = () => host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
const search = () => document.querySelector<HTMLInputElement>('input[type="search"]');
const optionTexts = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const key = async (el: Element, k: string) => {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
};
const typeInto = async (input: HTMLInputElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('ComboSelect field', () => {
  it('shows the selected label and exposes combobox semantics', async () => {
    await render({ value: 'ok' });
    expect(trigger().textContent).toBe('Gut');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().getAttribute('aria-haspopup')).toBe('listbox');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('required star and aria-required, no native required', async () => {
    await render({ softRequired: true });
    expect(trigger().getAttribute('aria-required')).toBe('true');
    expect(host.querySelector('label')?.className).toMatch(/formLabelRequired/);
    expect(host.querySelector('[required]')).toBeNull();
    await render({ required: true });
    expect(trigger().getAttribute('aria-required')).toBe('true');
  });

  it('renders error and hint like Select', async () => {
    await render({ hint: 'Ein Hinweis' });
    expect(host.textContent).toContain('Ein Hinweis');
    await render({ hint: 'Ein Hinweis', error: 'Pflichtfeld' });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Pflichtfeld');
    expect(host.textContent).not.toContain('Ein Hinweis');
    expect(trigger().getAttribute('aria-invalid')).toBe('true');
  });

  it('a disabled field cannot be opened', async () => {
    await render({ disabled: true });
    expect(trigger().disabled).toBe(true);
    await click(trigger());
    await key(trigger(), 'ArrowDown');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });
});

describe('ComboSelect list', () => {
  it('opens a listbox with all options of a short list and no search field', async () => {
    await render({ value: 'new' });
    await click(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(trigger().getAttribute('aria-controls')).toBe(document.querySelector('[role="listbox"]')?.id);
    expect(optionTexts()).toEqual(['Keine Angabe', 'Neu', 'Gut']);
    expect(search()).toBeNull();
    const selected = [...document.querySelectorAll('[role="option"]')].filter((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected.map((o) => o.textContent)).toEqual(['Neu']);
  });

  it('a list of exactly the threshold has no search field, one more has', async () => {
    await render({ options: [empty, ...many(SEARCH_THRESHOLD)] });
    await click(trigger());
    expect(search()).toBeNull();
    await render({ options: [empty, ...many(SEARCH_THRESHOLD + 1)] });
    expect(search()).not.toBeNull();
  });

  it('choosing reports the value like a change event and closes, focus returns to the field', async () => {
    const onPick = vi.fn();
    await render({ onPick });
    await click(trigger());
    await click([...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === 'Gut')!);
    expect(onPick).toHaveBeenCalledExactlyOnceWith('ok');
    expect(trigger().textContent).toBe('Gut');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('ESC closes without choosing', async () => {
    const onPick = vi.fn();
    await render({ onPick });
    await click(trigger());
    await key(trigger(), 'Escape');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('a click outside closes', async () => {
    await render();
    await click(trigger());
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('keyboard: arrows move, Enter chooses', async () => {
    const onPick = vi.fn();
    await render({ onPick });
    await key(trigger(), 'ArrowDown');
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    await key(trigger(), 'ArrowDown');
    await key(trigger(), 'ArrowDown');
    await key(trigger(), 'Enter');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('ok');
  });

  it('keyboard: Home and End jump to the first and last option', async () => {
    const onPick = vi.fn();
    await render({ onPick, value: 'new' });
    await key(trigger(), 'ArrowDown');
    await key(trigger(), 'End');
    await key(trigger(), 'Enter');
    expect(onPick).toHaveBeenLastCalledWith('ok');
    await key(trigger(), 'ArrowDown');
    await key(trigger(), 'Home');
    await key(trigger(), 'Enter');
    expect(onPick).toHaveBeenLastCalledWith('');
  });

  it('typing a letter on a short list jumps to the matching option', async () => {
    const onPick = vi.fn();
    await render({ onPick });
    await key(trigger(), 'g');
    await key(trigger(), 'Enter');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('ok');
  });
});

describe('ComboSelect search', () => {
  it('filters by label, case-insensitive (de), and keeps the empty choice and the selection', async () => {
    await render({ options: long, value: 'v3' });
    await click(trigger());
    await typeInto(search()!, 'SWITCH');
    expect(optionTexts()).toEqual(['Keine Angabe', 'Option 3', 'Nintendo Switch']);
    await typeInto(search()!, 'äpf');
    expect(optionTexts()).toEqual(['Keine Angabe', 'Option 3', 'Äpfel']);
  });

  it('says „Keine Treffer“ when nothing matches, the empty choice stays', async () => {
    await render({ options: long });
    await click(trigger());
    await typeInto(search()!, 'zzz');
    expect(document.body.textContent).toContain('Keine Treffer');
    expect(optionTexts()).toEqual(['Keine Angabe']);
  });

  it('the search field gets focus; Enter chooses the first hit and never submits the form', async () => {
    const onSubmit = vi.fn();
    const onPick = vi.fn();
    await act(async () => {
      root.render(<form onSubmit={onSubmit}><Harness options={long} onPick={onPick} /></form>);
    });
    await click(trigger());
    expect(document.activeElement).toBe(search());
    await typeInto(search()!, 'switch');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => { search()!.dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onPick).toHaveBeenCalledExactlyOnceWith('switch');
  });

  it('typing on the closed trigger opens the list and starts the search', async () => {
    await render({ options: long });
    await key(trigger(), 's');
    expect(search()?.value).toBe('s');
    expect(optionTexts()).toContain('Nintendo Switch');
    expect(optionTexts()).not.toContain('Option 1');
  });

  it('ESC in the search field closes and refocuses the trigger', async () => {
    await render({ options: long });
    await click(trigger());
    await key(search()!, 'Escape');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
});

describe('combo logic', () => {
  it('isSearchable counts only real options', () => {
    expect(isSearchable([empty, ...many(SEARCH_THRESHOLD)])).toBe(false);
    expect(isSearchable([empty, ...many(SEARCH_THRESHOLD + 1)])).toBe(true);
    expect(isSearchable(many(SEARCH_THRESHOLD + 1))).toBe(true);
  });

  it('filterOptions returns everything for a blank query and trims', () => {
    expect(filterOptions(long, '  ', '')).toBe(long);
    expect(filterOptions(long, ' switch ', '').map((o) => o.value)).toEqual(['', 'switch']);
  });

  it('hasMatches ignores the empty choice', () => {
    expect(hasMatches(long, '')).toBe(true);
    expect(hasMatches(long, 'keine')).toBe(false);
  });

  it('typeAheadIndex wraps and skips the empty choice', () => {
    expect(typeAheadIndex(short, 'n', 0)).toBe(1);
    expect(typeAheadIndex(short, 'g', 1)).toBe(2);
    expect(typeAheadIndex(short, 'k', 0)).toBe(-1);
  });

  it('placeList opens below, flips above only when there is more room above', () => {
    const view = { top: 0, bottom: 800, height: 800 };
    const field = (top: number) => ({ left: 10, top, bottom: top + 36, width: 200 });
    expect(placeList(field(100), view)).toMatchObject({ top: 140, maxHeight: 320 });
    expect(placeList(field(700), view)).toMatchObject({ bottom: 104, maxHeight: 320 });
    expect(placeList(field(100), { ...view, bottom: 200 })).toMatchObject({ bottom: 704, maxHeight: 88 });
  });
});
