import type { AdListItem } from '../sdk';
import { adsSample } from '../sample/ads';

/** Running jobs the sample account shows. */
export const SAMPLE_ACTIVE_JOBS = 1;

/** Empty while the account has no ad and no job runs (a running job is real and must stay readable). */
export const SAMPLE = adsSample<{ ads: AdListItem[]; activeJobs: number }>(
  'Sobald du Anzeigen hast, zeigt die Karte hier laufende Jobs, ablaufende Anzeigen, Preissenkungen und Aufrufe.',
  ({ ads, activeJobs }) => ads.length === 0 && activeJobs === 0,
);
