'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { Badge, FieldHint, PageLoader, Panel, SearchField, ShowMoreList, Table, TableCard, Td, Th, Tr, UiIcon } from '@/components/ui';
import type { BadgeVariant, UiIconName } from '@/components/ui';
import {
  adValue, daysOnline, formatDay, formatDecimal1, formatEuro, formatInt, formatPercent1, formatSignedPercent, loadAdHistory, parseKaDate, priceGapRows, useSort,
  type AdListItem, type AdStatsEntry, type AdStatsHistoryEntry, type GapTone, type WidgetSize,
} from '../sdk';
import styles from './StatsSection.module.scss';

interface StatsSectionProps {
  stats: Record<string, AdStatsEntry>;
  adNames?: Record<string, string>;
  /** The ads, for the price gap column of the large table. */
  ads?: AdListItem[];
  /** `s`: the compact list (the table renders its medium layout); `m`: five columns; `l`: the full table. */
  size: WidgetSize;
  /** `table` (default): rows as a table; `list`: rows as a list with the figures beside the title. */
  look?: 'table' | 'list';
}

interface StatsRow {
  adId: string;
  title: string;
  state: string;
  replies: number;
  views: number;
  watchlist: number;
  activated_at: string | null;
  expires_at: string | null;
  /** Whole days since activation; null without a parseable activation date. */
  days: number | null;
  /** Views per day online; null without days. */
  viewsPerDay: number | null;
  /** Watchlist share of the views in percent; null without views. */
  watchRate: number | null;
  /** Message share of the views in percent; null without views. */
  replyRate: number | null;
  /** Photos of the ad; null without the ad's file. */
  images: number | null;
  /** Current price; null without the ad's file or a price. */
  price: number | null;
  /** Kleinanzeigen's recommended price; null without a stored suggestion. */
  recommended: number | null;
  /** Percent above Kleinanzeigen's recommendation; null without a usable pair. */
  gap: number | null;
  gapTone: GapTone;
  gapTitle?: string;
}

type SortKey = 'title' | 'state' | 'replies' | 'views' | 'watchlist' | 'days' | 'viewsPerDay' | 'watchRate' | 'replyRate' | 'images' | 'price' | 'recommended' | 'gap' | 'activated_at' | 'expires_at';

const GAP_BADGE: Record<GapTone, BadgeVariant> = { red: 'danger', yellow: 'warning', green: 'success' };

const HISTORY_DAYS = 14;

function compareDMY(a: string | null, b: string | null): number {
  const at = parseKaDate(a)?.getTime() ?? null;
  const bt = parseKaDate(b)?.getTime() ?? null;
  if (at === null && bt === null) return 0;
  if (at === null) return 1;
  if (bt === null) return -1;
  return at - bt;
}

const STATE_ORDER: Record<string, number> = { active: 0, paused: 1 };

/** Numeric compare where rows without the figure sort last, ties fall back to the title. */
const compareNum = (a: number | null, b: number | null, aTitle: string, bTitle: string): number => {
  if (a === null && b === null) return aTitle.localeCompare(bTitle);
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b || aTitle.localeCompare(bTitle);
};

const compareStatsFn = (a: StatsRow, b: StatsRow, key: SortKey): number => {
  switch (key) {
    case 'state':
      return (STATE_ORDER[a.state] ?? 2) - (STATE_ORDER[b.state] ?? 2);
    case 'replies':
      return a.replies - b.replies;
    case 'views':
      return a.views - b.views;
    case 'watchlist':
      return a.watchlist - b.watchlist;
    case 'days':
      return compareNum(a.days, b.days, a.title, b.title);
    case 'viewsPerDay':
      return compareNum(a.viewsPerDay, b.viewsPerDay, a.title, b.title);
    case 'watchRate':
      return compareNum(a.watchRate, b.watchRate, a.title, b.title);
    case 'replyRate':
      return compareNum(a.replyRate, b.replyRate, a.title, b.title);
    case 'images':
      return compareNum(a.images, b.images, a.title, b.title);
    case 'price':
      return compareNum(a.price, b.price, a.title, b.title);
    case 'recommended':
      return compareNum(a.recommended, b.recommended, a.title, b.title);
    case 'activated_at':
      return compareDMY(a.activated_at, b.activated_at);
    case 'expires_at':
      return compareDMY(a.expires_at, b.expires_at);
    case 'gap':
      // Ads without a recommendation count as the lowest gap
      return (a.gap ?? Number.NEGATIVE_INFINITY) - (b.gap ?? Number.NEGATIVE_INFINITY);
    default:
      return a.title.localeCompare(b.title);
  }
};

