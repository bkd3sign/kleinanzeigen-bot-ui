import type { HTMLAttributes, ReactElement } from 'react';
import styles from './PageContainer.module.scss';

export type PageWidth = 'content' | 'subpage' | 'wide';

/** The one page wrapper: `content` = the full app width (lists, dashboard), `subpage` = the narrower
 *  centred column (forms, settings, logs, admin), `wide` = 1200px (messages: list + conversation). Pages never set their own max-width. */
export function PageContainer({ width = 'content', className, ...rest }: HTMLAttributes<HTMLDivElement> & { width?: PageWidth }): ReactElement {
  const classes = [styles.page, width === 'subpage' && styles.subpage, width === 'wide' && styles.wide, className].filter(Boolean).join(' ');
  return <div className={classes} {...rest} />;
}

/** The blocks below a PageHeader (tiles, lists, tables): the one section spacing for every page.
 *  The header keeps its own standard bottom spacing. */
export function PageSections({ className, ...rest }: HTMLAttributes<HTMLDivElement>): ReactElement {
  return <div className={className ? `${styles.sections} ${className}` : styles.sections} {...rest} />;
}
