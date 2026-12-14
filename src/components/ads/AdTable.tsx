'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsPhone } from '@/hooks/useIsPhone';
import { useIsWide } from '@/hooks/useIsWide';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { Badge, Button, DropdownMenu, PriceTag, SelectCheck, Table, TableCard, Td, Th, Thumb, Tr, UiIcon } from '@/components/ui';
import { useAdStats } from '@/hooks/useAdStats';
import { useAdMenuBuilder } from '@/hooks/useAdMenuBuilder';
import { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
import { nextSortDir, sortItems, useSort } from '@/hooks/useSort';
import type { SortDir } from '@/hooks/useSort';
import type { AdListItem } from '@/types/ad';
import { isExpired, isExpiringSoon, isReserved, getExpiryDate, getNextRepubDate, formatKaDate, expiryTitle, ESTIMATE_MARK, getStatusLabel, getStatusVariant, statusBadgeText, catalogSecondaryLabel, statusTitle, statsFor, STATUS_ORDER, SHIPPING_REVIEW_LABEL, shippingReviewHint } from '@/lib/ads/status';
import { aprRoom, getCurrentPrice } from '@/lib/ads/pricing';
import { adPerformance, type AdPerformance } from '@/lib/dashboard/ad-performance';
import { adPriceDisplay } from '@/lib/ads/price-display';
import { formatDay } from '@/lib/format-date';
import { formatDecimal1, formatEuro, formatEuroExact, formatPercent1, formatSignedPercent } from '@/lib/format-number';
import type { AdStatsEntry } from '@/types/stats';
import { SaveAsTemplateModal } from './SaveAsTemplateModal';
import { adEditHref } from '@/lib/ads/links';
import { adWarningLines } from '@/lib/ads/ad-warnings';
import { useAdFees } from '@/hooks/useAdFees';
import { useSaveData } from '@/hooks/useSaveData';
import { thumbImageProps } from '@/lib/images/thumb-url';
import { AprBadge } from './AprBadge';
import { KaDraftBadge } from './KaDraftBadge';
import { AD_COLUMNS, AD_COLUMN_GROUPS, DEFAULT_HIDDEN_COLUMNS, canHideColumn, columnLabel, parseHiddenColumns, parseColumnOrder } from './table-columns';
import { moveItem } from '@/lib/array-move';
import type { AdColumnKey } from './table-columns';
import { readHiddenColumns, readKnownColumns, storeHiddenColumns, storeKnownColumns, readStoredColumnOrder, storeColumnOrder } from '@/lib/ads/view-persist';
import { AdMetaChips, shippingSizeLabel } from './AdMetaChips';
import { AdWarningIcon } from './AdWarningIcon';
import styles from './AdTable.module.scss';
import { AdPhoneList } from './AdPhoneList';

export type AdSortKey = 'title' | 'price' | 'apr' | 'apr_room' | 'reposts' | 'reductions' | 'category' | 'shipping_type' | 'created_on' | 'updated_on' | 'status' | 'views' | 'views_trend' | 'watchlist' | 'expires_at' | 'republication_interval' | 'next_repub' | 'ka_order' | 'days_online' | 'views_per_day' | 'replies' | 'watch_rate' | 'reply_rate' | 'ka_suggestion' | 'gap';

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

// Fixed px widths of the data columns; must stay in sync with the ≥561px media block in
// AdTable.module.scss (the table's minWidth is the sum of the visible ones).
/** CSS-module class per data column head (fixed widths in the ≥561px block). */
const HEAD_CLASSES: Record<AdColumnKey, string> = {
  price: 'thPrice', apr: 'thApr', apr_room: 'thAprRoom', reposts: 'thReposts',
  reductions: 'thReductions', republication_interval: 'thInterval', next_repub: 'thNextRepub',
  category: 'thCategory', status: 'thStatus', shipping_type: 'thShipping', views: 'thViews',
  views_trend: 'thViewsTrend', watchlist: 'thWatchlist', ka_order: 'thKaOrder',
  created_on: 'thCreated', updated_on: 'thUpdated', expires_at: 'thExpires',
  days_online: 'thDaysOnline', views_per_day: 'thViewsPerDay', replies: 'thReplies',
  watch_rate: 'thWatchRate', reply_rate: 'thReplyRate', ka_suggestion: 'thKaSuggestion', gap: 'thGap',
};

const COLUMN_WIDTHS: Record<AdColumnKey, number> = {
  price: 95, apr: 88, apr_room: 120, reposts: 115, reductions: 135, republication_interval: 125,
  next_repub: 150, category: 190, status: 112, shipping_type: 120, views: 115, views_trend: 170,
  watchlist: 130, ka_order: 125, created_on: 120, updated_on: 150, expires_at: 105,
  days_online: 150, views_per_day: 155, replies: 160, watch_rate: 140, reply_rate: 165,
  ka_suggestion: 175, gap: 125,
};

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

/** The performance figures each key sorts by; one place for sort, cells and missing checks. */
const PERFORMANCE_VALUE: Partial<Record<AdSortKey, (p: AdPerformance) => number | null>> = {
  days_online: (p) => p.days,
  views_per_day: (p) => p.viewsPerDay,
  replies: (p) => p.replies,
  watch_rate: (p) => p.watchRate,
  reply_rate: (p) => p.replyRate,
  ka_suggestion: (p) => p.recommended,
  gap: (p) => p.gap,
};

export interface StatsMap { ads: Record<string, AdStatsEntry>; last_updated?: string | null }
export function makeCompare(statsData: StatsMap | undefined) {
  return (a: AdListItem, b: AdListItem, key: AdSortKey): number => {
    const as = statsFor(a, statsData);
    const bs = statsFor(b, statsData);
    if (key === 'views') return (as?.views ?? -1) - (bs?.views ?? -1);
    if (key === 'watchlist') return (as?.watchlist ?? -1) - (bs?.watchlist ?? -1);
    if (key === 'reposts') return (a.repost_count ?? 0) - (b.repost_count ?? 0);
    if (key === 'reductions') return (a.price_reduction_count ?? 0) - (b.price_reduction_count ?? 0);
    if (key === 'views_trend') return (viewsTrend(a, statsData) ?? -1) - (viewsTrend(b, statsData) ?? -1);
    // Kleinanzeigen's own listing order at the last sync; ads it did not list go last
    if (key === 'ka_order') return (as?.ka_order ?? Number.MAX_SAFE_INTEGER) - (bs?.ka_order ?? Number.MAX_SAFE_INTEGER);
    if (key === 'expires_at') {
      const at = getExpiryDate(a, as)?.date.getTime() ?? 0;
      const bt = getExpiryDate(b, bs)?.date.getTime() ?? 0;
      return at - bt;
    }
    // Performance per online day (age, rates, recommendation) — rows without the figure sort last
    const valueOf = PERFORMANCE_VALUE[key];
    if (valueOf) {
      const x = valueOf(adPerformance(a, statsData));
      const y = valueOf(adPerformance(b, statsData));
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return x - y;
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

/** Views gained since the previous recorded day (server-computed `views_delta_1d`); null when absent. */
export function viewsTrend(ad: AdListItem, statsData: StatsMap | undefined): number | null {
  return statsFor(ad, statsData)?.views_delta_1d ?? null;
}

/** Ads without a value for the key (no price, no statistics, no active reduction, no date): last in both directions. */
export function makeIsMissing(statsData: StatsMap | undefined) {
  return (ad: AdListItem, key: AdSortKey): boolean => {
    switch (key) {
      case 'price': return ad.price_type !== 'GIVE_AWAY' && (getCurrentPrice(ad) ?? ad.price) == null;
      case 'apr_room': return aprRoom(ad) === null;
      case 'reposts': return (ad.repost_count ?? 0) === 0;
      case 'reductions': return (ad.price_reduction_count ?? 0) === 0;
      case 'views':
      case 'watchlist': return !statsFor(ad, statsData);
      case 'views_trend': return viewsTrend(ad, statsData) === null;
      // ka_order only exists on entries of the last own sync (not on drafts, orphans or the sync-status fallback)
      case 'ka_order': return statsFor(ad, statsData)?.ka_order === undefined;
      case 'expires_at': return !getExpiryDate(ad, statsFor(ad, statsData));
      case 'next_repub': return !getNextRepubDate(ad);
      case 'created_on': return !ad.created_on;
      case 'updated_on': return !ad.updated_on;
      case 'republication_interval': return ad.republication_interval == null;
      case 'days_online': return adPerformance(ad, statsData).days === null;
      case 'views_per_day': return adPerformance(ad, statsData).viewsPerDay === null;
      case 'replies': return !statsFor(ad, statsData);
      case 'watch_rate': return adPerformance(ad, statsData).watchRate === null;
      case 'reply_rate': return adPerformance(ad, statsData).replyRate === null;
      case 'ka_suggestion': return adPerformance(ad, statsData).recommended === null;
      case 'gap': return adPerformance(ad, statsData).gap === null;
      default: return false;
    }
  };
}

export function AdTable({ ads, selectedFiles, onSelect, selectMode = false, sortKey: controlledKey, sortDir: controlledDir, onSortChange }: AdTableProps) {
  const router = useRouter();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number; maxHeight?: number } | null>(null);
  // The ⋮ button of the row whose menu is open: a scroll closes the menu only when it moves this button
  const menuAnchorRef = useRef<HTMLElement | null>(null);
  const [templateAd, setTemplateAd] = useState<{ file: string; title: string } | null>(null);
  const [hiddenColumns, setHiddenColumns] = useState<AdColumnKey[]>(DEFAULT_HIDDEN_COLUMNS);
  const [columnOrder, setColumnOrder] = useState<AdColumnKey[]>(AD_COLUMNS.map((c) => c.key));
  const [dragOverKey, setDragOverKey] = useState<AdColumnKey | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [columnsPos, setColumnsPos] = useState<{ top?: number; bottom?: number; right: number; maxHeight?: number } | null>(null);
  const columnsBtnRef = useRef<HTMLButtonElement>(null);
  const dragKey = useRef<AdColumnKey | null>(null);
  // Restore the stored column choice and order once on mount; an absent/empty store means the default view
  useEffect(() => {
    setHiddenColumns(parseHiddenColumns(readHiddenColumns(), readKnownColumns()));
    setColumnOrder(parseColumnOrder(readStoredColumnOrder()) ?? AD_COLUMNS.map((c) => c.key));
  }, []);
  const isColumnHidden = useCallback((key: AdColumnKey) => hiddenColumns.includes(key), [hiddenColumns]);
  // Toggle a column; the last visible data column stays (guard) and the choice is persisted
  // together with the keys it was made with, so columns added later start hidden
  const toggleColumn = useCallback((key: AdColumnKey) => {
    setHiddenColumns((prev) => {
      if (!prev.includes(key) && !canHideColumn(key, prev)) return prev;
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      storeHiddenColumns(next);
      storeKnownColumns(AD_COLUMNS.map((c) => c.key));
      return next;
    });
  }, []);
  // Visible data columns in the user's dragged order — header and body cells both map over it
  const orderedVisible = useMemo(
    () => columnOrder.filter((k) => !hiddenColumns.includes(k)),
    [columnOrder, hiddenColumns],
  );
  const handleHeadDragStart = useCallback((key: AdColumnKey) => (e: React.DragEvent) => {
    dragKey.current = key;
    // WebKit/Firefox only start a drag when data is set
    e.dataTransfer.setData('text/plain', key);
    e.dataTransfer.effectAllowed = 'move';
  }, []);
  const handleHeadDragOver = useCallback((key: AdColumnKey) => (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverKey(key);
  }, []);
  const handleHeadDrop = useCallback((key: AdColumnKey) => () => {
    const from = dragKey.current;
    dragKey.current = null;
    setDragOverKey(null);
    if (!from || from === key) return;
    setColumnOrder((prev) => {
      const fromIdx = prev.indexOf(from);
      const toIdx = prev.indexOf(key);
      const next = moveItem(prev, fromIdx, toIdx);
      storeColumnOrder(next);
      return next;
    });
  }, []);
  const toggleColumnsMenu = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (columnsOpen) {
      setColumnsOpen(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const flipUp = spaceBelow < 300 && spaceAbove > spaceBelow;
    setColumnsPos(flipUp
      ? { bottom: window.innerHeight - rect.top + 4, right: window.innerWidth - rect.right, maxHeight: spaceAbove }
      : { top: rect.bottom + 4, right: window.innerWidth - rect.right, maxHeight: spaceBelow },
    );
    setColumnsOpen(true);
  }, [columnsOpen]);

  // The last visible data column absorbs the card's surplus so no fixed column ever stretches.
  const flexColumn = useMemo(() => orderedVisible[orderedVisible.length - 1] ?? null, [orderedVisible]);
  // Minimum table width: fixed title + action column + the visible data columns' widths. The flex column renders
  // auto and absorbs any surplus; its own width is its floor, so its head (text + sort arrow) always fits.
  const tableMinWidth = useMemo(() => 320 + 80 + orderedVisible.reduce((sum, k) => sum + COLUMN_WIDTHS[k], 0), [orderedVisible]);
  // Data-column head class: the last visible one also gets the flex class (absorbs the surplus)
  const thCls = useCallback((key: AdColumnKey, base: string) =>
    key === flexColumn ? `${base} ${styles.thFlex}` : base, [flexColumn]);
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

  // Column header in the dragged order; every data column is draggable by its head.
  // The drop target is highlighted while a head hovers over it.
  const renderHeadCell = useCallback((key: AdColumnKey): React.JSX.Element => {
    const explain: Partial<Record<AdColumnKey, string>> = {
      views_trend: 'Aufrufe seit dem letzten aufgezeichneten Tag',
      days_online: 'Ganze Tage seit Aktivierung auf Kleinanzeigen',
      views_per_day: 'Aufrufe geteilt durch die Tage online',
      watch_rate: 'Merkliste je Aufruf',
      reply_rate: 'Nachrichten je Aufruf',
      ka_suggestion: 'Preisvorschlag von Kleinanzeigen',
      gap: 'Abstand deines Preises zum Vorschlag von Kleinanzeigen',
    };
    const headProps = {
      align: key === 'category' ? undefined : ('center' as const),
      className: thCls(key, styles[HEAD_CLASSES[key]]),
      onSort: () => handleSort(key as AdSortKey),
      sortIcon: activeSortIcon(key as AdSortKey),
      draggable: true,
      onDragStart: handleHeadDragStart(key),
      onDragOver: handleHeadDragOver(key),
      onDrop: handleHeadDrop(key),
      onDragEnd: () => setDragOverKey(null),
      title: explain[key] ?? 'Ziehen zum Umsortieren',
      'data-dragover': dragOverKey === key ? '' : undefined,
    };
    switch (key) {
      case 'reposts': case 'reductions': case 'republication_interval': case 'next_repub':
      case 'category': case 'status': case 'shipping_type': case 'views': case 'views_trend':
      case 'watchlist': case 'ka_order': case 'created_on': case 'updated_on': case 'expires_at':
      case 'days_online': case 'views_per_day': case 'replies': case 'watch_rate':
      case 'reply_rate': case 'ka_suggestion': case 'gap':
        return <Th key={key} hideNarrow {...headProps}>{columnLabel(key)}</Th>;
      default:
        return <Th key={key} {...headProps}>{columnLabel(key)}</Th>;
    }
  }, [thCls, handleSort, activeSortIcon, handleHeadDragStart, handleHeadDragOver, handleHeadDrop, dragOverKey]);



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
    menuAnchorRef.current = e.currentTarget;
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
  // Below 768px the mobile block (min-width: 0, three columns) must win — the inline
  // minWidth of the visible-column sum would override it, so gate it to wide screens.
  const wide = useIsWide();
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
      <Table className={styles.table} style={wide ? { minWidth: tableMinWidth } : undefined}>
        <thead>
          <tr>
            <Th sticky="start" className={styles.thTitle} onSort={() => handleSort('title')} sortIcon={activeSortIcon('title')}>
              Anzeige
            </Th>
            {orderedVisible.map((key) => renderHeadCell(key))}
            <Th actions sticky="end">
              <div className={styles.actionsHead}>
                <span className={styles.actionsHeadLabel}>Aktion</span>
                <Button
                  ref={columnsBtnRef}
                  variant="ghost"
                  size="iconSm"
                  className={styles.columnsBtn}
                  onClick={toggleColumnsMenu}
                  title="Spalten ein-/ausblenden"
                  aria-label="Spalten ein-/ausblenden"
                  aria-expanded={columnsOpen}
                ><UiIcon name="more" size={14} /></Button>
              </div>
            </Th>
          </tr>
        </thead>
        <tbody>
          {sortedAds.map((ad, i) => {
            const isDraft = !ad.id && !ad.is_archived;
            const isSelected = selectedFiles.has(ad.file);
            const adStats = statsFor(ad, statsData);
            const perf = adPerformance(ad, statsData);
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

              // Data cell of one row, matching the header's order
    const renderDataCell = (key: AdColumnKey): React.JSX.Element => {
      switch (key) {
        case 'price': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" nowrap>{formatPrice(ad)}</Td>;
        case 'apr': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" nowrap>
            <AprBadge ad={ad} />
            {!ad.auto_price_reduction?.enabled && '–'}
          </Td>
        );
        case 'apr_room': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" nowrap>
            {(() => { const room = aprRoom(ad); return room != null ? formatEuroExact(room) : '–'; })()}
          </Td>
        );
        case 'reposts': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>{ad.repost_count ?? 0}</Td>;
        case 'reductions': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>{ad.price_reduction_count ?? 0}</Td>;
        case 'republication_interval': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>
            {ad.republication_interval ? `${ad.republication_interval}d` : '–'}
          </Td>
        );
        case 'next_repub': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>
            {(() => { const d = getNextRepubDate(ad); return d ? formatDay(d.toISOString()) : '–'; })()}
          </Td>
        );
        case 'category': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} hideNarrow truncate className={styles.tdCategory} title={unknownCategoryTitle(catName(ad.category), ad.category)}>
            {ad.category ? catName(ad.category) : '–'}
          </Td>
        );
        case 'status': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>
            <div className={styles.statusStack}>
              {(() => {
                const label = getStatusLabel(ad, adStats);
                const catalogLabel = catalogSecondaryLabel(ad, label);
                return (
                  <>
                    <Badge dot variant={getStatusVariant(label)} title={statusTitle(ad, label, adStats)}>{statusBadgeText(ad, label)}</Badge>
                    {catalogLabel && <Badge dot variant={getStatusVariant(catalogLabel)} title={statusTitle(ad, catalogLabel, adStats)}>{catalogLabel}</Badge>}
                  </>
                );
              })()}
              {shippingHint && <Badge variant="warning" title={shippingHint}>{SHIPPING_REVIEW_LABEL}</Badge>}
              {ad.ka_draft && <KaDraftBadge mark={ad.ka_draft} />}
              <AdWarningIcon file={ad.file} lines={adWarningLines(fees.notices[ad.file], ad.catalog_issues)} />
            </div>
          </Td>
        );
        case 'shipping_type': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap><ShippingCell ad={ad} /></Td>;
        case 'views': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>{adStats?.views ?? 0}</Td>;
        case 'views_trend': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap title="Aufrufe seit dem letzten aufgezeichneten Tag">
            {(() => { const t = viewsTrend(ad, statsData); return t == null ? '–' : `${t > 0 ? '+' : ''}${t} Aufrufe`; })()}
          </Td>
        );
        case 'watchlist': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>{adStats?.watchlist ?? 0}</Td>;
        case 'ka_order': return <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>{adStats?.ka_order ?? '–'}</Td>;
        case 'created_on': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>
            {ad.created_on ? formatDay(ad.created_on) : '–'}
          </Td>
        );
        case 'updated_on': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap>
            {ad.updated_on ? formatDay(ad.updated_on) : '–'}
          </Td>
        );
        case 'expires_at': return (
          <Td key={key} data-dragover={dragOverKey === key ? '' : undefined} align="center" hideNarrow nowrap title={expiry ? expiryTitle(expiry, ad) : undefined}>
            {expiry ? formatKaDate(expiry.date) : '–'}
            {expiry?.source === 'estimate' && <span className={styles.estimateMark}>{ESTIMATE_MARK}</span>}
          </Td>
        );
        case 'days_online': return <Td key={key} align="center" hideNarrow nowrap>{perf.days ?? '–'}</Td>;
        case 'views_per_day': return <Td key={key} align="center" hideNarrow nowrap>{perf.viewsPerDay === null ? '–' : formatDecimal1(perf.viewsPerDay)}</Td>;
        case 'replies': return <Td key={key} align="center" hideNarrow nowrap>{perf.replies}</Td>;
        case 'watch_rate': return <Td key={key} align="center" hideNarrow nowrap>{perf.watchRate === null ? '–' : formatPercent1(perf.watchRate)}</Td>;
        case 'reply_rate': return <Td key={key} align="center" hideNarrow nowrap>{perf.replyRate === null ? '–' : formatPercent1(perf.replyRate)}</Td>;
        case 'ka_suggestion': return <Td key={key} align="center" hideNarrow nowrap>{perf.recommended === null ? '–' : formatEuro(perf.recommended)}</Td>;
        case 'gap': return (
          <Td key={key} align="center" hideNarrow nowrap>
            {perf.gap === null ? '–' : <Badge variant={perf.gapTone === 'red' ? 'danger' : perf.gapTone === 'yellow' ? 'warning' : 'success'}>{formatSignedPercent(perf.gap)}</Badge>}
          </Td>
        );
        default: return <Td key={key} align="center" hideNarrow nowrap>–</Td>;
      }
    };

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

                {orderedVisible.map((key) => renderDataCell(key))}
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
                      anchorRef={menuAnchorRef}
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
    {!phone && columnsOpen && columnsPos && (
      <DropdownMenu
        items={AD_COLUMN_GROUPS.flatMap((group, gi) => [
          { label: group.label, heading: true as const },
          ...group.keys.map((key) => ({
            label: columnLabel(key),
            checked: !hiddenColumns.includes(key),
            disabled: !hiddenColumns.includes(key) && !canHideColumn(key, hiddenColumns),
            onToggle: () => toggleColumn(key),
            keepOpen: true as const,
          })),
        ])}
        pos={columnsPos}
        anchorRef={columnsBtnRef}
        onClose={() => setColumnsOpen(false)}
      />
    )}
    {phone && openMenu && menuPos && (() => {
      const menuAd = sortedAds.find((a) => a.file === openMenu);
      return menuAd ? <DropdownMenu items={buildMenuItems(menuAd)} pos={menuPos} anchorRef={menuAnchorRef} onClose={() => setOpenMenu(null)} /> : null;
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
