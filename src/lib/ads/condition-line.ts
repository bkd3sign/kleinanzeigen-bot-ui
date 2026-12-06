// One source for the condition: the „Zustand:“ line of a generated description says what the
// `condition_s` field holds. The AI wrote the line from the text („neuwertig“) while the fill chose
// the field by rule, so the stored ad used to contradict itself.

import { shortKey, type ResolvedAttribute } from './category-attributes';

// „Zustand: neuwertig, nur einmal getragen“ → the first clause after the colon is the condition; it also
// ends at a spaced hyphen or a bracket, so „Gebraucht - kleine Kratzer“ and „sehr gut (Akku 85 %)“ keep their remarks.
const CONDITION_LINE = /^([ \t]*(?:[-*•][ \t]+)?(?:\*\*|__)?Zustand(?:\*\*|__)?[ \t]*:(?:\*\*|__)?[ \t]*)(?:(?!\s+-\s)[^,.;–—(\n])*[^,.;–—(\s]/gim;

/**
 * Rewrite the condition named in the description's „Zustand:“ lines to the option text of
 * `condition_s`. Descriptions without such a line, and ads without a condition value, stay as they
 * are. Only for text the generator just wrote — never for a description the user wrote.
 */
export function syncConditionLine(description: string, attrs: ResolvedAttribute[], values: Record<string, string>): string {
  const value = values.condition_s;
  const text = attrs.find((a) => shortKey(a.key) === 'condition_s')?.options?.find((o) => o.value === value)?.text;
  return text ? description.replace(CONDITION_LINE, (_, prefix: string) => `${prefix}${text}`) : description;
}
