import type { ReactElement, ReactNode } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import { IconTile } from '../IconTile/IconTile';
import styles from './Notice.module.scss';

export type NoticeTone = 'warning' | 'danger' | 'info' | 'success';

interface NoticeProps {
  tone: NoticeTone;
  title?: ReactNode;
  /** Body text: strong text color, never muted. */
  children?: ReactNode;
  /** Further points under the body (e.g. rejection reasons), each with a small tone icon. */
  items?: ReactNode[];
  /** Inline controls under the text, inside the box (e.g. suggested values to pick). */
  extra?: ReactNode;
  /** Closing success line inside the same box (e.g. „Übernommen …“). */
  done?: ReactNode;
  /** Buttons or links on the right (wrap under the text on phones). */
  actions?: ReactNode;
  /** Smaller padding and text, for notices inside a form section. */
  compact?: boolean;
  /** `alert` for problems the user must act on; everything else is a polite `status`. */
  role?: 'alert' | 'status';
  className?: string;
}

const ICONS: Record<NoticeTone, ReactElement> = {
  warning: <UiIcon name="warningLucide" size={null} strokeWidth={1.75} />,
  danger: <UiIcon name="alertCircleLucide" size={null} strokeWidth={1.75} />,
  info: <UiIcon name="infoLucide" size={null} strokeWidth={1.75} />,
  success: <UiIcon name="checkCircleLucide" size={null} strokeWidth={1.75} />,
};

const ITEM_ICON = <UiIcon name="closeCircleLucide" size={null} strokeWidth={1.75} />;

/** Hint or problem box: tinted surface, tone icon tile, bold title, readable body; one family for every notice. */
export function Notice({ tone, title, children, items, extra, done, actions, compact = false, role = 'status', className }: NoticeProps): ReactElement {
  const classes = [styles.notice, styles[tone], compact && styles.compact, className].filter(Boolean).join(' ');
  return (
    <div className={classes} role={role}>
      <IconTile size="sm" tone={tone} className={styles.icon}>{ICONS[tone]}</IconTile>
      <div className={styles.content}>
        {title && <div className={styles.title}>{title}</div>}
        {children && <div className={styles.body}>{children}</div>}
        {items && items.length > 0 && (
          <ul className={styles.items}>
            {items.map((item, i) => <li key={i} className={styles.item}><span className={styles.itemIcon}>{ITEM_ICON}</span><span>{item}</span></li>)}
          </ul>
        )}
        {extra && <div className={styles.extra}>{extra}</div>}
        {done && <div className={styles.done}><span className={styles.doneIcon}>{ICONS.success}</span><span>{done}</span></div>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
