import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Button } from '../Button/Button';
import styles from './PageHeader.module.scss';

/** The one button for a page head's `actions`, always `sm`: white raised pill, or orange for the page's
 *  main action (`primary`, at most one per page). Icon first, then the label. */
export function PageAction({ primary = false, loading, marker, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; loading?: boolean; marker?: boolean }) {
  return <Button size="sm" variant={primary ? 'primary' : 'raised'} loading={loading} marker={marker} {...rest} />;
}

/** The pill above a page title (area name or a count); also for page heads that don't use PageHeader. */
export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className={styles.eyebrow}>
      <span className={styles.eyebrowDot} />
      {children}
    </span>
  );
}

/**
 * Page head: eyebrow pill, title, subtitle, actions on the right and an optional
 * meta row (status line, counters) under a divider. `size="display"` is the 42px title
 * (settings, editor, automation); `compact` the 30px variant (logs, messages, dashboard).
 */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  meta,
  size = 'display',
}: {
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  size?: 'display' | 'compact';
}) {
  return (
    <header className={`${styles.head} ${meta ? '' : styles.headDivided}`}>
      <div className={styles.row}>
        <div className={styles.text}>
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          <h2 className={`${styles.title} ${size === 'display' ? styles.titleDisplay : styles.titleCompact}`}>{title}</h2>
          {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
      {meta && <div className={styles.meta}>{meta}</div>}
    </header>
  );
}
