'use client';

import { memo, useRef, useState, type ReactNode } from 'react';
import { Badge, Panel } from '@/components/ui';
import { formatDayMonth, isSameDay, PLAN_KINDS, useScrollFade, type PlanDay, type WidgetSize } from '../sdk';
import { PLAN_KIND_LABELS, WeekDayModal } from './WeekDayModal';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './WeekPlan.module.scss';

interface WeekPlanProps {
  plan: PlanDay[];
  /** Whether the account has any ad at all; without one the card draws a sample week. */
  hasAds?: boolean;
  size: WidgetSize;
}

/** Every size is one row of the seven days: S and M scroll with snap (about 2½ and 4 days in view), L shows all seven and scrolls only in a narrow cell. */
const LAYOUTS: Record<WidgetSize, { modifier: string; dayModifier: string; name: string }> = {
  s: { modifier: styles.bandSnap, dayModifier: styles.daySnap, name: 'row-snap' },
  m: { modifier: styles.bandSnap, dayModifier: `${styles.daySnap} ${styles.daySnapWide}`, name: 'row-snap-4' },
  l: { modifier: styles.bandGrid7, dayModifier: '', name: 'grid-7' },
};

const DAY_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/** The row of day boxes. It owns its scroll fade, so the fade follows the band when the card switches between sample and data. */
function DayBand({ className, layout, children }: { className: string; layout: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  return <div ref={ref} className={className} data-layout={layout}>{children}</div>;
}

/** The next 7 days as day boxes: one chip per kind of event (reposts, price steps, end dates); a day with events opens them all in a dialog. */
export const WeekPlan = memo(function WeekPlan({ plan: storedPlan, hasAds = true, size }: WeekPlanProps) {
  const [openDay, setOpenDay] = useState<PlanDay | null>(null);
  const { data: sample, panel } = useSampleOf(SAMPLE, hasAds, []);
  const plan = sample?.plan ?? storedPlan;
  const today = new Date();
  const layout = LAYOUTS[size];

  return (
    <Panel title="Nächste 7 Tage" desc="Neueinstellungen, Preissenkungen und Ablaufdaten – ein Tag zeigt alle seine Anzeigen" sample={panel}>
      <DayBand className={`${styles.band} ${layout.modifier} scrollRowX scrollFadeX`} layout={layout.name}>
        {plan.map((day) => {
          const isToday = isSameDay(day.date, today);
          const dateLabel = formatDayMonth(day.date);
          const content = (
            <>
              <span className={styles.dayHead}>
                <span className={styles.dayName}>{DAY_NAMES[day.date.getDay()]}</span>
                <span className={styles.dayDate}>{dateLabel}</span>
              </span>
              <span className={styles.chips}>
                {PLAN_KINDS.map((kind) => {
                  const count = day.items.filter((item) => item.kind === kind).length;
                  if (count === 0) return null;
                  const { label, variant } = PLAN_KIND_LABELS[kind];
                  return <Badge key={kind} variant={variant} wrap>{count > 1 ? `${count}× ${label}` : label}</Badge>;
                })}
              </span>
            </>
          );
          const className = `${styles.day} ${layout.dayModifier} ${isToday ? styles.today : ''}`;
          return day.items.length > 0 ? (
            <button
              key={day.date.toISOString()}
              type="button"
              className={`${className} ${styles.dayButton}`}
              onClick={() => setOpenDay(day)}
              aria-label={`${DAY_NAMES[day.date.getDay()]} ${dateLabel}: ${day.items.length} ${day.items.length === 1 ? 'Ereignis' : 'Ereignisse'} anzeigen`}
            >
              {content}
            </button>
          ) : (
            <div key={day.date.toISOString()} className={className}>{content}</div>
          );
        })}
      </DayBand>
      <WeekDayModal day={openDay} onClose={() => setOpenDay(null)} />
    </Panel>
  );
});
