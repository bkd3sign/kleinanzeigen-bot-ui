'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { SamplePreview, type SampleState } from '../SamplePreview/SamplePreview';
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
 * With `sample` the body and footer hold sample data: they are shown grey and faint under the centred message, the title
 * row stays live. While `sample.state` is `loading` they only hold the space (spinner in the middle); the content that
 * replaces a loading card fades in.
 */
export function Panel({
  title,
  desc,
  aside,
  footer,
  id,
  hint,
  className,
  sample,
  children,
}: {
  title: string;
  desc?: string;
  aside?: ReactNode;
  footer?: ReactNode;
  id?: string;
  hint?: string;
  className?: string;
  /** `liveFooter`: the footer is real content (not sample data) and stays readable and clickable under the sample. */
  sample?: { title?: string; message: string; state?: SampleState; failed?: boolean; liveFooter?: boolean };
  children: ReactNode;
}) {
  const flush = usePanelFlush();
  const [wasLoading, setWasLoading] = useState(false);
  if (sample?.state === 'loading' && !wasLoading) setWasLoading(true);
  // The data arrived after a load: whatever replaces the placeholder fades in
  const reveal = wasLoading && sample?.state !== 'loading';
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
      {sample ? (
        <>
          <SamplePreview title={sample.title} message={sample.message} state={sample.state} failed={sample.failed} reveal={reveal}>
            <div className={styles.body}>{children}</div>
            {footer != null && !sample.liveFooter && <footer className={styles.footer}>{footer}</footer>}
          </SamplePreview>
          {footer != null && sample.liveFooter && <footer className={styles.footer}>{footer}</footer>}
        </>
      ) : (
        <>
          <div className={reveal ? `${styles.body} ${styles.reveal}` : styles.body}>{children}</div>
          {footer != null && <footer className={reveal ? `${styles.footer} ${styles.reveal}` : styles.footer}>{footer}</footer>}
        </>
      )}
    </section>
  );
}
