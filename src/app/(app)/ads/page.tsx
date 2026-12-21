'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { useAds } from '@/hooks/useAds';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { AdGrid } from '@/components/ads/AdGrid';
import { AdTable, makeCompare, makeIsMissing } from '@/components/ads/AdTable';
import type { AdSortKey } from '@/components/ads/AdTable';
import { useAdStats } from '@/hooks/useAdStats';
import { useReloadAdsAfterSync } from '@/hooks/useReloadAdsAfterSync';
import { AdListToolbar } from '@/components/ads/AdListToolbar';
import { FILTER_OPTIONS } from '@/components/ads/AdFilterPopover';
import { AdBulkActions } from '@/components/ads/AdBulkActions';
import { QuickAiCreate, type QuickAiCreateHandle } from '@/components/ads/QuickAiCreate';
import { AppDraftsPanel } from '@/components/ads/AppDraftsPanel';
import { RetainedOldAdBanner } from '@/components/ads/RetainedOldAdBanner';
import { Button, ChoiceItem, ChoiceList, Confetti, DropOverlay, EmptyState, Eyebrow, Notice, PageLoader, UiIcon, useToast } from '@/components/ui';
import { filterImageCandidates, formatRejectMessage } from '@/lib/images/formats';
import { api } from '@/lib/api/client';
import type { AdListItem } from '@/types/ad';
import type { Job } from '@/types/bot';
import { sortItems, type SortDir } from '@/hooks/useSort';
import { clearStoredColumns, clearStoredColumnOrder, clearStoredFilter, readStoredFilterQuery, storeFilterQuery, urlHasFilterParam } from '@/lib/ads/view-persist';
import { useDeviceSetting, type DeviceCodec } from '@/hooks/useDeviceSetting';
import { useSetting } from '@/hooks/useSetting';

import { activeCriteriaCount, countStatuses, filterAds, parseListFilter, type AdListFilter } from '@/lib/ads/list-filter';
import { formatWeekdayDayMonth } from '@/lib/format-date';
import styles from './ads.module.scss';

type ViewMode = 'grid' | 'table';
interface StoredSort { key: string; dir: SortDir }

// Stored as plain text; anything but the two known modes counts as nothing stored
const viewCodec: DeviceCodec<ViewMode> = { parse: (raw) => (raw === 'grid' || raw === 'table' ? raw : undefined), serialize: (value) => value };

