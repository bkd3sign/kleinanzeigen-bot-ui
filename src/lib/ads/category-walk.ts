// AI category choice, level by level (see category-steps.ts). With photos, one vision call writes a short article profile first; every
// level step is then a text-only call with title, description and that profile. Without photos the steps run on title and description alone.

import { aiChat, type AiCallConfig } from '@/lib/ai/client';
import type { AiBudget } from '@/lib/ai/budget';
import type { AiFailureReason } from '@/lib/ai/messages';
import { usablePhotos } from '@/lib/ai/photos';
import type { Catalog } from '@/types/catalog';
import {
  levelSegments,
  MAX_WALK_STEPS,
  leafIds,
  nextChoices,
  parseChoiceNumber,
} from './category-steps';

const DESCRIPTION_CHARS = 400;

const STEP_SYSTEM =
  'Du bist ein Kategorisierungsassistent für Kleinanzeigen.de. Wähle die passendste Option. ' +
  'Antworte NUR mit ihrer Nummer, ohne weiteren Text.';

const PROFILE_SYSTEM =
  'Du beschreibst Artikel für Kleinanzeigen.de. Antworte in höchstens drei kurzen Zeilen: was es ist, ' +
  'Marke, Modell/Typ und weitere Angaben, die für die Kategorie wichtig sind. Keine Vermutungen.';

export interface WalkInput {
  title: string;
  description?: string;
  /** Photos as data URLs. */
  images?: string[];
  /** The request's shared AI time budget. */
  budget?: AiBudget;
}

export interface WalkResult {
  category: string | null;
  source: 'ai' | null;
  /** Deepest level the walk got to: the chosen category on success, the last prefix on failure. */
  reachedPrefix: string | null;
  /** Why the AI could not answer (null when it answered, even wrongly). */
  error: AiFailureReason | null;

}

function articleText(input: WalkInput, profile: string): string {
  const text = `Artikel: "${input.title}"\nBeschreibung: "${(input.description ?? '').slice(0, DESCRIPTION_CHARS)}"`;
  return profile ? `${text}\nArtikelprofil aus den Fotos: ${profile}` : text;
}


export async function walkCategory(
  input: WalkInput,
  catalog: Catalog,
  cfg: AiCallConfig,
): Promise<WalkResult> {
  const categories = catalog.categories;
  const leaves = leafIds(categories);

  let reachedPrefix: string | null = null;
  let error: AiFailureReason | null = null;

  // The AI alone chooses: when it cannot, nothing is chosen (Kleinanzeigen's suggestions are chips, never applied).
  const finish = (category: string | null): WalkResult =>
    category
      ? { category, source: 'ai', reachedPrefix: category, error: null }
      : { category: null, source: null, reachedPrefix, error };

  let profile = '';
  let profileWritten = false;

  let within = '';
  let segments = levelSegments('');
  const path: string[] = [];
  for (let step = 0; step < MAX_WALK_STEPS; step++) {
    const choices = nextChoices(categories, leaves, within, segments);
    if (choices.length === 0) return finish(null);

    let pick = choices[0];
    if (choices.length > 1) {
      // The profile is written once, when the first list actually needs the AI.
      if (!profileWritten) {
        profileWritten = true;
        const photos = cfg.visionModel ? usablePhotos(input.images) : [];
        if (photos.length > 0 && cfg.visionModel) {
          const result = await aiChat(cfg, {
            model: cfg.visionModel,
            budget: input.budget,
            temperature: 0,
            messages: [
              { role: 'system', content: PROFILE_SYSTEM },
              {
                role: 'user',
                content: [
                  { type: 'text', text: articleText(input, '') },
                  ...photos.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
                ],
              },
            ],
          });
          if (result.ok) {
            profile = result.content.trim();
          } else if (result.reason === 'limit' || result.reason === 'auth') {
            error = result.reason;
            return finish(null);
          }
          // Other failures: the steps run on the text alone.
        }
      }
      const listing = choices.map((c, i) => `${i + 1}. ${c.label}`).join('\n');
      const where = path.length > 0 ? `\nBereits gewählt: ${path.join(' > ')}` : '';
      const text = `${articleText(input, profile)}${where}\n\nOptionen:\n${listing}`;

      let number: number | null = null;
      for (let attempt = 0; attempt < 2 && number === null; attempt++) {
        const result = await aiChat(cfg, {
          model: cfg.model,
          budget: input.budget,
          temperature: 0,
          messages: [
            { role: 'system', content: STEP_SYSTEM },
            {
              role: 'user',
              content: attempt === 0 ? text : `${text}\n\nAntworte nur mit einer Zahl von 1 bis ${choices.length}.`,
            },
          ],
        });
        if (result.ok) {
          number = parseChoiceNumber(result.content, choices.length);
        } else if (result.reason !== 'empty') {
          error = result.reason;
          return finish(null);
        }
      }
      if (number === null) return finish(null);
      pick = choices[number - 1];
    }

    reachedPrefix = pick.prefix;
    if (pick.leaf) return finish(pick.leaf);
    path.push(pick.label);
    within = pick.prefix;
    segments = levelSegments(within);
  }
  return finish(null);
}