function stateBadgeVariant(state: string): BadgeVariant {
  if (state === 'active') return 'success';
  if (state === 'paused') return 'muted';
  if (state === 'expired') return 'danger';
  return 'warning';
}

function stateLabel(state: string): string {
  if (state === 'active') return 'Aktiv';
  if (state === 'paused') return 'Pausiert';
  if (state === 'expired') return 'Abgelaufen';
  return state;
}

function StatusDot({ state }: { state: string }) {
  return <span className={styles.statusDot} data-state={state} data-tone={stateBadgeVariant(state)} title={stateLabel(state)} role="img" aria-label={stateLabel(state)} />;
}

const METRIC_LABEL = { views: 'Aufrufe', watchlist: 'Merkliste', replies: 'Nachrichten' } as const;

/** One figure of a list row; the small list shows the views as a bare number, wider ones add an icon. */
function ListMetric({ metric, value, icon }: { metric: keyof typeof METRIC_LABEL; value: number; icon?: UiIconName }) {
  return (
    <span className={styles.compactMetric} data-metric={metric} title={METRIC_LABEL[metric]} aria-label={`${value} ${METRIC_LABEL[metric]}`}>
      {icon && <UiIcon name={icon} size={null} className={styles.compactMetricIcon} />}
      {formatInt(value)}
    </span>
  );
}

