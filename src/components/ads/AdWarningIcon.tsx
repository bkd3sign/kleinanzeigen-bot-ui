'use client';

import { useRouter } from 'next/navigation';
import { Badge, UiIcon } from '@/components/ui';
import { adEditHref } from '@/lib/ads/links';

interface AdWarningIconProps {
  file: string;
  /** One line per reason (fee, catalog issues); nothing renders without lines. */
  lines: string[];
  /** On a photo (card): opaque badge. */
  opaque?: boolean;
}

/** Ad warning label („3 Hinweise“, fee and catalog issues); tooltip = the reasons, a click opens the ad (details are in the form). */
export function AdWarningIcon({ file, lines, opaque = false }: AdWarningIconProps) {
  const router = useRouter();
  if (lines.length === 0) return null;
  const open = (e: { stopPropagation: () => void }) => { e.stopPropagation(); router.push(adEditHref(file)); };
  return (
    <Badge variant="warning" opaque={opaque} title={lines.join('\n')} ariaLabel={lines.join('. ')} onClick={open}>
      <UiIcon name="warning" size="2xs" />
      {lines.length === 1 ? 'Hinweis' : `${lines.length} Hinweise`}
    </Badge>
  );
}
