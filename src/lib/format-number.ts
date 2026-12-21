/** German number formats shared by the dashboard, the price comparison and field counters. */

/** Whole euros: 1.234 € (rounded). */
export const formatEuro = (n: number): string => `${Math.round(n).toLocaleString('de-DE')} €`;

/** Integer with German thousands separator: 1.234. */
export const formatInt = (n: number): string => n.toLocaleString('de-DE');

/** Euros with thousands separator, not rounded: 1.234,5 € (ChoiceList price column). */
export const formatEuroExact = (n: number): string => `${n.toLocaleString('de-DE')} €`;

/** Euros with exactly two decimals: 1.234,50 €. */
export const formatEuro2 = (n: number): string => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Number with at most one decimal, no unit: 12,3 (rates per day). */
export const formatDecimal1 = (n: number): string => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });

/** Rating with exactly one decimal: 4,9 or 5,0 (never a bare 5). */
export const formatRating = (n: number): string => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Percent with at most one decimal: 87,5 %. */
export const formatPercent1 = (n: number): string => `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;

/** Whole percent with an explicit sign: +18 %, −6 %, 0 %. */
export const formatSignedPercent = (n: number): string => {
  const rounded = Math.round(n);
  return rounded === 0 ? '0 %' : `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toLocaleString('de-DE')} %`;
};

/** Euro-cent amount with a decimal POINT (not comma), decimals only when needed: 12 € / 12.50 € (chat ad price). */
export const formatEuroCents = (cents: number): string => `${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)} €`;

/** Short duration label for ms: one-decimal seconds below 10 s, whole seconds below 90 s, else minutes. */
export function formatDurationShort(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1).replace('.', ',')} s`;
  if (seconds < 90) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} Min`;
}
