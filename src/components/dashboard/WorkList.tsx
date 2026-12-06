'use client';

import { memo, useMemo } from 'react';
import Link from 'next/link';
import type { AdListItem } from '@/types/ad';
import { Badge, EmptyState, IconTile, Panel, ShowMoreList, TextLink, UiIcon } from '@/components/ui';
import type { IconTileTone } from '@/components/ui';
import { useAdStats } from '@/hooks/useAdStats';
import { useResponderStatus } from '@/hooks/useMessages';
import { useSchedules } from '@/hooks/useSchedules';
import { adEditHref } from '@/lib/ads/links';
import { formatWeekdayDayMonthTime, localClock } from '@/lib/format-date';
import { PAUSE_REASON_LABEL } from '@/lib/messaging/responderBadge';
import { workItems, type WorkHint } from '@/lib/dashboard/work-items';
import styles from './WorkList.module.scss';

interface WorkListProps {
  ads: AdListItem[];
}

/** Hints named in a row before the "+ N more" count. */
const HINTS_SHOWN = 3;

const TILE_TONE: Record<WorkHint['variant'], IconTileTone> = {
  danger: 'danger',
  warning: 'warning',
  info: 'info',
  muted: 'muted',
  default: 'neutral',
  primary: 'accent',
  success: 'success',
  running: 'accent',
  reserved: 'neutral',
};


/** What needs doing today: one row per ad with its hints and the chip of the action that fixes the main one; a row opens the ad. */
export const WorkList = memo(function WorkList({ ads }: WorkListProps) {
  const { data: statsData } = useAdStats();
  const { data: responder } = useResponderStatus();
  const { data: scheduleData } = useSchedules();
  const items = useMemo(() => workItems(ads, statsData), [ads, statsData]);
  const pause = responder?.running ? responder.pause : null;

  const nextRun = useMemo(() => {
    const times = (scheduleData?.schedules ?? []).filter((s) => s.enabled && s.next_run).map((s) => new Date(s.next_run as string).getTime());
    return times.length > 0 ? Math.min(...times) : null;
  }, [scheduleData]);

  const tasks = items.length + (pause ? 1 : 0);

  return (
    <Panel
      id="work-list"
      title="Heute bearbeiten"
      desc="Was bei deinen Anzeigen als Nächstes zu tun ist"
      aside={tasks > 0 ? <Badge variant="warning">{tasks === 1 ? '1 Aufgabe' : `${tasks} Aufgaben`}</Badge> : <Badge variant="success" dot>Alles erledigt</Badge>}
      footer={
        nextRun !== null ? (
          <>
            <span>Nächste Automatisierung: {formatWeekdayDayMonthTime(nextRun)}</span>
            <TextLink href="/automation">Zeitpläne</TextLink>
          </>
        ) : undefined
      }
    >
      {tasks === 0 ? (
        <EmptyState title="Nichts zu tun" message="Keine Anzeige braucht gerade Aufmerksamkeit." />
      ) : (
        <>
          {pause && (
            <div className={styles.pause}>
              <Badge variant="danger">Auto-Antwort pausiert</Badge>
              <span>
                {PAUSE_REASON_LABEL[pause.reason]} (seit {localClock(pause.since)}) —{' '}
                <TextLink href="/messages">Nachrichten öffnen</TextLink>
              </span>
            </div>
          )}
          <ShowMoreList items={items}>
            {(shown, listId) => (
              <ul id={listId} className={styles.list}>
                {shown.map(({ ad, hints }) => {
                  const [main, ...others] = hints;
                  const named = hints.slice(0, HINTS_SHOWN).map((h) => h.label);
                  const rest = hints.length - named.length;
                  return (
                    <li key={ad.file}>
                      <Link href={adEditHref(ad.file)} className={styles.row} title={hints.map((h) => `${h.label}: ${h.detail}`).join('\n')}>
                        <IconTile size="sm" tone={TILE_TONE[main.variant]}>
                          <UiIcon name="warningShort" />
                        </IconTile>
                        <span className={styles.text}>
                          <span className={styles.title}>{ad.title || 'Ohne Titel'}</span>
                          <span className={styles.sub}>
                            {named.join(' · ')}
                            {rest > 0 && ` · +${rest} weitere`}
                          </span>
                        </span>
                        <Badge variant={main.variant} title={others.length > 0 ? undefined : main.detail}>{main.action}</Badge>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </ShowMoreList>
        </>
      )}
    </Panel>
  );
});
