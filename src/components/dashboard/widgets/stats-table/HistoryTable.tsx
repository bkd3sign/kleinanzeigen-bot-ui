'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Table, Td, Th, Tr, UiIcon } from '@/components/ui';
import { formatDay, formatDayMonth, localDate, useVisibleWidth } from '../sdk';
import styles from './StatsSection.module.scss';

// What an opened row shows: the round table and the day list are two instances of the same table, inside one block
// that is as wide as the visible part of the (sideways scrolling) ad table and stays in place when it scrolls.

/** The block of an opened row, pinned to the visible width of the ad table. */
export function DetailPanel({ children }: { children: ReactNode }) {
  const [ref, width] = useVisibleWidth<HTMLDivElement>();
  return (
    <div ref={ref} className={styles.detailPanel} style={width === null ? undefined : { '--detail-width': `${width}px` } as CSSProperties}>
      {children}
    </div>
  );
}

/** A text with a short form that a narrow cell shows instead (the widget cell is a size container). */
export function Dual({ long, short }: { long: string; short: string }) {
  return (
    <>
      <span className={styles.dualLong}>{long}</span>
      <span className={styles.dualShort}>{short}</span>
    </>
  );
}

/** The figure heads of both tables. */
export const FIGURE_HEADS = ['Nachr.', <Dual key="views" long="Aufrufe" short="Aufr." />, <Dual key="watchlist" long="Merkliste" short="Merk." />] as const;

interface HistoryTableProps {
  /** Which of the opened row's two tables this is. */
  kind: 'rounds' | 'days';
  head: ReactNode;
  children: ReactNode;
}

/**
 * The table shell: a first column and the three figures, with the one column layout both tables of an opened row share
 * (fixed widths on the head cells; a colgroup would be hidden on phones) so their columns sit exactly above each other.
 * The day list scrolls inside its own height; the round table never does.
 */
export function HistoryTable({ kind, head, children }: HistoryTableProps) {
  return (
    <div className={`${styles.historyScroll} ${kind === 'rounds' ? styles.historyFull : ''}`}>
      <Table className={styles.historyTable} data-history={kind}>
        <thead>{head}</thead>
        <tbody>{children}</tbody>
      </Table>
    </div>
  );
}

interface RowProps {
  first: ReactNode;
  /** The three figure cells in the order Nachr., Aufrufe, Merkliste. */
  figures: readonly [ReactNode, ReactNode, ReactNode];
  strong?: boolean;
}

export function HistoryHeadRow({ first, figures }: RowProps) {
  return (
    <tr>
      <Th>{first}</Th>
      {figures.map((label, i) => <Th key={i} align="center">{label}</Th>)}
    </tr>
  );
}

export function HistoryBodyRow({ first, figures, strong = false }: RowProps) {
  return (
    <Tr>
      <Td strong={strong}>{first}</Td>
      {figures.map((value, i) => <Td key={i} align="center" strong={strong}>{value}</Td>)}
    </Tr>
  );
}

/** A full-width line inside the day list at the day an ad was published again; the counters start at 0 after it. */
export function RepostRow({ date }: { date: string }) {
  return (
    <Tr plain className={styles.repostRow} data-testid="repost-separator">
      <Td colSpan={4}>
        <span className={styles.repostText}>
          <UiIcon name="refresh" size={null} className={styles.repostIcon} />
          <span className={styles.repostWide}>{formatDay(date)} · neu eingestellt – Zähler beginnen wieder bei 0</span>
          <span className={styles.repostNarrow}>{formatDayMonth(localDate(date))} · neu eingestellt</span>
        </span>
      </Td>
    </Tr>
  );
}
