'use client';

import { createContext, useContext, type ReactNode } from 'react';
import styles from './Panel.module.scss';

const FlushContext = createContext(false);

/**
 * Every card inside (`Panel`, panel `MetricTile`, the sales value card `HeroSummary`) renders without its own frame and without
 * its title row (title, description, status): the box around it frames and names the widget (live previews).
 */
export function PanelFlush({ children }: { children: ReactNode }) {
  return <FlushContext.Provider value>{children}</FlushContext.Provider>;
}

/** Whether the card sits inside `PanelFlush` and drops its own frame and title row. */
export function usePanelFlush(): boolean {
  return useContext(FlushContext);
}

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
  const flush = usePanelFlush();
  const classes = [styles.panel, flush && styles.flush, className].filter(Boolean).join(' ');
  return (
    <section className={classes} id={id} title={hint}>
      {!flush && (
        <header className={styles.head}>
          <div className={styles.titleCol}>
            <h3 className={styles.title}>{title}</h3>
            {desc && <p className={styles.desc}>{desc}</p>}
          </div>
          {aside != null && <div className={styles.aside}>{aside}</div>}
        </header>
      )}
      <div className={styles.body}>{children}</div>
      {footer != null && <footer className={styles.footer}>{footer}</footer>}
    </section>
  );
}
