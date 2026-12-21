// One placement rule for every popup that explains a value: chart cursor tooltips and the (i) bubble stay inside
// their box or the viewport, whatever the width.

/** Distance from the pointer line to a chart tooltip; the chart-tooltip mixin shifts the box by the same amount (--space-3). */
export const TOOLTIP_GAP = 12;
/** Room kept to the viewport edge (--space-2). */
export const TOOLTIP_MARGIN = 8;

export type TooltipSide = 'right' | 'left' | 'full';

/**
 * Side of the pointer line with room for the whole tooltip, else across the whole box. `x` is the value for `--tip-x`:
 * the pointer line itself (the mixin adds the gap), 0 when the tooltip spans the box.
 */
export function placeChartTooltip(pointX: number, tipWidth: number, boxWidth: number): { side: TooltipSide; x: number } {
  if (pointX + TOOLTIP_GAP + tipWidth <= boxWidth) return { side: 'right', x: pointX };
  if (pointX - TOOLTIP_GAP - tipWidth >= 0) return { side: 'left', x: pointX };
  return { side: 'full', x: 0 };
}

/**
 * Vertical placement of a chart tooltip wanted at `y` and about `tipHeight` tall: its top stays between the box's top
 * and bottom edge, and `maxHeight` (for `--tip-max-h`) makes a taller tooltip scroll instead of leaving the box.
 */
export function placeChartTooltipBox(y: number, tipHeight: number, boxHeight: number): { top: number; maxHeight: number } {
  const top = Math.max(0, Math.min(y, boxHeight - tipHeight));
  return { top, maxHeight: boxHeight - top };
}

interface Box { left: number; right: number; top: number; bottom: number }

/**
 * Correction for a bubble that is centred above its trigger: `dx` moves it back inside the viewport sideways;
 * `below` puts it under the trigger when it would leave the top edge and fits underneath.
 */
export function adjustBubble(bubble: Box, trigger: Box, viewport: { width: number; height: number }, gap = 6): { dx: number; below: boolean } {
  const dx = bubble.left < TOOLTIP_MARGIN
    ? TOOLTIP_MARGIN - bubble.left
    : bubble.right > viewport.width - TOOLTIP_MARGIN ? viewport.width - TOOLTIP_MARGIN - bubble.right : 0;
  const height = bubble.bottom - bubble.top;
  const below = bubble.top < TOOLTIP_MARGIN && trigger.bottom + gap + height <= viewport.height - TOOLTIP_MARGIN;
  return { dx, below };
}
