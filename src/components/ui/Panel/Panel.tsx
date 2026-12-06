import type { ReactNode } from 'react';
import styles from './Panel.module.scss';

/**
 * Content card of the dashboard: title (+ one-line description) with an optional `aside` (badge, switch) at the right,
 * the body, and an optional ruled `footer` line. `hint` is the tooltip of the whole card; `className` is for layout only.
 */
export function Panel({
  title,
  desc,
  aside,
  footer,
  id,
  hint,
  className,
  children,
}: {
  title: string;
  desc?: string;
  aside?: ReactNode;
  footer?: ReactNode;
  id?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className ? `${styles.panel} ${className}` : styles.panel} id={id} title={hint}>
      <header className={styles.head}>
        <div className={styles.titleCol}>
          <h3 className={styles.title}>{title}</h3>
          {desc && <p className={styles.desc}>{desc}</p>}
        </div>
        {aside != null && <div className={styles.aside}>{aside}</div>}
      </header>
      <div className={styles.body}>{children}</div>
      {footer != null && <footer className={styles.footer}>{footer}</footer>}
    </section>
  );
}
