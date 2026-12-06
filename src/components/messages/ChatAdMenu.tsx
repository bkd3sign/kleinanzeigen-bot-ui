'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, DropdownMenu, UiIcon, type DropdownMenuItem } from '@/components/ui';
import { useAds } from '@/hooks/useAds';
import { useAdStats } from '@/hooks/useAdStats';
import { adEditHref } from '@/lib/ads/links';

const icon = (d: string) => <UiIcon paths={[d]} size={14} />;

/** ⋮ in the chat header: open the conversation's ad on Kleinanzeigen (link from the stats) or in the app's editor.
 *  Only entries with a known target show; no menu without any. */
export function ChatAdMenu({ adId }: { adId: string }) {
  const router = useRouter();
  const { data: ads } = useAds();
  const { data: stats } = useAdStats();
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);

  const kaUrl = stats?.ads?.[adId]?.url ?? null;
  const localAd = ads?.ads.find((a) => String(a.id) === adId);

  const items: DropdownMenuItem[] = [
    ...(localAd ? [{
      label: 'Anzeige bearbeiten',
      icon: icon('M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'),
      onClick: () => router.push(adEditHref(localAd.file)),
    }] : []),
    ...(kaUrl ? [{
      label: 'Anzeige ansehen',
      icon: icon('M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3'),
      onClick: () => { window.open(kaUrl, '_blank', 'noopener,noreferrer'); },
    }] : []),
  ];

  if (items.length === 0) return null;

  return (
    <>
      <Button
        ref={anchorRef}
        variant="ghost"
        size="iconSm"
        aria-label="Anzeige-Aktionen"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPos(pos ? null : { top: rect.bottom + 4, right: window.innerWidth - rect.right });
        }}
      >
        <UiIcon name="more" />
      </Button>
      {pos && <DropdownMenu items={items} pos={pos} anchorRef={anchorRef} onClose={() => setPos(null)} />}
    </>
  );
}
