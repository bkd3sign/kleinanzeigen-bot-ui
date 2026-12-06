import { Spinner } from '@/components/ui/Spinner/Spinner';
import type { CatalogStatus } from '@/hooks/useCatalogStatus';
import styles from './AdForm.module.scss';

export const CATALOG_STATUS_TEXT: Record<CatalogStatus, string> = {
  loading: 'Kategorien werden geladen…',
  ready: 'Kategorien offline verfügbar ✓',
  unsynced: 'Kategorien noch nicht offline gespeichert – wird erneut versucht',
  unsupported: 'Kategorien geladen – offline erst über HTTPS verfügbar',
  missing: 'Kategorien noch nicht geladen – beim Übernehmen wählen',
};

/** Status line under the category field of the offline form: whether the category tree is on this device. */
export function CatalogStatusHint({ status }: { status: CatalogStatus }) {
  return (
    <div className={styles.aiHint} role="status">
      {status === 'loading' && <Spinner size="sm" />}
      {CATALOG_STATUS_TEXT[status]}
    </div>
  );
}
