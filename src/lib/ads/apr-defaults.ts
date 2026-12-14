// Check of the price-reduction defaults on the settings page: the same rule the ad form applies to an ad.

interface AprDefaultsInput {
  enabled: boolean;
  /** Raw input text; empty means not set. */
  amount: string;
  /** Raw input text; empty means not set. */
  minPrice: string;
}

/** German error message for incomplete price-reduction defaults, or null when they can be saved. */
export function aprDefaultsError({ enabled, amount, minPrice }: AprDefaultsInput): string | null {
  if (!enabled) return null;
  if (amount.trim() === '') return 'Betrag ist erforderlich, wenn die Preisreduktion aktiv ist';
  if (minPrice.trim() === '') return 'Mindestpreis ist erforderlich, wenn die Preisreduktion aktiv ist';
  return null;
}
