import type { QuotaStage } from '@/lib/ads/quota-view';

export type QuotaTone = 'accent' | 'blue' | 'purple' | 'yellow' | 'orange' | 'red';

const PART_TONES: readonly QuotaTone[] = ['accent', 'blue', 'purple'];
const STAGE_TONES: Record<Exclude<QuotaStage, 'ok'>, QuotaTone> = { hint: 'yellow', warn: 'orange', full: 'red' };

/**
 * Colour of the part at `index` in a quota bucket: each part keeps its own colour while the quota is fine; from the first
 * warning on every part takes the stage colour, as the quota bar does. The bar and the gauge of the dashboard share it.
 */
export function quotaTone(index: number, stage: QuotaStage): QuotaTone {
  return stage === 'ok' ? PART_TONES[index % PART_TONES.length] : STAGE_TONES[stage];
}
