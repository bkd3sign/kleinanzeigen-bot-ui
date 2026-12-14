'use client';

import { useCallback, useRef, useState } from 'react';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { useAdStats } from '@/hooks/useAdStats';
import { useAdMenuBuilder } from '@/hooks/useAdMenuBuilder';
import { Badge, Button, DropdownMenu, PriceTag, SelectCheck, Thumb, UiIcon } from '@/components/ui';
import { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
import type { AdListItem } from '@/types/ad';
import { isExpired, isExpiringSoon, isReserved, getExpiryDaysLeft, getExpiryDate, formatExpiry, expiryTitle, getStatusLabel, getStatusVariant, statusBadgeText, catalogSecondaryLabel, statusTitle, statsFor, SHIPPING_REVIEW_LABEL, shippingReviewHint } from '@/lib/ads/status';
import { adPriceDisplay } from '@/lib/ads/price-display';
import { AprBadge } from './AprBadge';
import { KaDraftBadge } from './KaDraftBadge';
import { shippingSizeLabel } from './AdMetaChips';
import { SaveAsTemplateModal } from './SaveAsTemplateModal';
import { adEditHref } from '@/lib/ads/links';
import { adWarningLines } from '@/lib/ads/ad-warnings';
import { useAdFees } from '@/hooks/useAdFees';
import { useSaveData } from '@/hooks/useSaveData';
import { thumbImageProps } from '@/lib/images/thumb-url';
import { AdWarningIcon } from './AdWarningIcon';
import styles from './AdCard.module.scss';

interface AdCardProps {
  ad: AdListItem;
  selected?: boolean;
  onSelect?: (file: string) => void;
  selectMode?: boolean;
  style?: React.CSSProperties;
  /** Ad files in the order the grid shows them (for a partial publish from the ⋮ menu). */
  order?: string[];
}

function formatPrice(ad: AdListItem): React.ReactNode {
  if (ad.price_type === 'GIVE_AWAY') return 'Zu verschenken';
  if (ad.price == null) return null;
  return <PriceTag {...adPriceDisplay(ad)} />;
}

export function AdCard({ ad, selected = false, onSelect, selectMode = false, style, order }: AdCardProps) {
  const router = useRouter();
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number; maxHeight?: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const { data: statsData } = useAdStats();
  const saveData = useSaveData();
  const catName = useCategoryName();
  const fees = useAdFees();
  const adStats = statsFor(ad, statsData);
  const handleSaveAsTemplate = useCallback(() => setTemplateModalOpen(true), []);
  const buildMenuItems = useAdMenuBuilder({ onSaveAsTemplate: handleSaveAsTemplate, order });

  const isDraft = !ad.id && !ad.is_archived;
  const expiring = isExpiringSoon(ad, adStats);
  const expired = isExpired(ad, adStats);

  const thumbProps = ad.first_image && ad.file
    ? thumbImageProps(ad.file, ad.first_image, saveData, '(max-width: 767px) 35vw, 400px')
    : null;

  const handleClick = useCallback(() => {
    if (selectMode) {
      onSelect?.(ad.file);
    } else {
      router.push(adEditHref(ad.file));
    }
  }, [router, ad.file, selectMode, onSelect]);



  const handleMenuClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (menuPos) { setMenuPos(null); return; }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const flipUp = spaceBelow < 260 && spaceAbove > spaceBelow;
    setMenuPos(flipUp
      ? { bottom: window.innerHeight - rect.top + 4, right: window.innerWidth - rect.right, maxHeight: spaceAbove }
      : { top: rect.bottom + 4, right: window.innerWidth - rect.right, maxHeight: spaceBelow },
    );
  }, [menuPos]);

  // Build card class names
  const cardClasses = [
    styles.card,
    selected ? styles.cardSelected : '',
    isDraft ? styles.cardDraft : '',
    ad.active === false || isReserved(ad, adStats) ? styles.cardInactive : '',
    expiring ? styles.cardExpiring : '',
    expired ? styles.cardExpired : '',
    ad.is_orphaned ? styles.cardOrphaned : '',
    ad.is_changed ? styles.cardChanged : '',
  ].filter(Boolean).join(' ');

  // Status badge — label + colour from the single source in status.ts
  const statusText = getStatusLabel(ad, adStats);
  const statusVariant = getStatusVariant(statusText);
  const catalogLabel = catalogSecondaryLabel(ad, statusText);
  const shippingHint = shippingReviewHint(ad);

  // Price display
  const priceDisplay = formatPrice(ad);

  // Expiry date: live end date from the stats API, else updated_on/created_on + 60d marked „(geschätzt)“
  const expiry = getExpiryDate(ad, adStats);
  const expiresDisplay = expiry ? formatExpiry(expiry) : null;
  const expiresTitle = (expiry && expiryTitle(expiry, ad)) || 'Endet am';

  return (<>
    <div className={cardClasses} style={style} onClick={handleClick}>
      {/* Dropdown rendered via portal to escape overflow:hidden */}
      {menuPos && (
        <DropdownMenu
          anchorRef={menuBtnRef}
          pos={menuPos}
          onClose={() => setMenuPos(null)}
          items={buildMenuItems(ad)}
        />
      )}

      {/* Media: status + APR top left, selection check top right, photo count bottom right */}
      <Thumb variant="card" {...thumbProps} alt={ad.title || ''} className={styles.cardImage} imgClassName={styles.cardImageImg}>
        {ad.images > 0 && (
          <span className={styles.cardImageCount}>
            <UiIcon name="image" size={10} strokeWidth={2} />
            {ad.images}
          </span>
        )}

        {/* Selection check: shows on hover (always in select mode / on touch); a tick enters the selection */}
        {onSelect && (
          <SelectCheck
            variant="photo"
            checked={selected}
            className={`${styles.cardCheck} ${selectMode ? styles.cardCheckVisible : ''}`}
            onClick={(e) => { e.stopPropagation(); onSelect(ad.file); }}
            aria-label={selected ? 'Auswahl entfernen' : 'Anzeige auswählen'}
          />
        )}

        <div className={styles.cardStatusWrap}>
          <Badge dot opaque variant={statusVariant} title={statusTitle(ad, statusText, adStats)}>{statusBadgeText(ad, statusText)}</Badge>
          {catalogLabel && <Badge dot opaque variant={getStatusVariant(catalogLabel)} title={statusTitle(ad, catalogLabel, adStats)}>{catalogLabel}</Badge>}
          {shippingHint && <Badge opaque variant="warning" title={shippingHint}>{SHIPPING_REVIEW_LABEL}</Badge>}
          {ad.ka_draft && <KaDraftBadge opaque mark={ad.ka_draft} />}
          <AdWarningIcon opaque file={ad.file} lines={adWarningLines(fees.notices[ad.file], ad.catalog_issues)} />
        </div>
      </Thumb>

      <div className={styles.cardBody}>
        {/* Meta line: category left, interval right */}
        <div className={styles.cardMeta}>
          {ad.category ? (
            <span className={styles.cardInfoCategory} title={unknownCategoryTitle(catName(ad.category), ad.category)}>{catName(ad.category)}</span>
          ) : <span />}
          {ad.republication_interval != null && (
            <span className={styles.cardMetaInterval} title={`Republication-Intervall: alle ${ad.republication_interval} Tage`}>Intervall {ad.republication_interval}d</span>
          )}
        </div>

        <div className={styles.cardTitleRow}>
          <div className={styles.cardTitle} title={ad.title || ''}>
            {ad.title || '(Ohne Titel)'}
          </div>
        </div>

        {/* Price row: price + old price left, APR tag right */}
        <div className={styles.cardPriceRow}>
          {priceDisplay ? <div className={styles.cardPrice}>{priceDisplay}</div> : <span />}
          <AprBadge ad={ad} small />
        </div>

        {/* Footer: views · shipping, plus watchlist and end date; ⋮ menu right */}
        <div className={styles.cardInfo}>
          <span className={styles.cardInfoChips}>
            {adStats && (
              <>
                <span className={styles.cardInfoChip} title="Aufrufe">
                  <UiIcon name="eye" size={12} strokeWidth={2} />
                  {adStats.views}
                </span>
                <span className={styles.cardInfoChip} title="Merker">
                  <UiIcon name="heart" size={12} strokeWidth={2} />
                  {adStats.watchlist}
                </span>
              </>
            )}
            {ad.shipping_type === 'SHIPPING' && (
              <span className={styles.cardInfoChip} title="Versand">
                <UiIcon name="packageSmall" size={12} strokeWidth={2} />
                Versand {shippingSizeLabel(ad)}
              </span>
            )}
            {ad.shipping_type === 'PICKUP' && (
              <span className={styles.cardInfoChip} title="Nur Abholung">
                <UiIcon name="pin" size={12} strokeWidth={2} />
                Abholung
              </span>
            )}
            {/* Expiring: countdown instead of the end date (the badge already says „Abgelaufen“ once past) */}
            {expiring && !expired && ad.created_on ? (
              <span className={`${styles.cardInfoChip} ${styles.cardExpiry}`} title={`${expiresTitle} ${expiresDisplay ?? ''}`.trim()}>
                Noch {getExpiryDaysLeft(ad, adStats)} Tag{getExpiryDaysLeft(ad, adStats) !== 1 ? 'e' : ''} bis Ablauf
              </span>
            ) : expiresDisplay && (
              <span className={styles.cardInfoChip} title={expiresTitle}>
                <UiIcon name="calendarOff" size={11} strokeWidth={2} />
                {expiresDisplay}
              </span>
            )}
          </span>
          <Button
            ref={menuBtnRef}
            variant="ghost"
            size="iconSm"
            onClick={handleMenuClick}
            title="Aktionen"
            aria-label="Aktionen"
          >
            <UiIcon name="more" size={14} />
          </Button>
        </div>
      </div>
    </div>

    <SaveAsTemplateModal
      open={templateModalOpen}
      onClose={() => setTemplateModalOpen(false)}
      adFile={ad.file}
      adTitle={ad.title || ''}
    />
  </>
  );
}
