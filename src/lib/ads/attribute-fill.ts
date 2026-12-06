// AI fill of a category's attributes: every field the title, description or photos support, the required ones always. One fill call
// (vision model with photos, text model without; temperature 0, JSON mode, only the listed keys, brand as free text matched locally),
// then a required-only call and the field's own „Sonstige“ option. All answers go through normalizeAttributes: only offered values survive.

import { aiChat, type AiCallConfig, type AiMessage } from '@/lib/ai/client';
import { parseAiObject } from '@/lib/ai/json';
import type { AiBudget } from '@/lib/ai/budget';
import type { AiFailureReason } from '@/lib/ai/messages';
import { usablePhotos } from '@/lib/ai/photos';
import {
  fallbackOption,
  matchBrand,
  normalizeAttributes,
  pinnedAttributes,
  storedOptionValue,
} from './attribute-answers';
import { INPUT_COMBOBOX_KEYS, shortKey, visibleAttributes, type ResolvedAttribute } from './category-attributes';

export interface FillInput {
  title: string;
  description?: string;
  /** The seller's own words (generator prompt). */
  userHint?: string;
  /** Photos as data URLs. */
  images?: string[];
  /** The request's shared AI time budget. */
  budget?: AiBudget;
}

export interface FillResult {
  /** Everything set: values given, fields fixed by the category, and what the AI filled. */
  values: Record<string, string>;
  /** Short keys of visible required fields still empty (AI failed or no fallback option); the form asks for them. */
  missingRequired: string[];
  error: AiFailureReason | null;
}

export const SYSTEM_FULL = 'Du bestimmst Merkmale von Artikeln für Kleinanzeigen.de, damit die Anzeige in möglichst vielen Suchfiltern '
  + 'erscheint. Antworte ausschließlich mit einem JSON-Objekt, das nur die aufgeführten Schlüssel enthält, und '
  + 'verwende nur die aufgeführten Werte. Fülle jedes Feld, das Titel, Beschreibung oder Fotos stützen (Farbe, '
  + 'Material, Größe, Art, sichtbare Ausstattung). Ja/Nein-Felder nur mit true, wenn erkennbar. Zahlen nur, wenn '
  + 'im Text genannt oder auf einem Foto lesbar. Zustand: „Neu“ nur wenn unbenutzt mit Etikett oder versiegelt; '
  + 'ausgepackt mit Originalverpackung und ohne Spuren → „Sehr Gut“; sonst „Gut“, auch wenn der Text „neuwertig“ '
  + 'sagt; deutliche Schäden → „In Ordnung“, defekt → „Defekt“.';

export const SYSTEM_REQUIRED = 'Das sind Pflichtfelder einer Anzeige auf Kleinanzeigen.de. Wähle für jedes den passendsten Wert, auch '
  + 'wenn du unsicher bist. Antworte ausschließlich mit einem JSON-Objekt mit genau diesen Schlüsseln.';

// Brand lists this long are not sent: the AI names the brand and matchBrand finds the option.
const FREE_BRAND_MIN_OPTIONS = 30;
const DESCRIPTION_CHARS = 400;
const HINT_CHARS = 200;
// Parent fields first, then the children their values reveal; deeper chains stop here.
const MAX_ROUNDS = 3;

function isFreeBrand(attr: ResolvedAttribute): boolean {
  return attr.type === 'select' && INPUT_COMBOBOX_KEYS.has(shortKey(attr.key)) && (attr.options?.length ?? 0) >= FREE_BRAND_MIN_OPTIONS;
}

function optionList(options: ResolvedAttribute['options']): string {
  return (options ?? []).map((o) => `${o.value}=${o.text}`).join(' | ');
}

/** Prompt lines of one field (two for a month-year pair); none when the catalog offers nothing to choose from. */
export function describeAttribute(attr: ResolvedAttribute, values: Record<string, string> = {}): string[] {
  const sk = shortKey(attr.key);
  if (attr.type === 'boolean') return [`${sk} (${attr.label}): true – nur wenn eindeutig vorhanden, sonst weglassen`];
  if (attr.type === 'number') {
    const kind = attr.numberKind === 'int' ? 'ganze Zahl' : 'Dezimalzahl';
    const unit = attr.unit ? `, Einheit ${attr.unit}` : '';
    return [`${sk} (${attr.label}, ${kind}${unit}): nur wenn im Text genannt`];
  }
  if (attr.type === 'month-year') {
    // Only the empty parts are asked for: a part already set is never overwritten.
    const [month, year] = [shortKey(attr.key), attr.yearKey ? shortKey(attr.yearKey) : null];
    const lines: string[] = [];
    if (!(month in values) && attr.options?.length) lines.push(`${month} (${attr.partLabels?.month ?? attr.label}): ${optionList(attr.options)}`);
    if (year && !(year in values)) {
      lines.push(attr.yearOptions?.length
        ? `${year} (${attr.partLabels?.year ?? attr.label}): ${optionList(attr.yearOptions)}`
        : `${year} (${attr.partLabels?.year ?? attr.label}, ganze Zahl, vierstellig): nur wenn im Text genannt`);
    }
    return lines;
  }
  if (isFreeBrand(attr)) return [`${sk} (${attr.label}): Markenname als freier Text, nur wenn genannt oder auf den Fotos lesbar`];
  return attr.options?.length ? [`${sk} (${attr.label}): ${optionList(attr.options)}`] : [];
}

