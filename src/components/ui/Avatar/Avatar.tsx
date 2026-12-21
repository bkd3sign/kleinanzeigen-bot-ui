import type { ReactElement } from 'react';
import styles from './Avatar.module.scss';

export type AvatarSize = 'sm' | 'lg';

interface AvatarProps {
  /** Up to two uppercase letters; `?` when empty. */
  initials: string;
  size?: AvatarSize;
}

/** Round initials badge of the signed-in user (header trigger, system drawer). Decorative: the name sits beside it. */
export function Avatar({ initials, size = 'sm' }: AvatarProps): ReactElement {
  return (
    <span className={`${styles.avatar} ${styles[size]}`} aria-hidden="true">
      {initials || '?'}
    </span>
  );
}
