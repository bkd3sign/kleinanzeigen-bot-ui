import type { WidgetSize } from '@/lib/dashboard/widget-types';

export const SIZE_LABELS: Record<WidgetSize, string> = { s: 'S', m: 'M', l: 'L' };

/** Tooltip of a size button: how much of the board's width the widget takes. */
export const SIZE_HINTS: Record<WidgetSize, string> = { s: 'Ein Drittel der Breite', m: 'Halbe Breite', l: 'Volle Breite' };

/** Width of a size on the board, for the preview's size list. */
export const SIZE_WIDTHS: Record<WidgetSize, string> = { s: '⅓ Breite', m: '½ Breite', l: 'volle Breite' };

export const ALL_SIZES: readonly WidgetSize[] = ['s', 'm', 'l'];