function articleText(input: FillInput): string {
  const hint = input.userHint ? `Nutzerbeschreibung: ${input.userHint.slice(0, HINT_CHARS)}\n` : '';
  return `Artikel: ${input.title}\n${hint}Beschreibung: ${(input.description ?? '').slice(0, DESCRIPTION_CHARS)}`;
}

// A field is open while a part of it has no value.
function isOpen(attr: ResolvedAttribute, values: Record<string, string>): boolean {
  return !(shortKey(attr.key) in values) || (attr.yearKey !== undefined && !(shortKey(attr.yearKey) in values));
}

function emptyKeys(attr: ResolvedAttribute, values: Record<string, string>): string[] {
  return [attr.key, ...(attr.yearKey ? [attr.yearKey] : [])].map(shortKey).filter((k) => !(k in values));
}

/**
 * Fill the fields of a category the AI can tell from the article. `attrs` are the category's fields
 * (resolveAttributes), `seed` values already set (validated; never overwritten). Fields fixed by the
 * category are set from the catalog without asking.
 */
export async function fillAttributes(
  input: FillInput,
  attrs: ResolvedAttribute[],
  seed: Record<string, string>,
  cfg: AiCallConfig,
): Promise<FillResult> {
  const pinned = pinnedAttributes(attrs);
  let values: Record<string, string> = { ...seed, ...pinned };
  let error: AiFailureReason | null = null;
  // „empty“ (no content) is no provider trouble: the fields just stay empty.
  const failed = () => error !== null && error !== 'empty';

  const photos = usablePhotos(input.images);
  const usePhotos = photos.length > 0 && !!cfg.visionModel;
  const model = usePhotos && cfg.visionModel ? cfg.visionModel : cfg.model;

  const ask = async (batch: ResolvedAttribute[], system: string): Promise<void> => {
    const lines = batch.flatMap((a) => describeAttribute(a, values));
    if (lines.length === 0) return;
    const prompt = `${articleText(input)}\n\nFelder (Schlüssel (Bezeichnung): erlaubte Werte als wert=Anzeige):\n${lines.join('\n')}`;
    const content: AiMessage['content'] = usePhotos
      ? [{ type: 'text', text: prompt }, ...photos.map((url) => ({ type: 'image_url' as const, image_url: { url } }))]
      : prompt;
    const result = await aiChat(cfg, {
      model,
      budget: input.budget,
      temperature: 0,
      jsonMode: true,
      messages: [{ role: 'system', content: system }, { role: 'user', content }],
    });
    if (!result.ok) {
      error ??= result.reason;
      return;
    }
    const answers = parseAiObject(result.content);
    if (!answers) return;

    const listed = new Set(batch.flatMap((a) => emptyKeys(a, values)));
    const types = new Map(batch.map((a) => [shortKey(a.key), a]));
    for (const [key, raw] of Object.entries(answers)) {
      const attr = types.get(shortKey(key));
      if (attr && isFreeBrand(attr)) {
        const brand = typeof raw === 'string' ? matchBrand(raw, attr.options ?? [], attr.key) : null;
        if (brand === null) delete answers[key];
        else answers[key] = brand;
      }
    }
    const accepted = normalizeAttributes(answers, attrs, values, listed);
    for (const [key, value] of Object.entries(accepted)) {
      // A missing Ja/Nein field is simply absent; „false“ would mass-fill every checkbox.
      if (value === 'false' && types.get(key)?.type === 'boolean') continue;
      values = { ...values, [key]: value };
    }
  };

  const asked = new Set<string>();
  for (let round = 0; round < MAX_ROUNDS && !failed(); round++) {
    const batch = visibleAttributes(attrs, values).filter((a) => isOpen(a, values) && !asked.has(a.key));
    if (batch.length === 0) break;
    batch.forEach((a) => asked.add(a.key));
    await ask(batch, SYSTEM_FULL);
  }

  const requiredEmpty = () => visibleAttributes(attrs, values).filter((a) => a.required && a.type !== 'boolean' && isOpen(a, values));
  if (!failed()) {
    // Choosable required fields only: a number or a date is never guessed.
    const choosable = requiredEmpty().filter((a) => a.type === 'select');
    await ask(choosable, SYSTEM_REQUIRED);
  }
  if (!failed()) {
    for (const attr of requiredEmpty()) {
      const option = attr.type === 'select' ? fallbackOption(attr.options) : undefined;
      if (option) values = { ...values, [shortKey(attr.key)]: storedOptionValue(attr.key, option) };
    }
  }

  const missingRequired = requiredEmpty().flatMap((a) => emptyKeys(a, values));
  return { values, missingRequired, error };
}
