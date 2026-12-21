'use client';

import { memo, useMemo } from 'react';
import { Badge, EmptyState, IconTile, Panel, SampleLink as Link, ShowMoreList, TextLink, UiIcon } from '@/components/ui';
import type { IconTileTone } from '@/components/ui';
import {
  adEditHref, formatWeekdayDayMonthTime, localClock, PAUSE_REASON_LABEL, useData, useResponderStatus, useSchedules, workItems,
  type AdListItem, type CurrentStats, type WidgetSize, type WorkHint,
} from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './WorkList.module.scss';

interface WorkListProps {
  ads: AdListItem[];
  /** Whether the account has any ad at all (drafts and dead copies included); without one the card draws a sample. */
  hasAds?: boolean;
  size: WidgetSize;
}

/** Hints named in a row before the "+ N more" count. */
const HINTS_SHOWN = 3;

/** Tasks shown while the list is folded. */
const INITIAL_BY_SIZE: Record<WidgetSize, number> = { s: 3, m: 5, l: 10 };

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
export const WorkList = memo(function WorkList({ ads, hasAds = ads.length > 0, size }: WorkListProps) {
  const { data: statsData } = useData<CurrentStats>('ad-stats', 'current');
  const { data: responder } = useResponderStatus();
  const { data: scheduleData } = useSchedules();
  const stored = useMemo(() => workItems(ads, statsData), [ads, statsData]);
  const pause = responder?.running ? responder.pause : null;
  const { data: sample, panel } = useSampleOf(SAMPLE, { hasAds, paused: !!pause }, []);
  const items = useMemo(() => (sample ? workItems(sample.ads, sample.stats) : stored), [sample, stored]);

  const nextRun = useMemo(() => {
    const times = (scheduleData?.schedules ?? []).filter((s) => s.enabled && s.next_run).map((s) => new Date(s.next_run as string).getTime());
    return times.length > 0 ? Math.min(...times) : null;
  }, [scheduleData]);

  const tasks = items.length + (pause ? 1 : 0);

  return (
    <Panel
      title="Heute bearbeiten"
      desc="Was bei deinen Anzeigen als Nächstes zu tun ist"
      aside={panel ? undefined : tasks > 0 ? <Badge variant="warning">{tasks === 1 ? '1 Aufgabe' : `${tasks} Aufgaben`}</Badge> : <Badge variant="success" dot>Alles erledigt</Badge>}
      footer={
        nextRun !== null ? (
          <>
            <span>Nächste Automatisierung: {formatWeekdayDayMonthTime(nextRun)}</span>
            <TextLink href="/automation">Zeitpläne</TextLink>
          </>
        ) : undefined
      }
      sample={panel && { ...panel, liveFooter: true }}
    >
      {tasks === 0 && !panel && <EmptyState title="Nichts zu tun" message="Keine Anzeige braucht gerade Aufmerksamkeit." />}
      {pause && (
        <div className={styles.pause}>
          <Badge variant="danger">Auto-Antwort pausiert</Badge>
          <span>
            {PAUSE_REASON_LABEL[pause.reason]} (seit {localClock(pause.since)}) —{' '}
            <TextLink href="/messages">Nachrichten öffnen</TextLink>
          </span>
        </div>
      )}
      <ShowMoreList items={items} initial={INITIAL_BY_SIZE[size]}>
        {(shown, listId) => shown.length === 0 ? null : (
          <ul id={listId} className={size === 'l' ? `${styles.list} ${styles.listTwoColumns}` : styles.list}>
            {shown.map(({ ad, hints }) => {
              const [main, ...others] = hints;
              const named = hints.slice(0, HINTS_SHOWN).map((h) => (h.figure ? `${h.label}: ${h.figure}` : h.label));
              const rest = hints.length - named.length;
              return (
                <li key={ad.file}>
                  <Link href={adEditHref(ad.file)} className={size === 's' ? `${styles.row} ${styles.rowSmall}` : styles.row} title={hints.map((h) => `${h.label}: ${h.detail}`).join('\n')}>
                    <IconTile size="sm" tone={TILE_TONE[main.variant]}>
                      <UiIcon name="warningShort" />
                    </IconTile>
                    <span className={size === 's' ? `${styles.text} ${styles.textSmall}` : styles.text}>
                      <span className={styles.title}>{ad.title || 'Ohne Titel'}</span>
                      {size === 'l' ? (
                        <span className={styles.details}>
                          {hints.map((h) => <span key={h.label} className={styles.detail}>{h.label}: {h.detail}</span>)}
                        </span>
                      ) : size === 'm' && (
                        <span className={styles.sub}>
                          {named.join(' · ')}
                          {rest > 0 && ` · +${rest} weitere`}
                        </span>
                      )}
                    </span>
                    <Badge variant={main.variant} title={others.length > 0 ? undefined : main.detail}>{main.action}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </ShowMoreList>
    </Panel>
  );
});
