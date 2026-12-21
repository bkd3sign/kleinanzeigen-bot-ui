import type { StatsQuota } from '@/types/stats';
import { dataset } from '../dataset';

/** The account's quota usage as of the last sync; null before the first one. */
export const readQuota = (ws: string): StatsQuota | null => dataset<StatsQuota>('quota', ws).read();
