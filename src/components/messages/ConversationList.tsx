'use client';

import type { Conversation } from '@/types/message';
import { Button, Thumb, UiIcon } from '@/components/ui';
import { adImageUrl } from '@/lib/messaging/ad-image-url';
import { formatDayMonth, formatTimeDe, formatWeekdayShort } from '@/lib/format-date';
import styles from './Messages.module.scss';

interface ConversationListProps {
  conversations: Conversation[];
  selectedId: string | null;
  pendingConversationIds?: Set<string>;
  onSelect: (id: string) => void;
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffDays === 0) return formatTimeDe(date);
  if (diffDays === 1) return 'Gestern';
  if (diffDays < 7) return formatWeekdayShort(date);
  return formatDayMonth(date);
}

export function ConversationList({ conversations, selectedId, pendingConversationIds, onSelect }: ConversationListProps) {
  return (
    <div className={styles.list}>
      {conversations.map((conv) => {
        const contactName = conv.role === 'Seller' ? conv.buyerName : conv.sellerName;
        const isSelected = conv.id === selectedId;
        const isDeleted = conv.adStatus === 'DELETED';

        return (
          <Button
            key={conv.id}
            variant="bare"
            className={`${styles.convItem} ${isSelected ? styles.convItemSelected : ''} ${conv.unread ? styles.convItemUnread : ''}`}
            aria-current={isSelected ? 'true' : undefined}
            onClick={() => onSelect(conv.id)}
          >
            <Thumb
              variant="conv"
              src={conv.adImage ? adImageUrl(conv.adImage, 'thumb') : null}
              alt={conv.adTitle ?? ''}
              deleted={isDeleted}
              failSafe
            />
            <div className={styles.convContent}>
              <div className={styles.convHeader}>
                {/* Name, then the KI hint right behind it; the date keeps the right edge */}
                <span className={styles.convNameGroup}>
                  <span className={styles.convName}>{contactName}</span>
                  {pendingConversationIds?.has(conv.id) && (
                    <span className={styles.convAi} title="KI-Vorschlag wartet auf Freigabe" aria-label="KI-Vorschlag wartet auf Freigabe" role="img">
                      <UiIcon name="sparkle" size={14} />
                    </span>
                  )}
                </span>
                <span className={styles.convDate}>{formatDate(conv.receivedDate)}</span>
              </div>
              <div className={styles.convTitle}>{isDeleted && <span className="srOnly">Anzeige gelöscht: </span>}{conv.adTitle}</div>
              <div className={styles.convPreview}>
                {conv.boundness === 'OUTBOUND' && 'Du: '}
                {conv.textShortTrimmed}
              </div>
            </div>
          </Button>
        );
      })}
    </div>
  );
}
