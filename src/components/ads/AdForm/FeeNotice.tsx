import type { FeeNotice as FeeNoticeData } from '@/lib/ads/fee-rules';
import { feeBotCannotPay, feeHeadline, feeSourceLine } from '@/lib/ads/ad-warnings';
import { Notice } from '@/components/ui';
import styles from './AdIssueNotice.module.scss';

interface FeeNoticeProps {
  notice: FeeNoticeData;
  /** An online ad whose category was changed to one that costs money. */
  categoryChange?: boolean;
}

/** What Kleinanzeigen charges for this ad and that the bot cannot pay; saving stays possible. */
export function FeeNotice({ notice, categoryChange = false }: FeeNoticeProps) {
  return (
    <div className={styles.wrap}>
      <Notice tone="warning" compact title={feeHeadline(notice, categoryChange)}>
        <div>{notice.text}</div>
        <div>{feeBotCannotPay(categoryChange)}</div>
        <div className={styles.source}>{feeSourceLine(notice)}</div>
      </Notice>
    </div>
  );
}
