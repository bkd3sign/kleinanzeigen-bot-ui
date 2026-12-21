'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { Badge, FieldHint, PageLoader, Panel, SearchField, ShowMoreList, Table, TableCard, Td, Th, Tr, UiIcon } from '@/components/ui';
import type { BadgeVariant, UiIconName } from '@/components/ui';
import {
  adValue, daysOnline, formatDay, formatDecimal1, formatEuro, formatInt, formatPercent1, formatSignedPercent, loadAdHistory, parseKaDate, priceGapRows, useData, useSort,
  type AdChainRound, type AdChainRow, type AdHistory, type AdListItem, type AdStatsHistoryEntry, type CurrentStats, type GapTone, type PriceSuggestion, type WidgetSize,
} from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import { ChainRounds } from './ChainRounds';
import { DetailPanel, FIGURE_HEADS, HistoryBodyRow, HistoryHeadRow, HistoryTable, RepostRow } from './HistoryTable';
import styles from './StatsSection.module.scss';

interface StatsSectionProps {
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
  /** Gone for good: shown with its last title, no history and no link. */
  deleted: boolean;
  /** How often the ad was published again; 0 for an ad that never was. */
  reposts: number;
  /** The figures of every round of a reposted ad; empty for an ad that never was. */
  rounds: AdChainRound[];
  /** Views, watchlist and messages over all rounds. */
  chainTotals: { views: number; watchlist: number; replies: number } | null;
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

const STATE_ORDER: Record<string, number> = { active: 0, paused: 1, deleted: 3 };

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
  if (state === 'paused' || state === 'deleted') return 'muted';
  if (state === 'expired') return 'danger';
  return 'warning';
}

function stateLabel(state: string): string {
  if (state === 'active') return 'Aktiv';
  if (state === 'paused') return 'Pausiert';
  if (state === 'expired') return 'Abgelaufen';
  if (state === 'deleted') return 'Gelöscht';
  return state;
}

function StatusDot({ state }: { state: string }) {
  return <span className={styles.statusDot} data-state={state} data-tone={stateBadgeVariant(state)} title={stateLabel(state)} role="img" aria-label={stateLabel(state)} />;
}

/** What an opened row shows: the round table of a reposted ad, then its recent history (not for a gone ad). */
function RowDetails({ row }: { row: StatsRow }) {
  return (
    <DetailPanel>
      {row.chainTotals && <ChainRounds rounds={row.rounds} totals={row.chainTotals} />}
      {!row.deleted && <AdStatsHistory adId={row.adId} />}
    </DetailPanel>
  );
}

/** A row opens when it has a history to show or rounds to list; a gone ad without reposts has neither. */
const opensDetails = (row: StatsRow): boolean => !row.deleted || row.reposts > 0;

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

