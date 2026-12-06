import { Badge } from '@/components/ui';
import { kaDraftBadge } from '@/lib/ads/status';
import type { KaDraftMark } from '@/types/ad';

/** Badge for an ad that lies as a draft on Kleinanzeigen: short label with the day (list row, card and phone row). */
export function KaDraftBadge({ mark, opaque }: { mark: KaDraftMark; opaque?: boolean }) {
  const { label, title } = kaDraftBadge(mark);
  return <Badge opaque={opaque} variant="muted" title={title}>{label}</Badge>;
}
