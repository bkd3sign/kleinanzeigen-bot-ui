import type { ReactElement, ReactNode } from 'react';
import { UiIcon, type UiIconName } from '../UiIcon/UiIcon';
import styles from './MetaChip.module.scss';

interface MetaChipProps {
  icon?: UiIconName;
  /** Tooltip naming the value. */
  title?: string;
  /** Value next to the icon; omit for an icon-only chip. */
  children?: ReactNode;
  /** Layout only (margins, nesting overrides); never colours or sizes. */
  className?: string;
}

/** Icon + value of an ad's meta line (views, watchlist, shipping, end date). Size and colour come from the line. */
export function MetaChip({ icon, title, children, className }: MetaChipProps): ReactElement {
  return (
    <span className={className ? `${styles.chip} ${className}` : styles.chip} title={title}>
      {icon && <UiIcon name={icon} size="xs-minus" strokeWidth={2} />}
      {children}
    </span>
  );
}
