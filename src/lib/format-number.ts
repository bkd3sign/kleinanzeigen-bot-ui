/** German number formats shared by the dashboard, the price comparison and field counters. */

/** Whole euros: 1.234 € (rounded). */
export const formatEuro = (n: number): string => `${Math.round(n).toLocaleString('de-DE')} €`;

/** Integer with German thousands separator: 1.234. */
export const formatInt = (n: number): string => n.toLocaleString('de-DE');

/** Euros with thousands separator, not rounded: 1.234,5 € (ChoiceList price column). */
export const formatEuroExact = (n: number): string => `${n.toLocaleString('de-DE')} €`;

/** Euros with exactly two decimals: 1.234,50 €. */
export const formatEuro2 = (n: number): string => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Percent with at most one decimal: 87,5 %. */
export const formatPercent1 = (n: number): string => `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;

/** Euro-cent amount with a decimal POINT (not comma), decimals only when needed: 12 € / 12.50 € (chat ad price). */
export const formatEuroCents = (cents: number): string => `${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)} €`;
