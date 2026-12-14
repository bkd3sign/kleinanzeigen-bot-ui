'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  HTMLAttributes,
  ReactNode,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from 'react';
import styles from './DataTable.module.scss';

type Align = 'start' | 'center' | 'end';
type Sticky = 'start' | 'end';

const ALIGN_CLASS: Record<Align, string | undefined> = {
  start: undefined,
  center: styles.alignCenter,
  end: styles.alignEnd,
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

interface TableCardProps {
  children: ReactNode;
  /** Layout only (margins, grid placement). */
  className?: string;
  /** Table sits inside another card: outline only, no fill or shadow. */
  bare?: boolean;
}

interface Shadows { left: number | null; right: number | null }

/** Width of the sticky head cell on one side, 0 when that side has none (or it does not stick here). */
function stickyWidth(scroller: HTMLElement, side: 'start' | 'end'): number {
  const th = scroller.querySelector<HTMLElement>(`thead th.${side === 'start' ? styles.stickyStart : styles.stickyEnd}`);
  return th && getComputedStyle(th).position === 'sticky' ? th.getBoundingClientRect().width : 0;
}

/** Card with a horizontally scrolling body: the container of every table. While content is hidden to a side,
 *  a soft shadow sits on that side, next to the sticky column (title / action column) if there is one. */
export function TableCard({ children, className, bare }: TableCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [shadows, setShadows] = useState<Shadows>({ left: null, right: null });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const hiddenLeft = el.scrollLeft > 0;
    const hiddenRight = el.scrollLeft < el.scrollWidth - el.clientWidth - 1;
    setShadows({
      left: hiddenLeft ? stickyWidth(el, 'start') : null,
      right: hiddenRight ? stickyWidth(el, 'end') : null,
    });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [update]);

  return (
    <div className={cx(styles.card, bare && styles.cardBare, className)}>
      <div ref={ref} className={styles.scroll} onScroll={update}>
        {children}
      </div>
      {shadows.left !== null && <div className={styles.shadowLeft} style={{ '--shadow-offset': `${shadows.left}px` } as CSSProperties} aria-hidden="true" />}
      {shadows.right !== null && <div className={styles.shadowRight} style={{ '--shadow-offset': `${shadows.right}px` } as CSSProperties} aria-hidden="true" />}
    </div>
  );
}

/**
 * The table element; `className` may only set layout (table-layout, min-width, column widths).
 * `compact` tightens the cell padding from 768px up, for tables with many columns in a narrow card.
 */
export function Table({ className, compact, ...rest }: TableHTMLAttributes<HTMLTableElement> & { compact?: boolean }) {
  return <table className={cx(styles.table, compact && styles.compact, className)} {...rest} />;
}

interface ThProps extends Omit<ThHTMLAttributes<HTMLTableCellElement>, 'align' | 'onClick'> {
  /** Makes the head clickable and sortable-styled; pair with `useSort`. */
  onSort?: () => void;
  sortIcon?: ReactNode;
  /** Action column head: fixed width, centred. */
  actions?: boolean;
  align?: Align;
  hideNarrow?: boolean;
  /** Hidden below 1100px: a column that only fits wide cards. */
  hideMedium?: boolean;
  sticky?: Sticky;
}

// The action column always sticks to the right edge, so scrolled tables keep their ⋮ reachable.
export function Th({ onSort, sortIcon, actions, align = 'start', hideNarrow, hideMedium, sticky = actions ? 'end' : undefined, className, children, ...rest }: ThProps) {
  return (
    <th
      className={cx(
        styles.th,
        actions && styles.thActions,
        ALIGN_CLASS[align],
        hideNarrow && styles.hideNarrow,
        hideMedium && styles.hideMedium,
        sticky && styles.sticky,
        sticky === 'start' && styles.stickyStart,
        sticky === 'end' && styles.stickyEnd,
        onSort && 'thSortable',
        className,
      )}
      onClick={onSort}
      {...rest}
    >
      {children}
      {onSort && sortIcon != null && <> {sortIcon}</>}
    </th>
  );
}

interface TrProps extends HTMLAttributes<HTMLTableRowElement> {
  /** Stagger-in animation; the value is the delay in ms. */
  animateDelay?: number;
  /** Pointer cursor for rows that open something. */
  clickable?: boolean;
  /** No hover highlight (e.g. expanded detail rows). */
  plain?: boolean;
}

export function Tr({ animateDelay, clickable, plain, className, style, ...rest }: TrProps) {
  const rowStyle = animateDelay === undefined
    ? style
    : ({ ...style, '--anim-delay': `${animateDelay}ms` } as CSSProperties);
  return (
    <tr
      className={cx(styles.tr, !plain && styles.trHover, clickable && styles.trClickable, animateDelay !== undefined && 'animRow', className)}
      style={rowStyle}
      {...rest}
    />
  );
}

interface TdProps extends Omit<TdHTMLAttributes<HTMLTableCellElement>, 'align'> {
  /** Primary column: name/title. */
  strong?: boolean;
  /** Ids, commands, numbers in code font (same size and colour). */
  mono?: boolean;
  /** Action column: fixed width, centred, holds the ⋮ button. */
  actions?: boolean;
  align?: Align;
  hideNarrow?: boolean;
  /** Hidden below 1100px (the head's `hideMedium` must match). */
  hideMedium?: boolean;
  /** Single line with ellipsis (needs a fixed table layout or max-width to bite). */
  truncate?: boolean;
  nowrap?: boolean;
  /** No padding: the cell hosts a nested block that pads itself. */
  flush?: boolean;
  sticky?: Sticky;
}

export function Td({ strong, mono, actions, align = 'start', hideNarrow, hideMedium, truncate, nowrap, flush, sticky = actions ? 'end' : undefined, className, ...rest }: TdProps) {
  return (
    <td
      className={cx(
        styles.td,
        strong && styles.tdStrong,
        mono && styles.tdMono,
        actions && styles.tdActions,
        ALIGN_CLASS[align],
        hideNarrow && styles.hideNarrow,
        hideMedium && styles.hideMedium,
        truncate && styles.truncate,
        nowrap && styles.nowrap,
        flush && styles.tdFlush,
        sticky && styles.sticky,
        sticky === 'start' && styles.stickyStart,
        sticky === 'end' && styles.stickyEnd,
        className,
      )}
      {...rest}
    />
  );
}

/** Wrapper for the ⋮ button + its portal menu inside an action cell. */
export function TableActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(styles.actionsWrap, className)}>{children}</div>;
}

/** Text shown instead of a table with no rows. */
export function TableEmpty({ children }: { children: ReactNode }) {
  return <div className={styles.empty}>{children}</div>;
}
