'use client';

import { useRef, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { CountBadge } from '../CountBadge/CountBadge';
import { useScrollFade } from '@/hooks/useScrollFade';
import styles from './Chip.module.scss';

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Selected state (accent border and tint); also sets aria-pressed. */
  active?: boolean;
  /** How many entries the chip stands for; 0 hides the bubble. */
  count?: number;
  /** What the count names, for screen readers. */
  countLabel?: string;
}

/** Small round choice pill (suggestions, examples, sort options, quick filters). Always inside a `ChipRow`. */
export function Chip({ active = false, className, count, countLabel = 'Einträge', type = 'button', children, ...rest }: ChipProps): ReactElement {
  const classes = [styles.chip, active && styles.chipActive, className].filter(Boolean).join(' ');
  return (
    <button type={type} aria-pressed={active} className={classes} {...rest}>
      {children}
      {count ? <CountBadge count={count} label={countLabel} quiet /> : null}
    </button>
  );
}

/**
 * Row of chips with the shared gap: wraps by default; `scroll` keeps it on one line that scrolls sideways and fades the
 * edges while chips hide past them (at every width).
 */
export function ChipRow({ children, className, scroll = false, ...rest }: { children: ReactNode; className?: string; scroll?: boolean } & React.HTMLAttributes<HTMLDivElement>): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  const classes = [styles.chipRow, scroll && `${styles.chipRowScroll} scrollRowX scrollFadeXAlways`, className].filter(Boolean).join(' ');
  return <div ref={scroll ? ref : undefined} className={classes} {...rest}>{children}</div>;
}
