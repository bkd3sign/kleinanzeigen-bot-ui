interface PriceHintLike {
  market_low?: number | null;
  market_high?: number | null;
  condition_note?: string;
}

/** One muted line under the price: the used-market range and the KI's note on the condition (empty without either). */
export function priceHintLine(hint: PriceHintLike | undefined): string {
  if (!hint) return '';
  const parts: string[] = [];
  if (hint.market_low != null && hint.market_high != null) parts.push(`Marktwert gebraucht ${hint.market_low}–${hint.market_high} €`);
  if (hint.condition_note) parts.push(hint.condition_note);
  return parts.join(' · ');
}
