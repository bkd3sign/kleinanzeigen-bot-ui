import { describe, it, expect } from 'vitest';
import { formErrorMessages } from '../form-errors';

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
});
