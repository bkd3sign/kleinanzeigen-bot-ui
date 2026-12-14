import type { MouseEvent, ReactNode, ReactElement } from 'react';
import styles from './Badge.module.scss';

export type BadgeVariant = 'default' | 'primary' | 'success' | 'danger' | 'warning' | 'muted' | 'info' | 'running' | 'reserved';

interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
  title?: string;
  /** Leading status dot („● Aktiv“). */
  dot?: boolean;
  /** On a photo: opaque tint in the surface colour so it stays readable on any image. */
  opaque?: boolean;
  /** Phones/tablets: the compact size of the photo labels, on a normal surface. */
  small?: boolean;
  /** The compact size at every width, for small tags such as the sizes a widget offers. */
  compact?: boolean;
  /** Narrow boxes: the text may break inside the pill instead of overflowing the box. */
  wrap?: boolean;
  /** Makes the badge a button (same look), e.g. „3 Hinweise“ opening the ad. Needs `ariaLabel`. */
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  ariaLabel?: string;
}

const variantClass: Record<BadgeVariant, string | undefined> = {
  default: undefined,
  primary: styles.badgeInfo,
  success: styles.badgeSuccess,
  danger: styles.badgeDanger,
  warning: styles.badgeWarning,
  muted: styles.badgeMuted,
  info: styles.badgeInfo,
  running: styles.badgeRunning,
  reserved: styles.badgeReserved,
};

/** The one status label: same size everywhere (cards, tables, lists). */
export function Badge({
  variant = 'default',
  children,
  className,
  title,
  dot = false,
  opaque = false,
  small = false,
  compact = false,
  wrap = false,
  onClick,
  ariaLabel,
}: BadgeProps): ReactElement {
  const classes = [styles.badge, opaque && styles.opaque, small && styles.small, compact && styles.compact, wrap && styles.wrap, variantClass[variant], onClick && styles.clickable, className]
    .filter(Boolean)
    .join(' ');
  const content = <>{dot && <span className={styles.dot} aria-hidden="true" />}{children}</>;

  if (onClick) {
    return <button type="button" className={classes} title={title} aria-label={ariaLabel} onClick={onClick}>{content}</button>;
  }
  return <span className={classes} title={title}>{content}</span>;
}
