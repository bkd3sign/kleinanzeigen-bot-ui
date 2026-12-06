/** German names of the ad form fields, as the validation toast calls them. */
export const FORM_FIELD_NAMES: Record<string, string> = {
  title: 'Titel', description: 'Beschreibung', category: 'Kategorie',
  price: 'Preis', price_type: 'Preistyp', shipping_type: 'Versandart', shipping_options: 'Paketgröße',
  shipping_costs: 'Versandkosten', republication_interval: 'Republication-Intervall', special_attributes: 'Merkmale',
  contact_name: 'Name', contact_zipcode: 'PLZ', contact_location: 'Ort', contact_street: 'Straße',
};

/**
 * One toast line per invalid field: „Feld: Meldung“, or just the message when it already names the
 * field („Straße und Hausnummer sind …“ needs no „Straße:“ in front).
 */
export function formErrorMessages(errors: Record<string, { message?: unknown } | undefined>): string[] {
  const lines: string[] = [];
  for (const [key, err] of Object.entries(errors)) {
    if (!err || typeof err.message !== 'string' || err.message === '') continue;
    const name = FORM_FIELD_NAMES[key] ?? key;
    lines.push(err.message.includes(name) ? err.message : `${name}: ${err.message}`);
  }
  return lines;
}
