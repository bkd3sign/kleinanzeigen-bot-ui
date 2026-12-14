import { describe, it, expect } from 'vitest';
import { firstErrorPath, formErrorMessages } from '../form-errors';

describe('formErrorMessages', () => {
  it('prefixes the field name when the message does not name it', () => {
    expect(formErrorMessages({ price: { message: 'Ungültig' } })).toEqual(['Preis: Ungültig']);
  });

  it('shows the message alone when it already names the field', () => {
    expect(formErrorMessages({
      contact_street: { message: 'Straße und Hausnummer sind bei Immobilien Pflicht' },
      contact_zipcode: { message: 'PLZ ist bei Immobilien Pflicht' },
    })).toEqual(['Straße und Hausnummer sind bei Immobilien Pflicht', 'PLZ ist bei Immobilien Pflicht']);
  });

  it('skips fields without a message and falls back to the key for unknown fields', () => {
    expect(formErrorMessages({ title: undefined, price: {}, other: { message: 'Fehlt' } })).toEqual(['other: Fehlt']);
  });

  it('lists errors of nested fields such as the price reduction', () => {
    expect(formErrorMessages({
      auto_price_reduction: {
        amount: { message: 'Betrag ist erforderlich, wenn die Preisreduktion aktiv ist' },
        delay_days: { message: 'Ungültig' },
      },
    })).toEqual(['Betrag ist erforderlich, wenn die Preisreduktion aktiv ist', 'Verzögerung (Tage): Ungültig']);
  });

  it('never walks into the DOM reference react-hook-form attaches to an error', () => {
    const ref = { message: 'from the element', name: 'title' };
    expect(formErrorMessages({ title: { type: 'required', message: 'Fehlt', ref } as never })).toEqual(['Titel: Fehlt']);
  });

  it('lists a top-level field whose name matches an error key (type, root)', () => {
    expect(formErrorMessages({ type: { type: 'invalid_type', message: 'Angebot/Gesuch ist erforderlich' } } as never)).toEqual(['Angebot/Gesuch ist erforderlich']);
    expect(firstErrorPath({ type: { message: 'Angebot/Gesuch ist erforderlich' } })).toBe('type');
  });

  it('names an unlisted nested field by its top-level field', () => {
    expect(formErrorMessages({ special_attributes: { marke_s: { message: 'Zu lang' } } })).toEqual(['Merkmale: Zu lang']);
  });
});

describe('firstErrorPath', () => {
  it('returns the dotted path of the first nested error', () => {
    expect(firstErrorPath({ auto_price_reduction: { min_price: { message: 'Mindestpreis ist erforderlich' } } })).toBe('auto_price_reduction.min_price');
  });

  it('returns a top-level field as is and null without errors', () => {
    expect(firstErrorPath({ price: { message: 'Ungültig' } })).toBe('price');
    expect(firstErrorPath({})).toBeNull();
  });
});
