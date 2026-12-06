'use client';

import { Notice, TextLink } from '@/components/ui';
import { useRetainedOldAds } from '@/hooks/useAds';
import { KA_MY_ADS_URL } from '@/lib/ka/links';
import type { RetainedOldAdReminder } from '@/types/bot';

const oldAdLink = (item: RetainedOldAdReminder) => (item.old_url
  ? <TextLink href={item.old_url} external>Alte Anzeige ansehen ↗</TextLink>
  : <TextLink href={KA_MY_ADS_URL} external>Meine Anzeigen öffnen ↗</TextLink>);

/**
 * Reminder on the dashboard and the ads list: a republish kept the old copy online until the new ad was active, and the new one is
 * active now, so the old copy should go. Disappears once Kleinanzeigen no longer lists the old id; several ads share one notice.
 */
export function RetainedOldAdBanner({ className }: { className?: string }) {
  const reminders = useRetainedOldAds().data?.reminders ?? [];
  if (reminders.length === 0) return null;
  if (reminders.length === 1) {
    const [item] = reminders;
    return (
      <Notice tone="warning" compact className={className} title={`Alte Kopie von „${item.title}“ ist noch online`} actions={oldAdLink(item)}>
        Die neue Anzeige (ID {item.new_id}) ist inzwischen aktiv. Die alte (ID {item.old_id}) bitte bei Kleinanzeigen löschen.
      </Notice>
    );
  }
  return (
    <Notice
      tone="warning"
      compact
      className={className}
      title={`${reminders.length} alte Kopien sind noch online`}
      items={reminders.map((item) => (
        <>„{item.title}“: neue ID {item.new_id} ist aktiv, alte ID {item.old_id} bitte löschen · {oldAdLink(item)}</>
      ))}
    >
      Die neuen Anzeigen sind inzwischen aktiv. Die alten bitte bei Kleinanzeigen löschen.
    </Notice>
  );
}
