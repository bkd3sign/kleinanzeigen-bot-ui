'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import type { AdStatsEntry, AdStatsHistoryEntry } from '@/types/stats';
import { useSort } from '@/hooks/useSort';
import { Badge, FieldHint, PageLoader, Panel, SearchField, ShowMoreList, Table, TableCard, Td, Th, Tr } from '@/components/ui';
import type { BadgeVariant } from '@/components/ui/Badge/Badge';
import { api } from '@/lib/api/client';
import { parseKaDate } from '@/lib/ads/status';
import { formatDay } from '@/lib/format-date';
import styles from './StatsSection.module.scss';

interface StatsSectionProps {
  stats: Record<string, AdStatsEntry>;
  adNames?: Record<string, string>;
}

interface HistoryResponse {
  history: Record<string, AdStatsHistoryEntry>;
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
}

type SortKey = 'title' | 'state' | 'replies' | 'views' | 'watchlist' | 'activated_at' | 'expires_at';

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
    case 'activated_at':
      return compareDMY(a.activated_at, b.activated_at);
    case 'expires_at':
      return compareDMY(a.expires_at, b.expires_at);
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

function AdStatsHistory({ adId }: { adId: string }) {
  const [history, setHistory] = useState<Array<[string, AdStatsHistoryEntry]> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get<HistoryResponse>(`/api/stats/${adId}`)
      .then((data) => {
        const cutoff = Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000;
        const entries = Object.entries(data.history ?? {})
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
      <Table className={styles.historyTable}>
        <colgroup>
          <col className={styles.colTitle} />
          <col className={styles.colStatus} />
          <col className={styles.colNum} />
          <col className={styles.colNum} />
          <col className={styles.colNum} />
          <col className={styles.colDate} />
          <col className={styles.colDate} />
        </colgroup>
        <thead>
          <tr>
            <Th colSpan={2}>Datum</Th>
            <Th align="end">Nachr.</Th>
            <Th align="end">Aufrufe</Th>
            <Th align="end">Merkliste</Th>
            <Th />
            <Th align="end">Endet am</Th>
          </tr>
        </thead>
        <tbody>
          {history.map(([date, entry]) => (
            <Tr key={date}>
              <Td colSpan={2}>{formatDay(date)}</Td>
              <Td align="end">{entry.replies}</Td>
              <Td align="end">{entry.views}</Td>
              <Td align="end">{entry.watchlist}</Td>
              <Td />
              <Td align="end">{entry.expires_at ?? '–'}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

export function StatsSection({ stats, adNames }: StatsSectionProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const rows = useMemo<StatsRow[]>(() =>
    Object.entries(stats).map(([adId, s]) => ({
      adId,
      title: adNames?.[adId] ?? adId,
      state: s.state || 'unknown',
      replies: s.replies ?? 0,
      views: s.views,
      watchlist: s.watchlist,
      activated_at: s.activated_at,
      expires_at: s.expires_at,
    })),
    [stats, adNames],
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

  return (
    <Panel
      title="Anzeigen auf Kleinanzeigen"
      desc="Status, Aufrufe und Laufzeit je Anzeige – ein Klick auf eine Zeile zeigt die letzten 14 Tage"
      aside={<SearchField className={styles.search} value={query} onChange={setQuery} onClear={() => setQuery('')} placeholder="Anzeige suchen…" aria-label="Anzeige suchen" />}
    >
      {sorted.length === 0 ? (
        <FieldHint>Keine Anzeige gefunden.</FieldHint>
      ) : (
        <ShowMoreList items={sorted}>
          {(shown, listId) => (
            <TableCard bare>
              <Table id={listId} className={styles.table}>
                <colgroup>
                  <col className={styles.colTitle} />
                  <col className={styles.colStatus} />
                  <col className={styles.colNum} />
                  <col className={styles.colNum} />
                  <col className={styles.colNum} />
                  <col className={styles.colDate} />
                  <col className={styles.colDate} />
                </colgroup>
                <thead>
                  <tr>
                    <Th onSort={() => handleSort('title')} sortIcon={sortIcon('title')}>Anzeige</Th>
                    <Th onSort={() => handleSort('state')} sortIcon={sortIcon('state')}>Status</Th>
                    <Th align="end" onSort={() => handleSort('replies')} sortIcon={sortIcon('replies')}>Nachr.</Th>
                    <Th align="end" onSort={() => handleSort('views')} sortIcon={sortIcon('views')}>Aufrufe</Th>
                    <Th align="end" onSort={() => handleSort('watchlist')} sortIcon={sortIcon('watchlist')}>Merkliste</Th>
                    <Th onSort={() => handleSort('activated_at')} sortIcon={sortIcon('activated_at')}>Aktiviert</Th>
                    <Th onSort={() => handleSort('expires_at')} sortIcon={sortIcon('expires_at')}>Endet am</Th>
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
                        <Td align="end">{row.replies}</Td>
                        <Td align="end">{row.views}</Td>
                        <Td align="end">{row.watchlist}</Td>
                        <Td>{row.activated_at ?? '–'}</Td>
                        <Td>{row.expires_at ?? '–'}</Td>
                      </Tr>
                      {expandedId === row.adId && (
                        <Tr plain className={styles.historyExpandRow}>
                          <Td colSpan={7} flush>
                            <div className={styles.historyExpandCell}>
                              <AdStatsHistory adId={row.adId} />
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
