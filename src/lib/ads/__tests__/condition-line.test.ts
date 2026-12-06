import { describe, it, expect } from 'vitest';
import { syncConditionLine } from '../condition-line';
import type { ResolvedAttribute } from '../category-attributes';

const condition: ResolvedAttribute = {
  key: 'kleidung_damen.condition_s', label: 'Zustand', type: 'select', required: false,
  options: [{ value: 'new', text: 'Neu' }, { value: 'like_new', text: 'Sehr Gut' }, { value: 'ok', text: 'Gut' }],
};

describe('syncConditionLine', () => {
  it('description and condition field agree: the Zustand line follows the field', () => {
    expect(syncConditionLine('Schönes Hemd.\nZustand: neuwertig\nPreis VB', [condition], { condition_s: 'ok' }))
      .toBe('Schönes Hemd.\nZustand: Gut\nPreis VB');
  });

  it.each([
    ['**Zustand:** sehr gut', '**Zustand:** Gut'],
    ['- Zustand: sehr gut erhalten', '- Zustand: Gut'],
    ['Zustand: neuwertig, nur einmal getragen', 'Zustand: Gut, nur einmal getragen'],
    ['Zustand: Gebraucht - kleine Kratzer am Rand, sonst top', 'Zustand: Gut - kleine Kratzer am Rand, sonst top'],
    ['Zustand: sehr gut (Akku 85 %)', 'Zustand: Gut (Akku 85 %)'],
    ['Zustand: Gut', 'Zustand: Gut'],
  ])('%s', (line, expected) => {
    expect(syncConditionLine(line, [condition], { condition_s: 'ok' })).toBe(expected);
  });

  it('leaves descriptions without a Zustand line, ads without a condition and unknown values alone', () => {
    expect(syncConditionLine('Das Hemd ist im Zustand neuwertig.', [condition], { condition_s: 'ok' })).toBe('Das Hemd ist im Zustand neuwertig.');
    expect(syncConditionLine('Zustand: neuwertig', [condition], {})).toBe('Zustand: neuwertig');
    expect(syncConditionLine('Zustand: neuwertig', [condition], { condition_s: 'weird' })).toBe('Zustand: neuwertig');
    expect(syncConditionLine('Zustand: neuwertig', [], { condition_s: 'ok' })).toBe('Zustand: neuwertig');
  });
});
