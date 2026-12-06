import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useForm, FormProvider } from 'react-hook-form';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';
import type { AdCreateInput } from '@/validation/schemas';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: async () => catalog }));
// The installed bot's commands: `fields` decides whether an unknown category offers the live load.
const bot = vi.hoisted(() => ({ commands: [] as string[] }));
vi.mock('@/hooks/useBotCommands', () => ({ useBotCommands: () => ({ supports: (c: string) => bot.commands.includes(c), hasFeature: () => false }) }));
vi.mock('@/hooks/useCategoryFields', () => ({ useCategoryFields: () => ({ entry: null, loadingStored: false, phase: 'idle', error: null, load: vi.fn() }) }));

import { CategoryAttributesPicker } from '../CategoryAttributesPicker';
import { Input } from '@/components/ui/Input/Input';
import { Select } from '@/components/ui/Select/Select';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

type Extra = { category?: string; notRecognized?: string[]; rejections?: { attribute: string; message: string }[]; markRequired?: boolean };

function Harness({ values, onChange, category = '161/279', notRecognized, rejections, markRequired }: { values: Record<string, string>; onChange: (v: Record<string, string>) => void } & Extra) {
  const methods = useForm<AdCreateInput>();
  return (
    <FormProvider {...methods}>
      <CategoryAttributesPicker category={category} values={values} onChange={onChange} notRecognized={notRecognized} rejections={rejections} markRequired={markRequired} />
    </FormProvider>
  );
}

const render = async (values: Record<string, string>, onChange = vi.fn(), extra: Extra = {}) => {
  await act(async () => { root.render(<Harness values={values} onChange={onChange} {...extra} />); });
  return onChange;
};

