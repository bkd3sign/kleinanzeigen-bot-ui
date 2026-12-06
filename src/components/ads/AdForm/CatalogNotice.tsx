import { LinkButton, Notice } from '@/components/ui';
import styles from './AdIssueNotice.module.scss';

interface CatalogNoticeProps {
  lines: string[];
  /** Bold first line, e.g. „Kein Preis in dieser Kategorie“. */
  title?: string;
  /** A one-click way out, e.g. „Rückgängig“ after a category change. */
  action?: { label: string; onClick: () => void };
}

/** What the catalog no longer offers for this ad, at the field it concerns. Shown until the user saves; opening never changes the ad. */
export function CatalogNotice({ lines, title, action }: CatalogNoticeProps) {
  if (lines.length === 0) return null;
  return (
    <div className={styles.wrap}>
      <Notice
        tone="warning"
        compact
        title={title}
        actions={action && <LinkButton onClick={action.onClick}>{action.label}</LinkButton>}
      >
        {lines.map((line) => <div key={line}>{line}</div>)}
      </Notice>
    </div>
  );
}
