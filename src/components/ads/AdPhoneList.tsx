'use client';

import type { MouseEvent, ReactNode, SyntheticEvent } from 'react';
import { Button, SelectCheck, TableCard, Thumb, UiIcon } from '@/components/ui';
import { useSaveData } from '@/hooks/useSaveData';
import type { AdListItem } from '@/types/ad';
import { getStatusLabel, getStatusVariant, isExpired, isReserved, statsFor, statusBadgeText, statusTitle } from '@/lib/ads/status';
import { thumbImageProps } from '@/lib/images/thumb-url';
import type { BadgeVariant } from '@/components/ui/Badge/Badge';
import { AdMetaChips } from './AdMetaChips';
import { AprBadge } from './AprBadge';
import { KaDraftBadge } from './KaDraftBadge';
import styles from './AdPhoneList.module.scss';

/** Badge variant → colour of the row's left edge (the badge colours of the status rules). */
const TONE: Record<BadgeVariant, string> = {
  default: styles.toneSuccess,
  primary: styles.toneInfo,
  success: styles.toneSuccess,
  danger: styles.toneDanger,
  warning: styles.toneWarning,
  muted: styles.toneMuted,
  info: styles.toneInfo,
  running: styles.toneInfo,
  reserved: styles.toneReserved,
};

interface AdPhoneListProps {
  ads: AdListItem[];
  selectedFiles: Set<string>;
  onSelect: (file: string) => void;
  statsData: Parameters<typeof statsFor>[1];
  /** Same handler as a table row click: opens the ad (or toggles the selection in select mode); also Enter/Space on a row. */
  onOpen: (ad: AdListItem, e: SyntheticEvent<HTMLElement>) => void;
  /** Opens the ⋮ menu of an ad (menu state lives in AdTable). */
  onOpenMenu: (ad: AdListItem, e: MouseEvent<HTMLElement>) => void;
  formatPrice: (ad: AdListItem) => ReactNode;
  warningLines: (ad: AdListItem) => string[];
}

/** Phone version of the ads list: check, thumb, title, status line, price on the right, ⋮ with every action. */
export function AdPhoneList({ ads, selectedFiles, onSelect, statsData, onOpen, onOpenMenu, formatPrice, warningLines }: AdPhoneListProps) {
  const saveData = useSaveData();

  return (
    <TableCard>
      <ul className={styles.list}>
        {ads.map((ad) => {
          const adStats = statsFor(ad, statsData);
          const isSelected = selectedFiles.has(ad.file);
          const isDraft = !ad.id && !ad.is_archived;
          const dimmed = isDraft || ad.active === false || isReserved(ad, adStats) || isExpired(ad, adStats) || ad.is_orphaned;
          const label = getStatusLabel(ad, adStats);
          const thumbProps = ad.first_image && ad.file ? thumbImageProps(ad.file, ad.first_image, saveData, '44px', true) : null;
          // Status as the coloured left edge (same variant as the status badge elsewhere); a hint (fee, catalog)
          // marks the whole row orange instead of a warning icon
          const warnings = warningLines(ad);
          const rowCls = [
            styles.row,
            TONE[getStatusVariant(label)],
            warnings.length > 0 ? styles.rowWarning : '',
            isSelected ? styles.rowSelected : '',
            dimmed && !isSelected ? styles.rowDimmed : '',
          ].filter(Boolean).join(' ');
          return (
            <li
              key={ad.file}
              className={rowCls}
              title={[statusTitle(ad, label, adStats), ...warnings].join('\n')}
              tabIndex={0}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                onOpen(ad, e);
              }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                onOpen(ad, e);
              }}
            >
              {/* Selection: the photo check in the thumb's corner (card view look); a tap on the thumb toggles it */}
              <div className={`${styles.thumbWrap} ${isSelected ? styles.thumbWrapSelected : ''}`} onClick={(e) => { e.stopPropagation(); onSelect(ad.file); }}>
                <Thumb variant="row" {...thumbProps} className={styles.thumb}>
                  {ad.images > 0 && <span className={styles.thumbCount}>{ad.images}</span>}
                </Thumb>
                <span className={styles.thumbCheck}>
                  <SelectCheck
                    variant="photo"
                    checked={isSelected}
                    onClick={(e) => { e.stopPropagation(); onSelect(ad.file); }}
                    aria-label={isSelected ? 'Auswahl entfernen' : 'Anzeige auswählen'}
                  />
                </span>
              </div>
              <div className={styles.main}>
                <div className={styles.titleRow}>
                  <span className={styles.title} title={ad.title}>{ad.title || '(Ohne Titel)'}</span>
                  <span className="srOnly">, Status: {statusBadgeText(ad, label)}{warnings.length > 0 && `, Hinweise: ${warnings.join('. ')}`}</span>
                </div>
                {(ad.shipping_type || adStats || ad.ka_draft) && (
                  <div className={styles.meta}>
                    {ad.ka_draft && <KaDraftBadge mark={ad.ka_draft} />}
                    <AdMetaChips ad={ad} stats={adStats} />
                  </div>
                )}
              </div>
              <div className={styles.price}>
                <span className={styles.priceValue}>{formatPrice(ad)}</span>
                <AprBadge ad={ad} small />
              </div>
              <Button variant="ghost" size="iconSm" className={styles.more} onClick={(e) => { e.stopPropagation(); onOpenMenu(ad, e); }} title="Aktionen" aria-label="Aktionen">
                <UiIcon name="more" size="xs" />
              </Button>
            </li>
          );
        })}
      </ul>
    </TableCard>
  );
}
