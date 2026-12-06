'use client';

import { memo, useRef, useState } from 'react';
import { Badge, Panel } from '@/components/ui';
import { isSameDay, PLAN_KINDS, type PlanDay } from '@/lib/dashboard/week-plan';
import { useScrollFade } from '@/hooks/useScrollFade';
import { formatDayMonth } from '@/lib/format-date';
import { PLAN_KIND_LABELS, WeekDayModal } from './WeekDayModal';
import styles from './WeekPlan.module.scss';

interface WeekPlanProps {
  plan: PlanDay[];
}

const DAY_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/** The next 7 days as day boxes: one chip per kind of event (reposts, price steps, end dates); a day with events opens them all in a dialog. */
export const WeekPlan = memo(function WeekPlan({ plan }: WeekPlanProps) {
  const bandRef = useRef<HTMLDivElement>(null);
  useScrollFade(bandRef);
  const [openDay, setOpenDay] = useState<PlanDay | null>(null);
  const today = new Date();

  return (
    <Panel title="Nächste 7 Tage" desc="Neueinstellungen, Preissenkungen und Ablaufdaten – ein Tag zeigt alle seine Anzeigen">
      <div ref={bandRef} className={`${styles.band} scrollRowX scrollFadeX`}>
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
          const className = `${styles.day} ${isToday ? styles.today : ''}`;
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
      </div>
      <WeekDayModal day={openDay} onClose={() => setOpenDay(null)} />
    </Panel>
  );
});
