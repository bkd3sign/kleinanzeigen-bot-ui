import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react';
import styles from './Chip.module.scss';

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Selected state (accent border and tint); also sets aria-pressed. */
  active?: boolean;
}

/** Small round choice pill (suggestions, examples, sort options, quick filters). Always inside a `ChipRow`. */
export function Chip({ active = false, className, type = 'button', ...rest }: ChipProps): ReactElement {
  const classes = [styles.chip, active && styles.chipActive, className].filter(Boolean).join(' ');
  return <button type={type} aria-pressed={active} className={classes} {...rest} />;
}

/** Wrapping row of chips with the shared gap. */
export function ChipRow({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>): ReactElement {
  return <div className={className ? `${styles.chipRow} ${className}` : styles.chipRow} {...rest}>{children}</div>;
}