export default function AdsPage() {
  const { data, isLoading } = useAds();
  const { data: statsData } = useAdStats();
  useReloadAdsAfterSync();
  const { isAiAvailable } = useAiAvailable();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const listFilter = useMemo(() => parseListFilter(new URLSearchParams(searchParams.toString())), [searchParams]);
  const [search, setSearch] = useState('');
  // The sort of the last visit follows the account (every device); until it is loaded the default shows
  const [storedSort, setStoredSort] = useSetting<StoredSort | null>('adList.sort');
  const tableSortKey = (storedSort?.key ?? 'title') as AdSortKey;
  const tableSortDir: SortDir = storedSort?.dir ?? 'asc';
  const compareFn = useMemo(() => makeCompare(statsData), [statsData]);
  const isMissing = useMemo(() => makeIsMissing(statsData), [statsData]);

  const handleTableSortChange = useCallback((key: AdSortKey, dir: SortDir) => {
    void setStoredSort({ key, dir });
  }, [setStoredSort]);

  // Criteria (category, shipping, price, interval, APR) live in the URL next to the status;
  // the filter popover applies status + criteria together on „Ergebnisse anzeigen“.
  // The applied filter is mirrored to localStorage (without the transient priceDrop deep-link),
  // so a fresh param-less visit restores it (URL params always win).
  const handleApplyFilter = useCallback((next: AdListFilter) => {
    const params = new URLSearchParams(searchParams.toString());
    const keys: Record<keyof AdListFilter, string> = {
      status: 'status', exact: 'exact', category: 'category', shipping: 'shipping', priceMin: 'price_min', priceMax: 'price_max', interval: 'interval', apr: 'apr', priceDrop: 'price_drop',
    };
    for (const [field, param] of Object.entries(keys) as Array<[keyof AdListFilter, string]>) {
      const value = next[field];
      if (value === null || value === undefined || value === false) params.delete(param);
      else params.set(param, value === true ? '1' : String(value));
    }
    storeFilterQuery(params);
    router.replace(`?${params.toString()}`);
  }, [router, searchParams]);
  const handleStatusChange = useCallback(
    (status: string | null) => handleApplyFilter({ ...listFilter, status, exact: false }),
    [handleApplyFilter, listFilter],
  );

  // „Filter zurücksetzen“ also clears the stored filter and sort: the reset view (default status,
  // title/asc order) stays the next visit's default.
  const handleResetFilter = useCallback(() => {
    clearStoredFilter();
    void setStoredSort(null);
    clearStoredColumns();
    clearStoredColumnOrder();
    router.replace('?');
  }, [router, setStoredSort]);

  // URL wins: a deep-link param never gets restored over. Whenever the URL becomes param-less
  // (fresh mount, logo click back to /ads, back-navigation), the stored filter of the last choice
  // becomes the URL again. The restored query is remembered so the loop (replace → effect) stops.
  const restoredRef = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (urlHasFilterParam(params)) return;
    const current = searchParams.toString();
    if (restoredRef.current === current) return;
    const stored = readStoredFilterQuery();
    if (!stored || stored === current) {
      restoredRef.current = current;
      return;
    }
    restoredRef.current = stored;
    router.replace(`?${stored}`);
  }, [searchParams, router]);
  const [view, setView] = useDeviceSetting<ViewMode>('adListView', 'grid', viewCodec);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [downloading, setDownloading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragCounter = useRef(0);
  const quickAiRef = useRef<QuickAiCreateHandle>(null);

  const [showConfetti, setShowConfetti] = useState(false);

  // Fire welcome confetti once when arriving on the empty ads screen after setup/register
  useEffect(() => {
    if (isLoading) return;
    const flag = localStorage.getItem('welcomeConfetti');
    if (flag) {
      localStorage.removeItem('welcomeConfetti');
      setShowConfetti(true);
    }
  }, [isLoading]);

  // A legacy shim rewrote files during this load — tell the user once.
  const legacyNotes = data?.legacy_notes;
  useEffect(() => {
    for (const note of legacyNotes ?? []) toast('info', note);
  }, [legacyNotes, toast]);

  const allAds = useMemo(() => data?.ads ?? [], [data?.ads]);

  const statusCounts = useMemo(() => countStatuses(allAds, statsData), [allAds, statsData]);

  // Status + criteria (before search/sort) — base for filteredAds
  const statusFilteredAds = useMemo(
    () => filterAds(allAds, listFilter, statsData),
    [allAds, listFilter, statsData],
  );

  // Options of the criteria selects: only values the ads actually use (category → number of ads).
  const categoryOptions = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of allAds) if (a.category) counts[a.category] = (counts[a.category] ?? 0) + 1;
    return counts;
  }, [allAds]);
  const intervalOptions = useMemo(
    () => [...new Set(allAds.map((a) => a.republication_interval).filter((d): d is number => typeof d === 'number'))].sort((a, b) => a - b),
    [allAds],
  );
  const hasCriteria = activeCriteriaCount(listFilter) > 0;

  const matchesSearch = useCallback((a: AdListItem) => {
    const query = search.toLowerCase();
    return !query || !!a.title?.toLowerCase().includes(query) || !!a.category?.toLowerCase().includes(query);
  }, [search]);

  // Result count of a not yet applied popover filter („Ergebnisse anzeigen (N)“)
  const countForFilter = useCallback(
    (f: AdListFilter) => filterAds(allAds, f, statsData).filter(matchesSearch).length,
    [allAds, statsData, matchesSearch],
  );

  const filteredAds = useMemo(() => {
    const copy = sortItems(statusFilteredAds.filter(matchesSearch), tableSortKey, tableSortDir, compareFn, isMissing);
    // In select mode, keep selected ads visible even if they'd be filtered out —
    // so their row highlight doesn't silently disappear after a status change.
    if (selectMode && selectedFiles.size > 0) {
      const visibleFiles = new Set(copy.map((a) => a.file));
      const pinned = allAds.filter((a) => selectedFiles.has(a.file) && !visibleFiles.has(a.file));
      if (pinned.length > 0) return [...copy, ...pinned];
    }
    return copy;
  }, [statusFilteredAds, matchesSearch, tableSortKey, tableSortDir, compareFn, isMissing, selectMode, selectedFiles, allAds]);
  const visibleOrder = useMemo(() => filteredAds.map((a) => a.file), [filteredAds]);

  // Ticking a card (hover check or select mode) enters selection; unticking the last one leaves it.
  const handleSelect = useCallback((file: string) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(file)) next.delete(file);
      else next.add(file);
      setSelectMode(next.size > 0);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedFiles(new Set());
    setSelectMode(false);
  }, []);

  const allVisibleSelected = filteredAds.length > 0 && filteredAds.every((a) => selectedFiles.has(a.file));
  const handleSelectAll = useCallback(() => {
    setSelectedFiles(new Set(filteredAds.map((a) => a.file)));
    setSelectMode(true);
  }, [filteredAds]);

  const handleViewChange = useCallback((v: ViewMode) => setView(v), [setView]);

  // File-drop overlay: only real file drags run this logic. Column drags carry
  // 'text/plain' and must not be forced to dropEffect='copy' (invalidates the
  // move-only drop in Chrome) or bump the drag counter.
  const handleGlobalDragEnter = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounter.current++;
    setDragOver(true);
  }, []);

  const handleGlobalDragLeave = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounter.current--;
    if (dragCounter.current === 0) setDragOver(false);
  }, []);

  const handleGlobalDragOver = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleGlobalDrop = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounter.current = 0;
    setDragOver(false);
    // Skip addFiles when drop landed inside QuickAiCreate — it handles files itself
    const insideQuickAi = !!(e.target as HTMLElement).closest('[data-quickai]');
    if (!insideQuickAi) {
      const { accepted, rejected } = filterImageCandidates(Array.from(e.dataTransfer.files));
      if (rejected.length > 0) toast('error', formatRejectMessage(rejected));
      if (accepted.length > 0 && quickAiRef.current) {
        quickAiRef.current.addFiles(accepted);
      }
    }
  }, [toast]);

  const handleDownloadAll = useCallback(async () => {
    setDownloading(true);
    try {
      await api.post<Job>('/api/bot/download', { ads: 'all' });
    } catch {
      // handled by toast
    } finally {
      setDownloading(false);
    }
  }, []);

  if (isLoading) {
    return <PageLoader />;
  }

  return (
    <>
    {showConfetti && <Confetti />}
    <div
      className={`animStagger${selectMode && selectedFiles.size > 0 ? ` ${styles.hasBulkBar}` : ''}`}
      onDragEnter={handleGlobalDragEnter}
      onDragLeave={handleGlobalDragLeave}
      onDragOver={handleGlobalDragOver}
      onDrop={handleGlobalDrop}
    >
      {dragOver && <DropOverlay />}
      {/* Page head: title + counter left, AI composer right */}
      {allAds.length > 0 && (
        <section className={styles.pageHead}>
          <div className={styles.pageTitleBlock}>
            <Eyebrow>{filteredAds.length} {filteredAds.length === 1 ? 'Anzeige' : 'Anzeigen'}</Eyebrow>
            <h2 className={styles.pageTitle}>
              {listFilter.status === null ? 'Aktive Anzeigen' : FILTER_OPTIONS.find((o) => o.value === listFilter.status)?.label ?? 'Anzeigen'}
            </h2>
            <p className={styles.pageSubtitle}>Automatische Preisreduzierung, Intervall-Aktualisierung und Status deiner Anzeigen</p>
          </div>
          <div className={styles.pageComposer}>
            <QuickAiCreate ref={quickAiRef} />
          </div>
        </section>
      )}
      <AppDraftsPanel />

      {allAds.length === 0 ? (
        <EmptyState
          icon={<UiIcon name="monitor" size={null} strokeWidth={1.75} />}
          title="Noch keine Anzeigen"
          message="Starte mit einer der folgenden Optionen:"
          action={
          <div className={styles.emptyActions}>
            <ChoiceList>
              {/* Download all */}
              <ChoiceItem
                icon={<UiIcon name="download" size="lg" />}
                title="Alle herunterladen"
                description="Bestehende Anzeigen importieren"
                onClick={handleDownloadAll}
                disabled={downloading}
              />
              {/* Manual create */}
              <ChoiceItem
                icon={<UiIcon name="edit" size="lg" />}
                title="Manuell erstellen"
                description="Alle Felder selbst ausfüllen"
                onClick={() => router.push('/ads/new')}
              />
              {/* AI create — only when API key is configured */}
              {isAiAvailable && (
                <ChoiceItem
                  icon={<UiIcon name="sparkle" size="lg" />}
                  title="Mit KI erstellen"
                  description="KI füllt alle Felder aus"
                  onClick={() => router.push('/ads/ai')}
                />
              )}
            </ChoiceList>
          </div>
          }
        />
      ) : (
        <>
          <AdListToolbar
            search={search}
            onSearchChange={setSearch}
            view={view}
            onViewChange={handleViewChange}
            filter={listFilter}
            statusCounts={statusCounts}
            onApplyFilter={handleApplyFilter}
            onReset={handleResetFilter}
            countForFilter={countForFilter}
            sortKey={tableSortKey}
            sortDir={tableSortDir}
            onSortChange={handleTableSortChange}
            categories={categoryOptions}
            intervals={intervalOptions}
          />
          <RetainedOldAdBanner className={styles.listNotice} />
          {listFilter.priceDrop && (
            <Notice
              tone="info"
              compact
              className={styles.listNotice}
              title={`Preissenkung am ${formatWeekdayDayMonth(`${listFilter.priceDrop}T12:00:00`)}`}
              actions={<Button variant="secondary" size="sm" onClick={() => handleApplyFilter({ ...listFilter, priceDrop: null })}>Filter entfernen</Button>}
            >
              Nur Anzeigen, deren Preis an diesem Tag automatisch sinkt (aus der Preisprojektion im Dashboard).
            </Notice>
          )}
          {filteredAds.length === 0 && search ? (
            <EmptyState
              icon={<UiIcon name="search" size={null} strokeWidth={1.75} />}
              title="Keine Ergebnisse"
              message={`Keine Anzeige passt zu „${search}“. Prüfe die Schreibweise oder suche nach einem anderen Begriff.`}
              action={<Button variant="secondary" onClick={() => setSearch('')}>Suche leeren</Button>}
            />
          ) : filteredAds.length === 0 ? (
            <EmptyState
              icon={<UiIcon name="filter" size={null} strokeWidth={1.75} />}
              title="Keine Anzeigen für diesen Filter"
              message="Keine Anzeige passt zu Status und Kriterien. Passe den Filter an oder setze ihn zurück."
              // Recovery actions (back to a full list) are secondary, like the search reset; primary is for creating something
              action={listFilter.status === null && !hasCriteria
                ? <Button variant="secondary" onClick={() => handleStatusChange('all')}>Alle Anzeigen zeigen</Button>
                : <Button variant="secondary" onClick={handleResetFilter}>Filter zurücksetzen</Button>}
            />
          ) : view === 'grid' ? (
            <AdGrid ads={filteredAds} selectedFiles={selectedFiles} onSelect={handleSelect} selectMode={selectMode} />
          ) : (
            <AdTable
              ads={filteredAds}
              selectedFiles={selectedFiles}
              onSelect={handleSelect}
              selectMode={selectMode}
              sortKey={tableSortKey}
              sortDir={tableSortDir}
              onSortChange={handleTableSortChange}
            />
          )}
          {selectMode && selectedFiles.size > 0 && (
            <AdBulkActions
              selectedFiles={selectedFiles}
              ads={allAds}
              order={visibleOrder}
              onClear={clearSelection}
              allSelected={allVisibleSelected}
              onSelectAll={handleSelectAll}
            />
          )}
        </>
      )}
    </div>
    </>
  );
}
