/** One paid ad of the publish route's 409 `fee_required` (server answer, read by the publish flow). */
export interface FeeRequiredItem {
  file: string;
  title: string;
  /** „9,99 €“; null when Kleinanzeigen names no amount. */
  price: string | null;
  text: string;
}
