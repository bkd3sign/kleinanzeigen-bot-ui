import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import { IconTile } from '../IconTile/IconTile';
import styles from './Notice.module.scss';

export type NoticeTone = 'warning' | 'danger' | 'info' | 'success' | 'accent';

/** A point under the body: plain content (neutral icon) or `{ tone, text }` (that tone's icon and colour). */
export type NoticeItem = ReactNode | { tone: Exclude<NoticeTone, 'accent'>; text: ReactNode };

const isToned = (item: NoticeItem): item is { tone: Exclude<NoticeTone, 'accent'>; text: ReactNode } =>
  typeof item === 'object' && item !== null && !isValidElement(item) && 'tone' in item;

interface NoticeProps {
  tone: NoticeTone;
  title?: ReactNode;
  /** Body text: strong text color, never muted. */
  children?: ReactNode;
  /** Smaller muted line under the body (e.g. a footnote to the main statement). */
  note?: ReactNode;
  /** Further points under the body (e.g. rejection reasons), each with a small icon: the notice's neutral one, or the icon of its own `tone`. */
  items?: NoticeItem[];
  /** Inline controls under the text, inside the box (e.g. suggested values to pick). */
  extra?: ReactNode;
  /** Closing success line inside the same box (e.g. „Übernommen …“). */
  done?: ReactNode;
  /** Buttons or links on the right; when the box is narrow they sit under the text, left-aligned with it. */
  actions?: ReactNode;
  /** Replaces the tone glyph. Tinted: the glyph inside the tone tile. Silent: the node as is (a bare icon or a tile). */
  icon?: ReactNode;
  /** No fill, no border, no icon tile: a quiet line with a small tone icon, text and optional actions. */
  silent?: boolean;
  /** Silent only: grey hairline box (16 px radius, 16/20 px padding; with `compact` 12 px radius, 12/16 px padding and muted text), no icon unless `icon` is given. */
  bordered?: boolean;
  /** Smaller padding and text, for notices inside a form section. */
  compact?: boolean;
  /** `alert` for problems the user must act on; everything else is a polite `status`. */
  role?: 'alert' | 'status';
  className?: string;
}

const ICONS: Record<Exclude<NoticeTone, 'accent'>, ReactElement> = {
  warning: <UiIcon name="warningLucide" size={null} strokeWidth={1.75} />,
  danger: <UiIcon name="alertCircleLucide" size={null} strokeWidth={1.75} />,
  info: <UiIcon name="infoLucide" size={null} strokeWidth={1.75} />,
  success: <UiIcon name="checkCircleLucide" size={null} strokeWidth={1.75} />,
};

const ACCENT_ICON = <UiIcon name="infoLucide" size={null} strokeWidth={1.75} />;
const ITEM_ICON = <UiIcon name="closeCircleLucide" size={null} strokeWidth={1.75} />;

/** Hint or problem box: tinted surface, tone icon tile, bold title, readable body; one family for every notice.
 *  `silent` is the quiet sibling (no fill, border or tile). Tinted notices set `--notice-btn-border` (the tone at 60 %), which
 *  secondary and ghost Buttons inside read for their border; silent notices leave Buttons as they are. */
export function Notice({
  tone, title, children, note, items, extra, done, actions, icon, silent = false, bordered = false, compact = false,
  role = 'status', className,
}: NoticeProps): ReactElement {
  const classes = [
    styles.notice, styles[tone], silent && styles.silent, silent && bordered && styles.bordered, compact && styles.compact, className,
  ].filter(Boolean).join(' ');
  const toneGlyph = tone === 'accent' ? ACCENT_ICON : ICONS[tone];
  let lead: ReactNode = null;
  if (silent) {
    const bare = icon ?? (bordered ? null : toneGlyph);
    if (bare) lead = <span className={styles.silentIcon}>{bare}</span>;
  } else {
    lead = <IconTile size="sm" tone={tone} className={styles.icon}>{icon ?? toneGlyph}</IconTile>;
  }
  return (
    <div className={classes} role={role}>
      {lead}
      <div className={styles.content}>
        {title && <div className={styles.title}>{title}</div>}
        {children && <div className={styles.body}>{children}</div>}
        {note && <div className={styles.note}>{note}</div>}
        {items && items.length > 0 && (
          <ul className={styles.items}>
            {items.map((item, i) => {
              const toned = isToned(item);
              return (
                <li key={i} className={toned ? `${styles.item} ${styles[item.tone]}` : styles.item}>
                  <span className={styles.itemIcon}>{toned ? ICONS[item.tone] : ITEM_ICON}</span>
                  <span>{toned ? item.text : item}</span>
                </li>
              );
            })}
          </ul>
        )}
        {extra && <div className={styles.extra}>{extra}</div>}
        {done && <div className={styles.done}><span className={styles.doneIcon}>{ICONS.success}</span><span>{done}</span></div>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