/** The dropdown field that offers the given option (the list is only in the DOM while open). */
const comboWith = (optionLabel: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find((b) => (b.dataset.optionLabels ?? '').split(' · ').includes(optionLabel))!;

const choose = async (fieldOption: string, optionLabel: string) => {
  await act(async () => { comboWith(fieldOption).click(); });
  const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === optionLabel)!;
  await act(async () => { (option as HTMLElement).click(); });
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

describe('CategoryAttributesPicker dependent values', () => {
  it('opening an ad with a non-fitting child value changes nothing', async () => {
    const onChange = await render({ art_s: 'atari', model_s: 'ps5_slim' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('changing the parent clears the invalid child', async () => {
    const onChange = await render({ art_s: 'atari', model_s: 'atari_2600' });
    await choose('PlayStation', 'PlayStation');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ art_s: 'playstation' });
  });
});

describe('CategoryAttributesPicker unrelated edits', () => {
  it('editing another field leaves a non-fitting child untouched', async () => {
    const onChange = await render({ art_s: 'nintendo', model_s: 'atari_2600' });
    await choose('Neu', 'Neu');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ art_s: 'nintendo', model_s: 'atari_2600', condition_s: 'new' });
  });
});

describe('CategoryAttributesPicker fixed and unrecognized fields', () => {
  const artSelect = () => comboWith('Apple');

  it('a field the category fixes is read-only', async () => {
    await render({ art_s: 'apple' }, vi.fn(), { category: '161/173/apple' });
    expect(artSelect().disabled).toBe(true);
    expect(host.textContent).not.toContain('Durch die Kategorie festgelegt');
  });

  it('a field the category fixes shows its option read-only even when nothing is stored, and opening changes nothing', async () => {
    const onChange = await render({}, vi.fn(), { category: '161/173/apple' });
    expect(artSelect().disabled).toBe(true);
    expect(artSelect().textContent).toContain('Apple');
    expect(host.textContent).not.toContain('Bitte wählen');
    expect(host.textContent).not.toContain('Durch die Kategorie festgelegt');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Entlaufen shows „Entlaufen“ disabled with the hint instead of „Bitte wählen“', async () => {
    const onChange = await render({}, vi.fn(), { category: '130/283/entlaufen' });
    expect(comboWith('Entlaufen').disabled).toBe(true);
    expect(comboWith('Entlaufen').textContent).toContain('Entlaufen');
    expect(host.textContent).not.toContain('Durch die Kategorie festgelegt');
    expect(host.textContent).not.toContain('Pflichtfeld');
    expect(onChange).not.toHaveBeenCalled();
  });

describe('CategoryAttributesPicker category without attributes', () => {
  it('has no free key/value editor in a known category and announces stored values', async () => {
    await render({ anything: 'goes' }, vi.fn(), { category: '297/298' });
    expect(host.textContent).not.toContain('Hinzufügen');
    expect(host.querySelector('input')).toBeNull();
    expect(host.textContent).toContain('wird beim Speichern entfernt');
  });

  it('keeps the free editor for a category the catalog does not know', async () => {
    bot.commands = [];
    await render({}, vi.fn(), { category: '999/999' });
    expect(host.textContent).toContain('Hinzufügen');
    expect(host.textContent).not.toContain('Merkmale von Kleinanzeigen laden');
  });

  it('offers the live load only for a category the catalog does not know, when the bot has `fields`', async () => {
    bot.commands = ['fields'];
    await render({}, vi.fn(), { category: '999/999' });
    expect(host.textContent).toContain('Merkmale von Kleinanzeigen laden');
    expect(host.textContent).toContain('Hinzufügen');
    await render({}, vi.fn(), { category: '161/409' });
    expect(host.textContent).not.toContain('Merkmale von Kleinanzeigen laden');
    bot.commands = [];
  });

  it('shows Garantie like any other checkbox', async () => {
    await render({}, vi.fn(), { category: '161/409' });
    expect(host.textContent).toContain('Verkäufergarantie');
  });
});

  it('a different stored value of an older ad stays editable', async () => {
    await render({ art_s: 'samsung_handy' }, vi.fn(), { category: '161/173/apple' });
    expect(artSelect().disabled).toBe(false);
  });

  it('a downloaded brand stored as option value is read-only too', async () => {
    await render({ marke_s: 'bmw', model_s: '3er' }, vi.fn(), { category: '210/216/bmw/3er' });
    expect(comboWith('BMW').disabled).toBe(true);
  });

  it('a required field the AI could not fill is marked until it has a value', async () => {
    await render({}, vi.fn(), { category: '161/279', notRecognized: ['art_s'] });
    expect(host.textContent).toContain('Nicht erkannt – bitte ausfüllen');
    await render({ art_s: 'nintendo' }, vi.fn(), { category: '161/279', notRecognized: ['art_s'] });
    expect(host.textContent).not.toContain('Nicht erkannt – bitte ausfüllen');
  });
});

describe('CategoryAttributesPicker outdated attributes and values', () => {
  it('keeps outdated attributes until saved: notice shown, onChange not called on mount', async () => {
    const onChange = await render({ condition_s: 'new', device_equipment_s: 'x' }, vi.fn(), { category: '161/278' });
    expect(onChange).not.toHaveBeenCalled();
    expect(host.textContent).toContain('gibt es in dieser Kategorie nicht mehr und wird beim Speichern entfernt.');
  });

  it('an older ad with an orphan attribute and an empty required field changes nothing on open', async () => {
    const onChange = await render({ device_equipment_s: 'x' }, vi.fn(), { category: '161/278' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('names a value the category no longer offers, in the field', async () => {
    await render({ condition_s: 'broken' }, vi.fn(), { category: '161/278' });
    expect(host.textContent).toContain('‚broken‘ wird nicht mehr angeboten.');
    expect(host.textContent).toContain('broken (nicht mehr angeboten)');
  });

  it('a brand stored as its option value shows as its display text, not as gone', async () => {
    await render({ marke_s: 'bmw', model_s: '3er' }, vi.fn(), { category: '210/216/bmw/3er' });
    const marke = comboWith('BMW');
    expect(marke.textContent).toBe('BMW');
    expect(host.textContent).not.toContain('bmw (nicht mehr angeboten)');
    expect(host.textContent).not.toContain('wird nicht mehr angeboten');
  });

  it('a category that needs one more level still announces its gone attributes', async () => {
    const onChange = await render({ art_s: 'nintendo', device_equipment_s: 'x' }, vi.fn(), { category: '161/279' });
    expect(onChange).not.toHaveBeenCalled();
    expect(host.textContent).toContain('gibt es in dieser Kategorie nicht mehr und wird beim Speichern entfernt.');
  });

  it('an existing incomplete ad marks its empty required field on open, without a change', async () => {
    const onChange = await render({ marke_s: 'bmw', model_s: '3er' }, vi.fn(), { category: '210/216/bmw/3er', markRequired: true });
    expect(host.textContent).toContain('Pflichtfeld – bitte ausfüllen');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a new ad does not mark required fields before a save attempt', async () => {
    await render({ marke_s: 'bmw', model_s: '3er' }, vi.fn(), { category: '210/216/bmw/3er' });
    expect(host.textContent).not.toContain('Pflichtfeld – bitte ausfüllen');
  });
});

describe('CategoryAttributesPicker native validation', () => {
  it('required attribute controls carry aria-required and no native required (the app validates, not the browser bubble)', async () => {
    await render({}, vi.fn(), { category: '161/279' });
    const art = comboWith('PlayStation');
    expect(art.getAttribute('aria-required')).toBe('true');
    expect(art.hasAttribute('required')).toBe(false);
    expect(host.querySelector('[required]')).toBeNull();
  });

  it('a required number attribute has no native required either', async () => {
    await render({}, vi.fn(), { category: '195/203' });
    expect(host.querySelector('[required]')).toBeNull();
    expect(host.querySelector('[aria-required="true"]')).not.toBeNull();
  });

  it('the shared Input and Select keep native required for plain required fields', async () => {
    await act(async () => {
      root.render(<><Input label="A" required /><Select label="B" required options={[{ value: '', label: '-' }]} /></>);
    });
    expect(host.querySelector('input')?.hasAttribute('required')).toBe(true);
    expect(host.querySelector('select')?.hasAttribute('required')).toBe(true);
  });
});

function Stateful({ category, onChange }: { category: string; onChange: (v: Record<string, string>) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  return <Harness values={values} category={category} onChange={(v) => { setValues(v); onChange(v); }} />;
}

describe('CategoryAttributesPicker number checks', () => {
  const type = async (label: string, text: string) => {
    const input = [...host.querySelectorAll('input')].find((i) => i.closest('div')?.parentElement?.textContent?.startsWith(label))!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('typed text that is no number shows the error and is kept so saving is blocked', async () => {
    const onChange = vi.fn();
    await act(async () => { root.render(<Stateful category="195/203" onChange={onChange} />); });
    await type('Wohnfläche', '65,5,5');
    expect(host.textContent).toContain('Das ist keine gültige Zahl');
    expect(onChange).toHaveBeenLastCalledWith({ qm_d: '65,5,5' });
  });

  it('an unusually high number gets a warning but is stored normalized', async () => {
    const onChange = vi.fn();
    await act(async () => { root.render(<Stateful category="195/203" onChange={onChange} />); });
    await type('Wohnfläche', '6500 m²');
    expect(host.textContent).toContain('Ungewöhnlich hoch für m²');
    expect(host.textContent).not.toContain('Das ist keine gültige Zahl');
    expect(onChange).toHaveBeenLastCalledWith({ qm_d: '6500' });
  });

  it('a rejection of Kleinanzeigen is shown as the error of its field', async () => {
    await render({}, vi.fn(), { category: '195/203', rejections: [{ attribute: 'qm', message: 'Bitte gib eine Zahl ein' }] });
    expect(host.textContent).toContain('Bitte gib eine Zahl ein');
  });

  it('rejections at the month and the year of a month-year field show at their own part', async () => {
    await render({}, vi.fn(), { category: '210/216', rejections: [{ attribute: 'ezm', message: 'Monat abgelehnt' }, { attribute: 'ez', message: 'Jahr abgelehnt' }] });
    expect(host.textContent).toContain('Monat abgelehnt');
    expect(host.textContent).toContain('Jahr abgelehnt');
  });
});
