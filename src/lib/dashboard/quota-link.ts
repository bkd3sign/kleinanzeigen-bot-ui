/** Window event that asks the dashboard board to show the quota card (scroll to it, or offer to add it). */
export const QUOTA_LINK_EVENT = 'dashboard:quota';

/**
 * Click handler for links to `/dashboard#quota`. On the dashboard itself a hash-only link neither remounts the
 * board nor changes its data, so the board is told directly; from other pages the board reads the hash on mount.
 */
export function notifyQuotaLink(pathname: string | null): void {
  if (pathname === '/dashboard') window.dispatchEvent(new Event(QUOTA_LINK_EVENT));
}
