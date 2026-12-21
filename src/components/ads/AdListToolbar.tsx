'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SortDir } from '@/hooks/useSort';
import type { AdListFilter, StatusCounts } from '@/lib/ads/list-filter';
import { activeCriteriaCount } from '@/lib/ads/list-filter';
import { Button, CountBadge, SearchField, Segmented, SegmentButton, UiIcon } from '@/components/ui';
import { AdFilterPopover, FILTER_OPTIONS } from './AdFilterPopover';
import type { AdSortKey } from './AdTable';
import styles from './AdListToolbar.module.scss';

type ViewMode = 'grid' | 'table';

interface AdListToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  view: ViewMode;
  onViewChange: (view: ViewMode) => void;
  filter: AdListFilter;
  statusCounts: StatusCounts;
  /** Applies status + criteria of the filter popover at once („Ergebnisse anzeigen“). */
  onApplyFilter: (filter: AdListFilter) => void;
  /** „Zurücksetzen“ in the popover: clears the filter AND the sort (page resets both). */
  onReset: () => void;
  /** Result count a not yet applied filter would give. */
  countForFilter: (filter: AdListFilter) => number;
  sortKey: AdSortKey;
  sortDir: SortDir;
  onSortChange: (key: AdSortKey, dir: SortDir) => void;
  /** Filter options present in the ads: category id → number of ads, republication intervals in days. */
  categories: Record<string, number>;
  intervals: number[];
}

export function AdListToolbar({
  search, onSearchChange, view, onViewChange,
  filter, statusCounts, onApplyFilter, onReset, countForFilter, sortKey, sortDir, onSortChange, categories, intervals,
}: AdListToolbarProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeFilter = useCallback(() => setFilterOpen(false), []);

  // ⌘K / Ctrl+K focuses the search (hint shown in the field)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const current = FILTER_OPTIONS.find((o) => o.value === filter.status) ?? FILTER_OPTIONS[0];
  const criteria = activeCriteriaCount(filter);

  return (
    <div className={styles.toolbar}>
      <SearchField
        ref={searchRef}
        className={styles.searchWrap}
        placeholder="Anzeigen suchen…"
        aria-label="Suchen"
        value={search}
        onChange={onSearchChange}
        onKeyDown={(e) => { if (e.key === 'Escape') onSearchChange(''); }}
        onClear={() => { onSearchChange(''); searchRef.current?.focus(); }}
        hint={<kbd className={styles.kbd} aria-hidden="true">⌘K</kbd>}
      />

      <div className={styles.right}>
        <Button
          ref={triggerRef}
          variant="dark"
          size="sm"
          className={styles.trigger}
          onClick={() => setFilterOpen((open) => !open)}
          title={`Filter: ${current.label}`}
          aria-haspopup="dialog"
          aria-expanded={filterOpen}
        >
          {current.icon}
          <span className={styles.triggerLabel}>{current.label}</span>
          <span className={styles.triggerCount}>{statusCounts[current.countKey]}</span>
          <span className={styles.triggerDivider} aria-hidden="true" />
          <UiIcon name="sliders" size="xs" strokeWidth={2.2} />
          <CountBadge count={criteria} label="Kriterien aktiv" />
          <UiIcon name="caretDown" size="xs-minus" strokeWidth={2.2} />
        </Button>

        <div className={styles.viewSwitch}>
          <Segmented label="Ansicht">
            <SegmentButton active={view === 'grid'} onClick={() => onViewChange('grid')} title="Karten-Ansicht">
              <UiIcon name="grid" size="xs" strokeWidth={2.2} />
              <span className={styles.viewLabel}>Kacheln</span>
            </SegmentButton>
            <SegmentButton active={view === 'table'} onClick={() => onViewChange('table')} title="Tabellen-Ansicht">
              <UiIcon name="listPaths" size="xs" strokeWidth={2.2} />
              <span className={styles.viewLabel}>Liste</span>
            </SegmentButton>
          </Segmented>
        </div>
      </div>

      <AdFilterPopover
        open={filterOpen}
        anchorRef={triggerRef}
        filter={filter}
        counts={statusCounts}
        countForFilter={countForFilter}
        sortKey={sortKey}
        sortDir={sortDir}
        categories={categories}
        intervals={intervals}
        onApply={onApplyFilter}
        onReset={onReset}
        onSortChange={onSortChange}
        onClose={closeFilter}
      />
    </div>
  );
}
