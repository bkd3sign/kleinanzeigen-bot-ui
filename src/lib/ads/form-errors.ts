/** German names of the ad form fields, as the validation toast calls them (nested fields by dotted path). */
export const FORM_FIELD_NAMES: Record<string, string> = {
  type: 'Angebot/Gesuch', title: 'Titel', description: 'Beschreibung', category: 'Kategorie',
  price: 'Preis', price_type: 'Preistyp', shipping_type: 'Versandart', shipping_options: 'Paketgröße',
  shipping_costs: 'Versandkosten', republication_interval: 'Republication-Intervall', special_attributes: 'Merkmale',
  contact_name: 'Name', contact_zipcode: 'PLZ', contact_location: 'Ort', contact_street: 'Straße',
  'auto_price_reduction.amount': 'Betrag', 'auto_price_reduction.min_price': 'Mindestpreis',
  'auto_price_reduction.delay_reposts': 'Verzögerung (Reposts)', 'auto_price_reduction.delay_days': 'Verzögerung (Tage)',
};

type ErrorTree = Record<string, unknown>;
// Keys react-hook-form puts on an error itself; `ref` is the DOM element and must never be walked. On the top level they are
// form fields (the ad's `type`), so only `root` (form-wide errors) is skipped there.
const ERROR_OWN_KEYS: Record<string, true> = { message: true, type: true, types: true, ref: true, root: true };

/** Every error with a message as [dotted path, message], in field order; nested objects (price reduction) included. */
function collectErrors(errors: ErrorTree, prefix = ''): [string, string][] {
  const found: [string, string][] = [];
  for (const [key, err] of Object.entries(errors)) {
    if (!err || typeof err !== 'object' || (prefix ? ERROR_OWN_KEYS[key] : key === 'root')) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const { message } = err as { message?: unknown };
    if (typeof message === 'string' && message !== '') found.push([path, message]);
    else found.push(...collectErrors(err as ErrorTree, path));
  }
  return found;
}

/**
 * One toast line per invalid field: „Feld: Meldung“, or just the message when it already names the
 * field („Straße und Hausnummer sind …“ needs no „Straße:“ in front).
 */
export function formErrorMessages(errors: ErrorTree): string[] {
  return collectErrors(errors).map(([path, message]) => {
    const name = FORM_FIELD_NAMES[path] ?? FORM_FIELD_NAMES[path.split('.')[0]] ?? path;
    return message.includes(name) ? message : `${name}: ${message}`;
  });
}

/** Dotted path of the first invalid field (the input's `name`), or null without errors. */
export function firstErrorPath(errors: ErrorTree): string | null {
  return collectErrors(errors)[0]?.[0] ?? null;
}
