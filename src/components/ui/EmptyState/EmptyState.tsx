import type { ReactNode, ReactElement } from 'react';
import { IconTile } from '../IconTile/IconTile';
import styles from './EmptyState.module.scss';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  message?: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, message, action }: EmptyStateProps): ReactElement {
  return (
    <div className={styles.emptyState}>
      {icon && <div className={styles.iconWrap}><IconTile size="lg">{icon}</IconTile></div>}
      <h3 className={styles.title}>{title}</h3>
      {message && <p className={styles.message}>{message}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
