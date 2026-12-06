import type { ReactNode } from 'react';
import type { DropdownMenuItem } from '../DropdownMenu/DropdownMenu';
import { DockMoreButton } from './DockMoreButton';
import { Button } from '../Button/Button';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './ActionDock.module.scss';

/**
 * Floating action dock of the forms (settings, account, ad editor): status, divider, the two main actions, ⋯ with the rest,
 * then `trailing` (e.g. delete) and an optional quiet × last. Use `dark*` Button variants with an icon plus <DockLabel>
 * so phones show icons only (give each an aria-label).
 */
export function ActionDock({
  status,
  tone = 'ok',
  moreItems,
  moreDisabled = false,
  trailing,
  onClose,
  closeLabel = 'Schließen',
  children,
}: {
  status?: ReactNode;
  tone?: 'ok' | 'pending' | 'error';
  /** Secondary actions in the dark ⋯ menu; the button only shows when there is at least one */
  moreItems?: DropdownMenuItem[];
  moreDisabled?: boolean;
  /** Buttons after ⋯ (e.g. delete) */
  trailing?: ReactNode;
  /** Quiet round × at the end (e.g. „Verwerfen“), like „Auswahl aufheben“ on /ads */
  onClose?: () => void;
  closeLabel?: string;
  children: ReactNode;
}) {
  const dotClass = tone === 'error' ? styles.dotError : tone === 'pending' ? styles.dotPending : styles.dotOk;
  return (
    <>
    <div className={styles.dockSpacer} aria-hidden="true" />
    <aside className={styles.dockWrap} aria-label="Aktionsleiste" data-floating-dock="">
      <div className={styles.dock}>
        {status && (
          <>
            <div className={styles.status}>
              <span className={`${styles.dot} ${dotClass}`} aria-hidden="true" />
              <span className={styles.statusText}>{status}</span>
            </div>
            <DockDivider />
          </>
        )}
        <div className={styles.actions}>
          {children}
          {moreItems && moreItems.length > 0 && <DockMoreButton items={moreItems} disabled={moreDisabled} />}
          {trailing}
          {onClose && (
            <Button variant="darkSecondary" size="iconSm" onClick={onClose} aria-label={closeLabel} title={closeLabel}>
              <UiIcon name="close" size={14} />
            </Button>
          )}
        </div>
      </div>
    </aside>
    </>
  );
}

/** Button text inside the dock; hidden on phones, where the icon and the aria-label carry the name. */
export function DockLabel({ children }: { children: ReactNode }) {
  return <span className={styles.btnLabel}>{children}</span>;
}

/** Thin vertical line between dock groups (status | actions); hidden on phones. Also used by the /ads selection dock. */
export function DockDivider() {
  return <span className={styles.divider} aria-hidden="true" />;
}