function AdStatsHistory({ adId }: { adId: string }) {
  const [history, setHistory] = useState<Array<[string, AdStatsHistoryEntry]> | null>(null);
  const [reposts, setReposts] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    loadAdHistory(adId)
      .then((loaded: AdHistory) => {
        const cutoff = Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
        setHistory(Object.entries(loaded.history)
          .filter(([date]) => new Date(date).getTime() >= cutoff)
          .sort(([a], [b]) => a.localeCompare(b)));
        setReposts(loaded.reposts);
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

  // Newest first; a line sits where an ad was published again, between the days of its new and its old id
  // (a repost before the first shown day or outside the window has no line)
  const rows = [...history].reverse().flatMap(([date, entry], i, newestFirst) => {
    const row = (
      <HistoryBodyRow key={date} first={formatDay(date)} figures={[entry.replies, entry.views, entry.watchlist]} />
    );
    const older = newestFirst[i + 1]?.[0];
    const repost = older === undefined ? undefined : reposts.find((day) => day <= date && day > older);
    return repost ? [row, <RepostRow key={`repost-${repost}`} date={repost} />] : [row];
  });

  return (
    <HistoryTable kind="days" head={<HistoryHeadRow first="Datum" figures={FIGURE_HEADS} />}>
      {rows}
    </HistoryTable>
  );
}

export function StatsSection({ adNames: storedNames, ads: storedAds, size: requestedSize, look = 'table' }: StatsSectionProps) {
  // The table look always shows every column: a narrow cell scrolls it sideways instead of dropping columns.
  const size = look === 'table' ? 'l' : requestedSize;
  const withDates = look === 'table';
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const { data: storedStats, isLoading: statsLoading, isError: statsError } = useData<CurrentStats>('ad-stats', 'current');
  const { data: storedSuggestions } = useData<Record<string, PriceSuggestion>>('price-suggestions', 'latest');
  const { data: storedChains, isLoading: chainsLoading, isError: chainsError } = useData<AdChainRow[]>('ad-stats', 'chains');
  // Without a single synced ad (and no gone one) the card draws the sample account
  const { data: sample, panel } = useSampleOf(
    SAMPLE,
    { synced: Object.keys(storedStats?.ads ?? {}).length, gone: (storedChains ?? []).filter((c) => c.deleted).length },
    [{ isLoading: statsLoading, isError: statsError }, { isLoading: chainsLoading, isError: chainsError }],
  );
  const adNames = sample?.names ?? storedNames;
  const ads = sample?.ads ?? storedAds;
  const suggestions = sample?.suggestions ?? storedSuggestions;
  const chains = sample?.chains ?? storedChains;
  const stats = sample ? sample.stats.ads : storedStats?.ads;

  const gapRows = useMemo(() => new Map(priceGapRows(ads ?? [], suggestions).map((g) => [String(g.ad.id), g])), [ads, suggestions]);
  const adsById = useMemo(() => new Map((ads ?? []).filter((ad) => ad.id != null).map((ad) => [String(ad.id), ad])), [ads]);
  const chainOfId = useMemo(() => new Map((chains ?? []).filter((c) => !c.deleted).flatMap((c) => c.ids.map((id) => [id, c] as const))), [chains]);
  const rows = useMemo<StatsRow[]>(() => [
    ...Object.entries(stats ?? {}).map(([adId, s]) => {
      const g = gapRows.get(adId);
      const ad = adsById.get(adId);
      const days = daysOnline(s.activated_at);
      // A chain's rounds, totals and badge sit on its newest id; an old id kept online in parallel is a plain row
      const chain = chainOfId.get(adId)?.id === adId ? chainOfId.get(adId) : undefined;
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
        deleted: false,
        reposts: chain?.reposts ?? 0,
        rounds: chain?.rounds ?? [],
        chainTotals: chain ? { views: chain.views, watchlist: chain.watchlist, replies: chain.replies } : null,
      };
    }),
    // A mapped repost is one chain row under its live id; a gone chain is always shown.
    ...(chains ?? []).filter((c) => c.deleted).map((c): StatsRow => ({
      adId: c.id,
      title: c.title,
      state: 'deleted',
      replies: c.replies,
      views: c.views,
      watchlist: c.watchlist,
      activated_at: null,
      expires_at: null,
      days: null,
      viewsPerDay: null,
      watchRate: null,
      replyRate: null,
      images: null,
      price: null,
      recommended: null,
      gap: null,
      gapTone: 'green',
      deleted: true,
      reposts: c.reposts,
      rounds: c.rounds,
      chainTotals: c.reposts > 0 ? { views: c.views, watchlist: c.watchlist, replies: c.replies } : null,
    })),
  ], [stats, adNames, gapRows, adsById, chains, chainOfId]);

  const needle = query.trim().toLowerCase();
  const found = useMemo(() => (needle ? rows.filter((r) => r.title.toLowerCase().includes(needle)) : rows), [rows, needle]);
  const { sorted: sortedRows, handleSort, sortIcon } = useSort<StatsRow, SortKey>(found, 'title', compareStatsFn);
  // Gone ads always come after the live ones, whatever the key and direction; each group keeps its sorted order.
  const sorted = useMemo(() => [...sortedRows.filter((r) => !r.deleted), ...sortedRows.filter((r) => r.deleted)], [sortedRows]);

  const toggle = useCallback((adId: string) => {
    setExpandedId(prev => (prev === adId ? null : adId));
  }, []);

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
      desc={compact ? 'Status und Aufrufe je Anzeige' : 'Status, Aufrufe und Laufzeit je Anzeige – ein Klick auf eine Zeile zeigt die letzten 14 Tage'}
      aside={searchInHead && !panel ? search : undefined}
      sample={panel}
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
                  <button type="button" className={styles.compactRow} aria-expanded={expandedId === row.adId} disabled={!opensDetails(row)} onClick={() => toggle(row.adId)}>
                    <StatusDot state={row.state} />
                    <span className={styles.compactTitle} title={row.title}>{row.title}</span>
                    <ListMetric metric="views" value={row.views} icon={compact ? undefined : 'eye'} />
                    {!compact && <ListMetric metric="watchlist" value={row.watchlist} icon="heart" />}
                    {!compact && <ListMetric metric="replies" value={row.replies} icon="chat" />}
                  </button>
                  {expandedId === row.adId && (
                    <div className={styles.compactHistory}>
                      <RowDetails row={row} />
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
                      <Tr clickable={opensDetails(row)} onClick={opensDetails(row) ? () => toggle(row.adId) : undefined}>
                        <Td strong truncate title={row.title}>{row.title}</Td>
                        <Td>
                          <Badge variant={stateBadgeVariant(row.state)}>
                            {stateLabel(row.state)}
                          </Badge>
                          {row.reposts > 0 && <> <Badge variant="info" compact>{row.reposts}×</Badge></>}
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
                              <RowDetails row={row} />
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
