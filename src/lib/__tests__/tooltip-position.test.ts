import { describe, it, expect } from 'vitest';
import { adjustBubble, placeChartTooltip, placeChartTooltipBox } from '../tooltip-position';

const PHONE = { width: 390, height: 780 };
const box = (left: number, width: number, top = 300, height = 60): { left: number; right: number; top: number; bottom: number } =>
  ({ left, right: left + width, top, bottom: top + height });

describe('placeChartTooltip on a 390 px chart', () => {
  it('opens right of a point near the left edge and left of a point near the right edge', () => {
    expect(placeChartTooltip(40, 150, 358)).toEqual({ side: 'right', x: 40 });
    expect(placeChartTooltip(330, 150, 358)).toEqual({ side: 'left', x: 330 });
  });

  it('spans the box when neither side has room, so it never runs past an edge', () => {
    expect(placeChartTooltip(180, 220, 358)).toEqual({ side: 'full', x: 0 });
  });

  it('keeps the tooltip inside for every point of the box', () => {
    for (let x = 0; x <= 358; x += 6) {
      const { side, x: at } = placeChartTooltip(x, 200, 358);
      const left = side === 'right' ? at + 12 : side === 'left' ? at - 12 - 200 : 0;
      const right = side === 'full' ? 358 : left + 200;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(358);
    }
  });
});

describe('placeChartTooltipBox', () => {
  it('keeps a tooltip near the bottom edge inside the box and one above the top at the top', () => {
    expect(placeChartTooltipBox(150, 80, 160)).toEqual({ top: 80, maxHeight: 80 });
    expect(placeChartTooltipBox(-20, 80, 160)).toEqual({ top: 0, maxHeight: 160 });
    expect(placeChartTooltipBox(40, 80, 160)).toEqual({ top: 40, maxHeight: 120 });
  });

  it('lets a tooltip taller than a 120 px chart scroll inside the box instead of running out of it', () => {
    const { top, maxHeight } = placeChartTooltipBox(12, 190, 120);
    expect(top).toBe(0);
    expect(top + maxHeight).toBeLessThanOrEqual(120);
  });
});

describe('adjustBubble at 390 px', () => {
  it('moves a bubble back from the left and right edge', () => {
    expect(adjustBubble(box(-30, 200), box(10, 14), PHONE).dx).toBe(38);
    expect(adjustBubble(box(240, 200), box(360, 14), PHONE).dx).toBe(-58);
    expect(adjustBubble(box(100, 200), box(190, 14), PHONE).dx).toBe(0);
  });

  it('goes below its trigger when it would leave the top edge, and stays above when there is no room below', () => {
    expect(adjustBubble(box(100, 200, -20), box(190, 14, 40, 14), PHONE).below).toBe(true);
    expect(adjustBubble(box(100, 200, -20, 900), box(190, 14, 40, 14), PHONE).below).toBe(false);
    expect(adjustBubble(box(100, 200), box(190, 14), PHONE).below).toBe(false);
  });
});
