// Datasets a view reads besides its own, by `<dataset>/<view>`. Pure constants: the server keys its cache with
// their revisions, the browser reloads the view when one of them changes.

export const EXTRA_READS: Readonly<Record<string, readonly string[]>> = {
  // `price_suggestion` of each ad entry comes from the price-suggestions dataset.
  'ad-stats/current': ['price-suggestions'],
  // Chains come from the repost events and the closed rounds, which are separate datasets.
  'ad-stats/chains': ['ad-stats-events', 'ad-rounds'],
};

/** The `[dataset, view]` pairs whose answer also depends on `dataset`. */
export function viewsReading(dataset: string): Array<[string, string]> {
  return Object.entries(EXTRA_READS)
    .filter(([, reads]) => reads.includes(dataset))
    .map(([key]) => key.split('/') as [string, string]);
}
