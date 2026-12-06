import { describe, expect, it } from 'vitest';
import type { FeeNotice } from '@/lib/ads/fee-rules';
import { adWarningLines, feeBotCannotPay, feeFooterLine, feeFormState, feeHeadline, feeLine, feeSourceLine, showsFeeNotice, type FeeFormInput } from '@/lib/ads/ad-warnings';

const notice = (over: Partial<FeeNotice> = {}): FeeNotice => ({ reason: 'price', price: '9,99 €', text: 'x', source: 'ka', approximate: false, ...over });

describe('adWarningLines', () => {
  it('is empty without fee and issues', () => {
    expect(adWarningLines(null, [])).toEqual([]);
    expect(adWarningLines(undefined, undefined)).toEqual([]);
  });

  it('lists the fee first, then one line per issue', () => {
    expect(adWarningLines(notice(), [{ kind: 'category-missing' }, { kind: 'required-missing', key: 'k', label: 'Marke' }])).toEqual([
      'Kostet bei Kleinanzeigen 9,99 €',
      'Kategorie gibt es nicht mehr – bitte neu wählen',
      'Pflichtfeld ‚Marke‘ fehlt',
    ]);
  });

  it('lists issues alone and drops duplicate lines', () => {
    expect(adWarningLines(null, [{ kind: 'category-missing' }, { kind: 'category-missing' }])).toEqual(['Kategorie gibt es nicht mehr – bitte neu wählen']);
  });
});

describe('fee texts', () => {
  it('names the price or says „Geld“', () => {
    expect(feeLine(notice())).toBe('Kostet bei Kleinanzeigen 9,99 €');
    expect(feeLine(notice({ price: null }))).toBe('Kostet bei Kleinanzeigen Geld');
    expect(feeHeadline(notice())).toBe('Diese Anzeige kostet bei Kleinanzeigen 9,99 €');
    expect(feeHeadline(notice({ price: null }))).toBe('Diese Anzeige kostet bei Kleinanzeigen Geld');
    expect(feeFooterLine(notice())).toBe('Kostet bei Kleinanzeigen 9,99 € – der Bot kann nicht bezahlen.');
    expect(feeFooterLine(notice({ price: null }))).toBe('Kostet bei Kleinanzeigen Geld – der Bot kann nicht bezahlen.');
  });

  it('uses the category-change headline', () => {
    expect(feeHeadline(notice(), true)).toBe('Kategoriewechsel: kostet bei Kleinanzeigen 9,99 €');
    expect(feeHeadline(notice({ price: null }), true)).toBe('Kategoriewechsel: kostet bei Kleinanzeigen Geld');
  });

  it('names the source', () => {
    expect(feeSourceLine(notice())).toBe('Antwort von Kleinanzeigen');
    expect(feeSourceLine(notice({ source: 'help' }))).toBe('Laut Kleinanzeigen-Hilfe');
    expect(feeSourceLine(notice({ source: 'catalog' }))).toBe('Laut Kleinanzeigen');
    expect(feeSourceLine(notice({ source: 'catalog', approximate: true }))).toBe('Laut Kleinanzeigen, geschätzt aus deinen Anzeigen');
  });

  it('shows every notice but a full quota', () => {
    expect(showsFeeNotice(notice())).toBe(true);
    expect(showsFeeNotice(notice({ reason: 'quota-full' }))).toBe(false);
    expect(showsFeeNotice(null)).toBe(false);
  });
});

describe('feeBotCannotPay', () => {
  it('says „Veröffentlichen“, and for a category change of an online ad „Aktualisieren oder Veröffentlichen“', () => {
    expect(feeBotCannotPay()).toBe('Der Bot kann nicht bezahlen – beim Veröffentlichen würde sie scheitern. Speichern geht trotzdem.');
    expect(feeBotCannotPay(true)).toBe('Der Bot kann nicht bezahlen – beim Aktualisieren oder Veröffentlichen würde sie scheitern. Speichern geht trotzdem.');
  });
});

describe('feeFormState: what the ad form shows about fees', () => {
  const base: FeeFormInput = {
    enabled: true, isPublished: false, category: '210/216', savedCategory: '', adFile: 'ads/a.yaml', answer: notice(), targets: [],
  };

  it('a new ad shows the notice and the footer', () => {
    expect(feeFormState(base)).toEqual({ notice: notice(), footer: notice(), categoryChange: false });
  });

  it('shows nothing without an answer, for a free ad, and for a full goods quota (the quota hint covers it)', () => {
    expect(feeFormState({ ...base, answer: null })).toEqual({ notice: null, footer: null, categoryChange: false });
    expect(feeFormState({ ...base, answer: notice({ reason: 'quota-full' }) })).toMatchObject({ notice: null, footer: null });
  });

  it('a template (no publish buttons) shows nothing, whatever the answer', () => {
    expect(feeFormState({ ...base, enabled: false, isPublished: true, category: 'x', savedCategory: 'y', targets: ['ads/a.yaml'] }))
      .toEqual({ notice: null, footer: null, categoryChange: false });
  });

  describe('an online ad', () => {
    const online = { ...base, isPublished: true, savedCategory: '210/216' };

    it('has no top notice while it stays online, but the footer line: „Erneut veröffentlichen“ always posts anew', () => {
      expect(feeFormState(online)).toEqual({ notice: null, footer: notice(), categoryChange: false });
    });

    it('gets the top notice when a publish would post it anew (due or not online): the typed values count, not the saved ones', () => {
      // the saved version has no notice of its own (it is not in `GET /api/ads/fees` notices), but it is a target
      expect(feeFormState({ ...online, targets: ['ads/other.yaml', 'ads/a.yaml'] })).toEqual({ notice: notice(), footer: notice(), categoryChange: false });
      expect(feeFormState({ ...online, targets: ['ads/other.yaml'] }).notice).toBeNull();
    });

    it('gets the top notice with the category-change wording when moved to another category', () => {
      expect(feeFormState({ ...online, category: '210/217' })).toEqual({ notice: notice(), footer: notice(), categoryChange: true });
    });

    it('an online ad without a file name is never a target', () => {
      expect(feeFormState({ ...online, adFile: undefined, targets: [''] }).notice).toBeNull();
    });
  });
});
