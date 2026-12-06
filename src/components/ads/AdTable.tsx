'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { Badge, Button, DropdownMenu, PriceTag, SelectCheck, Table, TableCard, Td, Th, Thumb, Tr, UiIcon } from '@/components/ui';
import { useAdStats } from '@/hooks/useAdStats';
import { useAdMenuBuilder } from '@/hooks/useAdMenuBuilder';
import { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
import { useIsPhone } from '@/hooks/useIsPhone';
import { nextSortDir, sortItems, useSort } from '@/hooks/useSort';
import type { SortDir } from '@/hooks/useSort';
import type { AdListItem } from '@/types/ad';
import { isExpired, isExpiringSoon, isReserved, getExpiryDate, getNextRepubDate, formatKaDate, expiryTitle, ESTIMATE_MARK, getStatusLabel, getStatusVariant, catalogSecondaryLabel, statusTitle, statsFor, STATUS_ORDER, SHIPPING_REVIEW_LABEL, shippingReviewHint } from '@/lib/ads/status';
import { aprRoom, getCurrentPrice } from '@/lib/ads/pricing';
import { adPriceDisplay } from '@/lib/ads/price-display';
import { formatDay } from '@/lib/format-date';
import type { AdStatsEntry } from '@/types/stats';
import { SaveAsTemplateModal } from './SaveAsTemplateModal';
import { adEditHref } from '@/lib/ads/links';
import { adWarningLines } from '@/lib/ads/ad-warnings';
import { useAdFees } from '@/hooks/useAdFees';
import { useSaveData } from '@/hooks/useSaveData';
import { thumbImageProps } from '@/lib/images/thumb-url';
import { AprBadge } from './AprBadge';
import { KaDraftBadge } from './KaDraftBadge';
import { AdMetaChips, shippingSizeLabel } from './AdMetaChips';
import { AdWarningIcon } from './AdWarningIcon';
import styles from './AdTable.module.scss';
import { AdPhoneList } from './AdPhoneList';

export type AdSortKey = 'title' | 'price' | 'apr' | 'apr_room' | 'category' | 'shipping_type' | 'created_on' | 'updated_on' | 'status' | 'views' | 'watchlist' | 'expires_at' | 'republication_interval' | 'next_repub';

interface AdTableProps {
  ads: AdListItem[];
  selectedFiles: Set<string>;
  onSelect: (file: string) => void;
  selectMode?: boolean;
  sortKey?: AdSortKey;
  sortDir?: SortDir;
  onSortChange?: (key: AdSortKey, dir: SortDir) => void;
}

function formatPrice(ad: AdListItem): React.ReactNode {
  if (ad.price_type === 'GIVE_AWAY') return 'Zu verschenken';
  return <PriceTag variant="stacked" {...adPriceDisplay(ad)} />;
}

function getAprRank(ad: AdListItem): number {
  if (!ad.auto_price_reduction?.enabled) return 0;
  return ad.auto_price_reduction.min_price ?? 0;
}

const SHIPPING_SIZE_RANK: Record<string, number> = { S: 1, M: 2, L: 3, I: 4 };

function getShippingRank(ad: AdListItem): number {
  if (!ad.shipping_type || ad.shipping_type === 'NOT_APPLICABLE') return 0;
  if (ad.shipping_type === 'PICKUP') return 5;
  return SHIPPING_SIZE_RANK[shippingSizeLabel(ad)] ?? 4;
}

function ShippingCell({ ad }: { ad: AdListItem }) {
  if (!ad.shipping_type || ad.shipping_type === 'NOT_APPLICABLE') {
    return <span className={styles.shippingEmpty}>–</span>;
  }
  const label = ad.shipping_type === 'SHIPPING' ? 'Versand' : 'Abholung';
  const size = shippingSizeLabel(ad);
  return (
    <span className={styles.shippingWrap}>
      {label}{size ? <span className={styles.sizeHint}>{size}</span> : null}
    </span>
  );
}

export function compareAds(a: AdListItem, b: AdListItem, key: AdSortKey): number {
  if (key === 'title') return (a.title ?? '').localeCompare(b.title ?? '', 'de');
  if (key === 'category') return (a.category ?? '').localeCompare(b.category ?? '', 'de');
  if (key === 'price') return (getCurrentPrice(a) ?? a.price ?? -1) - (getCurrentPrice(b) ?? b.price ?? -1);
  if (key === 'apr') return getAprRank(a) - getAprRank(b);
  // Room left before the minimum price; ads without an active reduction rank below every reducing ad
  if (key === 'apr_room') return (aprRoom(a) ?? -1) - (aprRoom(b) ?? -1);
  if (key === 'shipping_type') return getShippingRank(a) - getShippingRank(b);
  if (key === 'created_on') return new Date(a.created_on ?? 0).getTime() - new Date(b.created_on ?? 0).getTime();
  if (key === 'updated_on') return new Date(a.updated_on ?? 0).getTime() - new Date(b.updated_on ?? 0).getTime();
  // status sort is stats-dependent and handled in makeCompare
  if (key === 'republication_interval') return (a.republication_interval ?? 0) - (b.republication_interval ?? 0);
  // Next republication date (sort „Intervall fällig“); ads without one go last
  if (key === 'next_repub') {
    const at = getNextRepubDate(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bt = getNextRepubDate(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return at - bt;
  }
  return 0;
}

export interface StatsMap { ads: Record<string, AdStatsEntry>; last_updated?: string | null }

export function makeCompare(statsData: StatsMap | undefined) {
  return (a: AdListItem, b: AdListItem, key: AdSortKey): number => {
    const as = statsFor(a, statsData);
    const bs = statsFor(b, statsData);
    if (key === 'views') return (as?.views ?? -1) - (bs?.views ?? -1);
    if (key === 'watchlist') return (as?.watchlist ?? -1) - (bs?.watchlist ?? -1);
    if (key === 'expires_at') {
      const at = getExpiryDate(a, as)?.date.getTime() ?? 0;
      const bt = getExpiryDate(b, bs)?.date.getTime() ?? 0;
      return at - bt;
    }
    if (key === 'status') {
      // Sort by the status order (Verwaist → Veraltet → Unvollständig → Inaktiv → …, see STATUS_ORDER).
      // Within the same status group: alphabetical by title.
      const cmp = STATUS_ORDER.indexOf(getStatusLabel(a, as)) - STATUS_ORDER.indexOf(getStatusLabel(b, bs));
      if (cmp !== 0) return cmp;
      return (a.title ?? '').localeCompare(b.title ?? '', 'de');
    }
    return compareAds(a, b, key);
  };
}

/** Ads without a value for the key (no price, no statistics, no active reduction, no date): last in both directions. */
export function makeIsMissing(statsData: StatsMap | undefined) {
  return (ad: AdListItem, key: AdSortKey): boolean => {
    switch (key) {
      case 'price': return ad.price_type !== 'GIVE_AWAY' && (getCurrentPrice(ad) ?? ad.price) == null;
      case 'apr_room': return aprRoom(ad) === null;
      case 'views':
      case 'watchlist': return !statsFor(ad, statsData);
      case 'expires_at': return !getExpiryDate(ad, statsFor(ad, statsData));
      case 'next_repub': return !getNextRepubDate(ad);
      case 'created_on': return !ad.created_on;
      case 'updated_on': return !ad.updated_on;
      case 'republication_interval': return ad.republication_interval == null;
      default: return false;
    }
  };
}

export function AdTable({ ads, selectedFiles, onSelect, selectMode = false, sortKey: controlledKey, sortDir: controlledDir, onSortChange }: AdTableProps) {
  const router = useRouter();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number; maxHeight?: number } | null>(null);
  const [templateAd, setTemplateAd] = useState<{ file: string; title: string } | null>(null);
  const catName = useCategoryName();
  const fees = useAdFees();
  const handleSaveAsTemplate = useCallback((a: AdListItem) => setTemplateAd({ file: a.file, title: a.title || '' }), []);

  // Internal sort state — used only when no controlled sort props are passed
  const { data: statsData } = useAdStats();
  const compareFn = useMemo(() => makeCompare(statsData), [statsData]);
  const isMissing = useMemo(() => makeIsMissing(statsData), [statsData]);

  const saveData = useSaveData();
  const { sorted: sortedInternal, sortKey: internalKey, sortDir: internalDir, handleSort: handleSortInternal } =
    useSort<AdListItem, AdSortKey>(ads, 'title', compareFn, isMissing);

  // If controlled from parent (for view-switch persistence), use parent state
  const isControlled = controlledKey !== undefined && controlledDir !== undefined && onSortChange !== undefined;

  const sortedAds = useMemo(
    () => (isControlled ? sortItems(ads, controlledKey!, controlledDir!, compareFn, isMissing) : sortedInternal),
    [ads, isControlled, controlledKey, controlledDir, compareFn, isMissing, sortedInternal],
  );

  // The ⋮ menu's „Veröffentlichen“ takes the order the rows are shown in (quota: a partial publish names the first free ones).
  const visibleOrder = useMemo(() => sortedAds.map((a) => a.file), [sortedAds]);
  const buildMenuItems = useAdMenuBuilder({ onSaveAsTemplate: handleSaveAsTemplate, order: visibleOrder });

  const handleSort = useCallback((key: AdSortKey) => {
    if (isControlled) onSortChange!(key, nextSortDir(key, controlledKey!, controlledDir!));
    else handleSortInternal(key);
  }, [isControlled, controlledKey, controlledDir, onSortChange, handleSortInternal]);

  const activeSortKey = isControlled ? controlledKey! : internalKey;
  const activeSortDir = isControlled ? controlledDir! : internalDir;

  const activeSortIcon = useCallback((col: AdSortKey) => {
    if (activeSortKey !== col) return null;
    return <span className="sortIconActive">{activeSortDir === 'asc' ? '↑' : '↓'}</span>;
  }, [activeSortKey, activeSortDir]);

  const handleRowClick = useCallback(
    (ad: AdListItem, e: React.SyntheticEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (selectMode) {
        onSelect(ad.file);
      } else {
        router.push(adEditHref(ad.file));
      }
    },
    [router, selectMode, onSelect],
  );

  // ⋮ menu of a row: opens below the button, or above it when there is little room
  const toggleMenu = useCallback((ad: AdListItem, e: React.MouseEvent<HTMLElement>) => {
    if (openMenu === ad.file) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const flipUp = spaceBelow < 260 && spaceAbove > spaceBelow;
    setMenuPos(flipUp
      ? { bottom: window.innerHeight - rect.top + 4, right: window.innerWidth - rect.right, maxHeight: spaceAbove }
      : { top: rect.bottom + 4, right: window.innerWidth - rect.right, maxHeight: spaceBelow },
    );
    setOpenMenu(ad.file);
  }, [openMenu]);

  const phone = useIsPhone();
  // Everything that needs a look (fee, catalog, shipping review) marks the whole row instead of a label or icon
  const rowWarnings = (ad: AdListItem) => {
    const shippingHint = shippingReviewHint(ad);
    return [...adWarningLines(fees.notices[ad.file], ad.catalog_issues), ...(shippingHint ? [shippingHint] : [])];
  };

  return (
    <>
    {phone ? (
      <AdPhoneList
        ads={sortedAds}
        selectedFiles={selectedFiles}
        onSelect={onSelect}
        statsData={statsData}
        onOpen={handleRowClick}
        onOpenMenu={toggleMenu}
        formatPrice={formatPrice}
        warningLines={rowWarnings}
      />
    ) : (
    <TableCard>
      <Table className={styles.table}>
        <thead>
          <tr>
            <Th sticky="start" className={styles.thTitle} onSort={() => handleSort('title')} sortIcon={activeSortIcon('title')}>
              Anzeige
            </Th>
            <Th className={styles.thPrice} onSort={() => handleSort('price')} sortIcon={activeSortIcon('price')}>
              Preis
            </Th>
            <Th align="center" className={styles.thApr} onSort={() => handleSort('apr')} sortIcon={activeSortIcon('apr')}>
              APR
            </Th>
            <Th hideNarrow align="center" className={styles.thInterval} onSort={() => handleSort('republication_interval')} sortIcon={activeSortIcon('republication_interval')}>
              Intervall
            </Th>
            <Th hideNarrow className={styles.thCategory} onSort={() => handleSort('category')} sortIcon={activeSortIcon('category')}>
              Kategorie
            </Th>
            <Th hideNarrow className={styles.thStatus} onSort={() => handleSort('status')} sortIcon={activeSortIcon('status')}>
              Status
            </Th>
            <Th hideNarrow className={styles.thShipping} onSort={() => handleSort('shipping_type')} sortIcon={activeSortIcon('shipping_type')}>
              Versandart
            </Th>
            <Th hideNarrow align="center" className={styles.thViews} onSort={() => handleSort('views')} sortIcon={activeSortIcon('views')}>
              Besucher
            </Th>
            <Th hideNarrow align="center" className={styles.thWatchlist} onSort={() => handleSort('watchlist')} sortIcon={activeSortIcon('watchlist')}>
              Merkliste
            </Th>
            <Th hideNarrow className={styles.thCreated} onSort={() => handleSort('created_on')} sortIcon={activeSortIcon('created_on')}>
              Erstellt
            </Th>
            <Th hideNarrow className={styles.thUpdated} onSort={() => handleSort('updated_on')} sortIcon={activeSortIcon('updated_on')}>
              Aktualisiert
            </Th>
            <Th hideNarrow className={styles.thExpires} onSort={() => handleSort('expires_at')} sortIcon={activeSortIcon('expires_at')}>
              Endet
            </Th>
            <Th actions sticky="end">Aktion</Th>
          </tr>
        </thead>
        <tbody>
          {sortedAds.map((ad, i) => {
            const isDraft = !ad.id && !ad.is_archived;
            const isSelected = selectedFiles.has(ad.file);
            const adStats = statsFor(ad, statsData);
            const expiring = isExpiringSoon(ad, adStats);
            const expired = isExpired(ad, adStats);
            const expiry = getExpiryDate(ad, adStats);
            const shippingHint = shippingReviewHint(ad);
            const thumbProps = ad.first_image && ad.file
              ? thumbImageProps(ad.file, ad.first_image, saveData, '40px', true)
              : null;

            const warnings = rowWarnings(ad);
            const rowCls = [
              isSelected ? styles.rowSelected : '',
              isDraft ? styles.rowDraft : '',
              // Reserved on KA stays greyed out even while "Reservierung aufheben" has already
              // flipped the local flag — only the bot's confirmation makes it live again.
              ad.active === false || isReserved(ad, adStats) ? styles.rowInactive : '',
              expiring ? styles.rowExpiring : '',
              expired ? styles.rowExpired : '',
              ad.is_orphaned ? styles.rowOrphaned : '',
              ad.is_changed ? styles.rowChanged : '',
              isReserved(ad, adStats) ? styles.rowReserved : '',
              // A hint (fee, catalog) marks the whole row instead of a warning icon
              warnings.length > 0 ? styles.rowWarning : '',
            ].filter(Boolean).join(' ');

            return (
              <Tr
                key={ad.file}
                className={rowCls}
                title={warnings.length > 0 ? warnings.join('\n') : undefined}
                animateDelay={Math.min(i * 30, 450)}
                clickable
                onClick={(e) => handleRowClick(ad, e)}
              >
                {/* Title + thumb */}
                <Td strong sticky="start" className={`${styles.tdTitle}${isSelected ? ` ${styles.tdStickySelected}` : ''}`}>
                  <div className={styles.titleWrap}>
                    <SelectCheck
                      checked={isSelected}
                      onClick={(e) => { e.stopPropagation(); onSelect(ad.file); }}
                      aria-label={isSelected ? 'Auswahl entfernen' : 'Anzeige auswählen'}
                    />
                    <Thumb variant="row" {...thumbProps} className={styles.thumb}>
                      {ad.images > 0 && (
                        <span className={styles.thumbCount}>{ad.images}</span>
                      )}
                    </Thumb>
                    <div className={styles.titleText}>
                      <div className={styles.nameRow}>
                        <div className={styles.name} title={ad.title}>{ad.title || '(Ohne Titel)'}</div>
                        {warnings.length > 0 && <span className="srOnly">, Hinweise: {warnings.join('. ')}</span>}
                      </div>
                      {/* Sub-line: category only (shipping has its own column; phones show the meta chips below) */}
                      {ad.category && <div className={styles.titleSub}>{catName(ad.category)}</div>}
                      {(ad.shipping_type || adStats) && (
                        <div className={styles.mobileMeta}>
                          <AdMetaChips ad={ad} stats={adStats} />
                        </div>
                      )}
                    </div>
                  </div>
                </Td>

                <Td nowrap>{formatPrice(ad)}</Td>

                <Td nowrap align="center">
                  <AprBadge ad={ad} />
                  {!ad.auto_price_reduction?.enabled && '–'}
                </Td>

                <Td hideNarrow nowrap align="center">
                  {ad.republication_interval ? `${ad.republication_interval}d` : '–'}
                </Td>

                <Td hideNarrow truncate className={styles.tdCategory} title={unknownCategoryTitle(catName(ad.category), ad.category)}>{ad.category ? catName(ad.category) : '–'}</Td>

                <Td hideNarrow nowrap>
                  <div className={styles.statusStack}>
                    {(() => {
                      const label = getStatusLabel(ad, adStats);
                      const catalogLabel = catalogSecondaryLabel(ad, label);
                      return (
                        <>
                          <Badge dot variant={getStatusVariant(label)} title={statusTitle(ad, label, adStats)}>{label}</Badge>
                          {catalogLabel && <Badge dot variant={getStatusVariant(catalogLabel)} title={statusTitle(ad, catalogLabel, adStats)}>{catalogLabel}</Badge>}
                        </>
                      );
                    })()}
                    {shippingHint && <Badge variant="warning" title={shippingHint}>{SHIPPING_REVIEW_LABEL}</Badge>}
                    {ad.ka_draft && <KaDraftBadge mark={ad.ka_draft} />}
                    <AdWarningIcon file={ad.file} lines={adWarningLines(fees.notices[ad.file], ad.catalog_issues)} />
                  </div>
                </Td>

                <Td hideNarrow nowrap><ShippingCell ad={ad} /></Td>

                <Td hideNarrow nowrap align="center">{adStats?.views ?? 0}</Td>
                <Td hideNarrow nowrap align="center">{adStats?.watchlist ?? 0}</Td>

                <Td hideNarrow nowrap>
                  {ad.created_on ? formatDay(ad.created_on) : '–'}
                </Td>

                <Td hideNarrow nowrap>
                  {ad.updated_on ? formatDay(ad.updated_on) : '–'}
                </Td>

                <Td hideNarrow nowrap title={expiry ? expiryTitle(expiry, ad) : undefined}>
                  {expiry ? formatKaDate(expiry.date) : '–'}
                  {expiry?.source === 'estimate' && <span className={styles.estimateMark}>{ESTIMATE_MARK}</span>}
                </Td>

                <Td actions sticky="end" className={`${styles.tdActions}${isSelected ? ` ${styles.tdStickySelected}` : ''}`}>
                  <Button
                    variant="ghost"
                    size="iconSm"
                    onClick={(e) => { e.stopPropagation(); toggleMenu(ad, e); }}
                    title="Aktionen"
                    aria-label="Aktionen"
                  ><UiIcon name="more" size={14} /></Button>

                  {openMenu === ad.file && menuPos && (
                    <DropdownMenu
                      items={buildMenuItems(ad)}
                      pos={menuPos}
                      onClose={() => setOpenMenu(null)}
                    />
                  )}
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </TableCard>
    )}
    {phone && openMenu && menuPos && (() => {
      const menuAd = sortedAds.find((a) => a.file === openMenu);
      return menuAd ? <DropdownMenu items={buildMenuItems(menuAd)} pos={menuPos} onClose={() => setOpenMenu(null)} /> : null;
    })()}
      {templateAd && (
        <SaveAsTemplateModal
          open={!!templateAd}
          onClose={() => setTemplateAd(null)}
          adFile={templateAd.file}
          adTitle={templateAd.title}
        />
      )}
    </>
  );
}
