import type { ReactNode } from 'react';
import { Table } from '@/components/ui';
import styles from './AdminTableCols.module.scss';

/**
 * Shared column layout for the stacked admin tables (invites above users), so their columns line up.
 * The third column takes the remaining space; the action column never gets narrower than its header.
 */
export function AdminTable({ children, id }: { children: ReactNode; id?: string }): React.JSX.Element {
  return (
    <Table id={id} className={styles.table}>
      <colgroup>
        <col className={styles.colName} />
        <col className={styles.colEmail} />
        <col />
        <col className={styles.colActions} />
      </colgroup>
      {children}
    </Table>
  );
}