function AdStatsHistory({ adId, size }: { adId: string; size: StatsSectionProps['size'] }) {
  const withDates = size === 'l';
  const [history, setHistory] = useState<Array<[string, AdStatsHistoryEntry]> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    loadAdHistory(adId)
      .then((history) => {
        const cutoff = Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
        const entries = Object.entries(history)
          .filter(([date]) => new Date(date).getTime() >= cutoff)
          .sort(([a], [b]) => b.localeCompare(a));
        setHistory(entries);
      })
      .catch(() => setHistory([]))
      .finally(() => setLoading(false));
  }, [adId]);

  if (loading) return <PageLoader />;
  if (!history || history.length === 0) {
    return (
      <div className={styles.noData}>
        Keine Verlaufsdaten für die letzten {HISTORY_DAYS} Tage
      </div>
    );
  }

  return (
    <div className={styles.historyScroll}>
      <Table className={`${styles.historyTable} ${withDates ? '' : styles.sizeM}`}>
        <colgroup>
          <col className={styles.colTitle} />
          <col className={styles.colStatus} />
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colNum} />}
          <col className={styles.colNum} />
          <col className={styles.colNum} />
          <col className={styles.colNum} />
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colNum} />}
          {withDates && <col className={styles.colDate} />}
          {withDates && <col className={styles.colDate} />}
        </colgroup>
        <thead>
          <tr>
            <Th colSpan={2}>Datum</Th>
            {withDates && <Th />}
            {withDates && <Th />}
            <Th align="center">Nachr.</Th>
            <Th align="center">Aufrufe</Th>
            <Th align="center">Merkliste</Th>
            {withDates && <Th />}
            {withDates && <Th />}
            {withDates && <Th />}
            {withDates && <Th />}
            {withDates && <Th />}
            {withDates && <Th />}
            {withDates && <Th />}
            {withDates && <Th>Endet am</Th>}
          </tr>
        </thead>
        <tbody>
          {history.map(([date, entry]) => (
            <Tr key={date}>
              <Td colSpan={2}>{formatDay(date)}</Td>
              {withDates && <Td />}
              {withDates && <Td />}
              <Td align="center">{entry.replies}</Td>
              <Td align="center">{entry.views}</Td>
              <Td align="center">{entry.watchlist}</Td>
              {withDates && <Td />}
              {withDates && <Td />}
              {withDates && <Td />}
              {withDates && <Td />}
              {withDates && <Td />}
              {withDates && <Td />}
              {withDates && <Td />}
              {withDates && <Td>{entry.expires_at ?? '–'}</Td>}
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

export function StatsSection({ stats, adNames, ads, size: requestedSize, look = 'table' }: StatsSectionProps) {
  // The table look always shows every column: a narrow cell scrolls it sideways instead of dropping columns.
  const size = look === 'table' ? 'l' : requestedSize;
  const withDates = look === 'table';
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const gapRows = useMemo(() => new Map(priceGapRows(ads ?? [], { ads: stats }).map((g) => [String(g.ad.id), g])), [ads, stats]);
  const adsById = useMemo(() => new Map((ads ?? []).filter((ad) => ad.id != null).map((ad) => [String(ad.id), ad])), [ads]);
  const rows = useMemo<StatsRow[]>(() =>
    Object.entries(stats).map(([adId, s]) => {
      const g = gapRows.get(adId);
      const ad = adsById.get(adId);
      const days = daysOnline(s.activated_at);
      return {
        adId,
        title: adNames?.[adId] ?? s.title ?? ad?.title ?? adId,
        state: s.state || 'unknown',
        replies: s.replies ?? 0,
        views: s.views,
        watchlist: s.watchlist,
        activated_at: s.activated_at,
        expires_at: s.expires_at,
        days,
        viewsPerDay: days === null ? null : s.views / days,
        watchRate: s.views > 0 ? (s.watchlist / s.views) * 100 : null,
        replyRate: s.views > 0 ? ((s.replies ?? 0) / s.views) * 100 : null,
        images: ad?.images ?? null,
        price: ad ? adValue(ad) || null : null,
        recommended: g?.suggestion.recommended ?? null,
        gap: g?.gap ?? null,
        gapTone: g?.tone ?? 'green',
        gapTitle: g ? `${formatEuro(g.price)} · Kleinanzeigen empfiehlt ${formatEuro(g.suggestion.recommended)}` : undefined,
      };
    }),
    [stats, adNames, gapRows, adsById],
  );

  const needle = query.trim().toLowerCase();
  const found = useMemo(() => (needle ? rows.filter((r) => r.title.toLowerCase().includes(needle)) : rows), [rows, needle]);
  const { sorted, handleSort, sortIcon } = useSort<StatsRow, SortKey>(found, 'title', compareStatsFn);

  const toggle = useCallback((adId: string) => {
    setExpandedId(prev => (prev === adId ? null : adId));
  }, []);

  if (rows.length === 0) {
    return (
      <Panel title="Anzeigen auf Kleinanzeigen">
        <FieldHint>Daten werden nach dem nächsten Bot-Lauf verfügbar.</FieldHint>
      </Panel>
    );
  }

  const compact = look === 'list' && size === 's';
  // Table: the search sits beside the title on l, on its own line on m, and s has none.
  // List: every size keeps its search (in the head on l, as a block below).
  const hasSearch = look === 'list' || requestedSize !== 's';
  const searchInHead = look === 'list' ? size === 'l' : requestedSize === 'l';
  const search = hasSearch ? (
    <SearchField className={searchInHead ? styles.search : styles.searchBlock} value={query} onChange={setQuery} onClear={() => setQuery('')} placeholder="Anzeige suchen…" aria-label="Anzeige suchen" />
  ) : null;
  return (
    <Panel
      title="Anzeigen auf Kleinanzeigen"
      desc={compact ? undefined : 'Status, Aufrufe und Laufzeit je Anzeige – ein Klick auf eine Zeile zeigt die letzten 14 Tage'}
      aside={searchInHead ? search : undefined}
    >
      {!searchInHead && search}
      {sorted.length === 0 ? (
        <FieldHint>Keine Anzeige gefunden.</FieldHint>
      ) : (
        <ShowMoreList items={sorted}>
          {(shown, listId) => look === 'list' ? (
            <ul id={listId} className={size === 'l' ? `${styles.compactList} ${styles.listTwoColumns}` : styles.compactList} data-columns={size === 'l' ? 2 : 1}>
              {shown.map((row) => (
                <li key={row.adId} className={`${styles.compactItem} ${expandedId === row.adId ? `${styles.compactItemOpen} ${size === 'l' ? styles.compactItemSpan : ''}` : ''}`}>
                  <button type="button" className={styles.compactRow} aria-expanded={expandedId === row.adId} onClick={() => toggle(row.adId)}>
                    <StatusDot state={row.state} />
                    <span className={styles.compactTitle} title={row.title}>{row.title}</span>
                    <ListMetric metric="views" value={row.views} icon={compact ? undefined : 'eye'} />
                    {!compact && <ListMetric metric="watchlist" value={row.watchlist} icon="heart" />}
                    {!compact && <ListMetric metric="replies" value={row.replies} icon="chat" />}
                  </button>
                  {expandedId === row.adId && (
                    <div className={styles.compactHistory}>
                      <AdStatsHistory adId={row.adId} size={size} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <TableCard bare>
              <Table id={listId} className={withDates ? styles.table : `${styles.table} ${styles.sizeM}`}>
                <colgroup>
                  <col className={styles.colTitle} />
                  <col className={styles.colStatus} />
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colNum} />}
                  <col className={styles.colNum} />
                  <col className={styles.colNum} />
                  <col className={styles.colNum} />
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colNum} />}
                  {withDates && <col className={styles.colDate} />}
                  {withDates && <col className={styles.colDate} />}
                </colgroup>
                <thead>
                  <tr>
                    <Th onSort={() => handleSort('title')} sortIcon={sortIcon('title')}>Anzeige</Th>
                    <Th onSort={() => handleSort('state')} sortIcon={sortIcon('state')}>Status</Th>
                    {withDates && <Th align="center" onSort={() => handleSort('days')} sortIcon={sortIcon('days')}>Tage online</Th>}
                    {withDates && <Th align="center" onSort={() => handleSort('viewsPerDay')} sortIcon={sortIcon('viewsPerDay')}>Aufrufe/Tag</Th>}
                    <Th align="center" onSort={() => handleSort('replies')} sortIcon={sortIcon('replies')}>Nachr.</Th>
                    <Th align="center" onSort={() => handleSort('views')} sortIcon={sortIcon('views')}>Aufrufe</Th>
                    <Th align="center" onSort={() => handleSort('watchlist')} sortIcon={sortIcon('watchlist')}>Merkliste</Th>
                    {withDates && <Th align="center" title="Merkliste je Aufruf" onSort={() => handleSort('watchRate')} sortIcon={sortIcon('watchRate')}>Merkrate</Th>}
                    {withDates && <Th align="center" title="Nachrichten je Aufruf" onSort={() => handleSort('replyRate')} sortIcon={sortIcon('replyRate')}>Anfragequote</Th>}
                    {withDates && <Th align="center" onSort={() => handleSort('images')} sortIcon={sortIcon('images')}>Bilder</Th>}
                    {withDates && <Th align="center" onSort={() => handleSort('price')} sortIcon={sortIcon('price')}>Preis</Th>}
                    {withDates && <Th align="center" title="Preisvorschlag von Kleinanzeigen" onSort={() => handleSort('recommended')} sortIcon={sortIcon('recommended')}>KA-Vorschlag</Th>}
                    {withDates && <Th align="center" title="Abstand deines Preises zum Preisvorschlag von Kleinanzeigen" onSort={() => handleSort('gap')} sortIcon={sortIcon('gap')}>Abstand</Th>}
                    {withDates && <Th onSort={() => handleSort('activated_at')} sortIcon={sortIcon('activated_at')}>Aktiviert</Th>}
                    {withDates && <Th onSort={() => handleSort('expires_at')} sortIcon={sortIcon('expires_at')}>Endet am</Th>}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <React.Fragment key={row.adId}>
                      <Tr clickable onClick={() => toggle(row.adId)}>
                        <Td strong truncate title={row.title}>{row.title}</Td>
                        <Td>
                          <Badge variant={stateBadgeVariant(row.state)}>
                            {stateLabel(row.state)}
                          </Badge>
                        </Td>
                        {withDates && <Td align="center" title={row.activated_at ?? undefined}>{row.days ?? '–'}</Td>}
                        {withDates && <Td align="center">{row.viewsPerDay === null ? '–' : formatDecimal1(row.viewsPerDay)}</Td>}
                        <Td align="center">{row.replies}</Td>
                        <Td align="center">{row.views}</Td>
                        <Td align="center">{row.watchlist}</Td>
                        {withDates && <Td align="center">{row.watchRate === null ? '–' : formatPercent1(row.watchRate)}</Td>}
                        {withDates && <Td align="center">{row.replyRate === null ? '–' : formatPercent1(row.replyRate)}</Td>}
                        {withDates && <Td align="center">{row.images ?? '–'}</Td>}
                        {withDates && <Td align="center">{row.price === null ? '–' : formatEuro(row.price)}</Td>}
                        {withDates && <Td align="center">{row.recommended === null ? '–' : formatEuro(row.recommended)}</Td>}
                        {withDates && (
                          <Td align="center">
                            {row.gap === null ? '–' : <Badge variant={GAP_BADGE[row.gapTone]} title={row.gapTitle}>{formatSignedPercent(row.gap)}</Badge>}
                          </Td>
                        )}
                        {withDates && <Td>{row.activated_at ?? '–'}</Td>}
                        {withDates && <Td>{row.expires_at ?? '–'}</Td>}
                      </Tr>
                      {expandedId === row.adId && (
                        <Tr plain className={styles.historyExpandRow}>
                          <Td colSpan={withDates ? 15 : 5} flush>
                            <div className={styles.historyExpandCell}>
                              <AdStatsHistory adId={row.adId} size={size} />
                            </div>
                          </Td>
                        </Tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          )}
        </ShowMoreList>
      )}
    </Panel>
  );
}
