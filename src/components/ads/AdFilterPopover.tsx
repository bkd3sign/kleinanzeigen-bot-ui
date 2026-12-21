'use client';
import { Badge, Button, Input, MenuItem, Segmented, SegmentButton, Select, UiIcon } from '@/components/ui';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCategoryName } from '@/hooks/useCategories';
import { nextSortDir, type SortDir } from '@/hooks/useSort';
import { useSwipeDownClose } from '@/hooks/useSwipeDownClose';
import { useExitPresence } from '@/hooks/useExitPresence';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import type { AdSortKey } from './AdTable';
import { activeCriteriaCount, EMPTY_LIST_FILTER, type AdListFilter, type AprFilter, type ShippingFilter, type StatusCounts } from '@/lib/ads/list-filter';
import styles from './AdFilterPopover.module.scss';

export interface FilterOption {
  value: string | null;
  label: string;
  icon: React.ReactNode;
  countKey: keyof StatusCounts;
}

export const FILTER_OPTIONS: FilterOption[] = [
  { value: null, label: 'Aktiv', countKey: 'active', icon: <UiIcon name="checkCircle" size="xs" /> },
  { value: 'waiting', label: 'Wartet', countKey: 'waiting', icon: <UiIcon name="clock" size="xs" /> },
  { value: 'all', label: 'Alle Anzeigen', countKey: 'all', icon: <UiIcon name="list" size="xs" /> },
  { value: 'online', label: 'Online', countKey: 'online', icon: <UiIcon name="globe" size="xs" /> },
  { value: 'draft', label: 'Entwürfe', countKey: 'draft', icon: <UiIcon name="pencilClosed" size="xs" /> },
  { value: 'reserved', label: 'Reserviert', countKey: 'reserved', icon: <UiIcon name="heart" size="xs" /> },
  { value: 'inactive', label: 'Inaktiv', countKey: 'inactive', icon: <UiIcon name="ban" size="xs" /> },
  { value: 'expired', label: 'Abgelaufen', countKey: 'expired', icon: <UiIcon name="clock" size="xs" /> },
  { value: 'orphaned', label: 'Verwaist', countKey: 'orphaned', icon: <UiIcon name="unlink" size="xs" /> },
  { value: 'outdated', label: 'Veraltet', countKey: 'outdated', icon: <UiIcon name="loader" size="xs" /> },
  { value: 'incomplete', label: 'Unvollständig', countKey: 'incomplete', icon: <UiIcon name="alertCircle" size="xs" /> },
  { value: 'expiring', label: 'Bald auslaufen', countKey: 'expiring', icon: <UiIcon name="warning" size="xs" /> },
  { value: 'changed', label: 'Geändert', countKey: 'changed', icon: <UiIcon name="rotateCw" size="xs" /> },
];

/** Sort fields of the filter dialog: a tap picks the field in its usual direction (`first`), a second tap flips it. */
const SORT_FIELDS: ReadonlyArray<{ key: AdSortKey; first: SortDir; short: string; name: string }> = [
  { key: 'price', first: 'desc', short: 'Preis', name: 'Preis' },
  { key: 'created_on', first: 'desc', short: 'Erstellt', name: 'Erstelldatum' },
  { key: 'views', first: 'desc', short: 'Aufrufe', name: 'Aufrufe' },
  { key: 'watchlist', first: 'desc', short: 'Merkliste', name: 'Merkliste' },
  { key: 'apr_room', first: 'desc', short: 'Abstand', name: 'Abstand zum Mindestpreis' },
  { key: 'next_repub', first: 'asc', short: 'Fällig', name: 'Intervall fällig' },
  { key: 'updated_on', first: 'desc', short: 'Aktualisiert', name: 'Aktualisiert am' },
  { key: 'expires_at', first: 'asc', short: 'Ablaufdatum', name: 'Läuft ab am' },
  { key: 'ka_order', first: 'asc', short: 'Geändert', name: 'Zuletzt geändert (Reihenfolge von Kleinanzeigen)' },
];

const DIR_WORD: Record<SortDir, string> = { asc: 'aufsteigend', desc: 'absteigend' };

/** Accessible name of a sort field: the active one names its direction and what a second tap does. */
function sortFieldLabel(name: string, active: boolean, dir: SortDir): string {
  if (!active) return `Nach ${name} sortieren`;
  return `${name}, ${DIR_WORD[dir]} – erneut tippen: ${DIR_WORD[dir === 'asc' ? 'desc' : 'asc']}`;
}

const SHIPPING_OPTIONS: ReadonlyArray<{ value: ShippingFilter; label: string }> = [
  { value: 'SHIPPING', label: 'Versand möglich' },
  { value: 'S', label: 'Versand S (Klein)' },
  { value: 'M', label: 'Versand M (Mittel)' },
  { value: 'L', label: 'Versand L (Groß)' },
  { value: 'PICKUP', label: 'Nur Abholung' },
  { value: 'NOT_APPLICABLE', label: 'Keine Angabe' },
];

const APR_OPTIONS: ReadonlyArray<{ value: AprFilter; label: string }> = [
  { value: 'due', label: 'Wird noch gesenkt' },
  { value: 'stable', label: '20 € oder mehr über Mindestpreis' },
  { value: 'floor', label: 'Mindestpreis erreicht' },
];

const intervalLabel = (days: number) => (days === 1 ? 'Täglich' : `Alle ${days} Tage`);

/** Desktop: anchored under the trigger. ≤560px: iOS bottom sheet (CSS), no anchor position. */
const SHEET_QUERY = '(max-width: 560px)';

interface AdFilterPopoverProps {
  anchorRef: React.RefObject<HTMLElement | null>;
  filter: AdListFilter;
  counts: StatusCounts;
  /** Result count of the current filter (status, criteria and search), for „Ergebnisse anzeigen (N)“. */
  countForFilter: (filter: AdListFilter) => number;
  sortKey: AdSortKey;
  sortDir: SortDir;
  /** Category id → number of ads using it. */
  categories: Record<string, number>;
  intervals: number[];
  onApply: (filter: AdListFilter) => void;
  /** „Zurücksetzen“: the page also returns the sort to the default (title, asc) and clears the stored one. */
  onReset: () => void;
  onSortChange: (key: AdSortKey, dir: SortDir) => void;
  onClose: () => void;
}

/** Parses a price field; empty or invalid input clears the bound. */
function priceValue(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Mounts the panel while it is open and while its exit animation plays; every new open gets a fresh panel (own tab and price text). */
export function AdFilterPopover({ open, ...props }: AdFilterPopoverProps & { open: boolean }) {
  const presence = useExitPresence(open);
  const [wasOpen, setWasOpen] = useState(open);
  const [session, setSession] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSession((s) => s + 1);
  }
  if (!presence.render) return null;
  return <AdFilterPanel key={session} {...props} closing={presence.closing} onAnimationEnd={presence.onAnimationEnd} />;
}

/** Every choice applies at once: the list behind the panel updates (empty state included) while it stays open.
 *  „Ergebnisse anzeigen“ closes it; „Zurücksetzen“ clears every filter and closes; Esc/outside click keep the choices. */
function AdFilterPanel({
  anchorRef, filter, counts, countForFilter, sortKey, sortDir, categories, intervals,
  onApply, onReset, onSortChange, onClose, closing, onAnimationEnd,
}: AdFilterPopoverProps & { closing: boolean; onAnimationEnd: (e: React.AnimationEvent<HTMLElement>) => void }) {
  const [tab, setTab] = useState<'status' | 'criteria'>('status');
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const catName = useCategoryName('full');
  // Local mirror of the applied filter, so quick successive changes (typing a price) build on each other
  const [current, setCurrent] = useState<AdListFilter>(filter);
  const criteria = activeCriteriaCount(current);
  const resultCount = useMemo(() => countForFilter(current), [countForFilter, current]);
  const patchFilter = (patch: Partial<AdListFilter>) => {
    const next = { ...current, ...patch };
    setCurrent(next);
    onApply(next);
  };
  // Phone sheet: pull the grabber/header down to close (the desktop popover has no drag)
  const isSheet = typeof window !== 'undefined' && window.matchMedia(SHEET_QUERY).matches;
  const swipe = useSwipeDownClose(panelRef, onClose);
  // The panel sits under its trigger: the page behind stays put while it is open, so the two never drift apart
  useBodyScrollLock(!closing);

  // Local text of the price fields: the filter only takes valid numbers, the field keeps what the user types.
  const [priceText, setPriceText] = useState({
    min: filter.priceMin?.toString() ?? '',
    max: filter.priceMax?.toString() ?? '',
  });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor || window.matchMedia(SHEET_QUERY).matches) return;
    const rect = anchor.getBoundingClientRect();
    // Right-aligned to the trigger, but never past the left edge (trigger near the left on tablets)
    const width = panelRef.current?.offsetWidth ?? 0;
    const right = Math.min(window.innerWidth - rect.right, window.innerWidth - width - 8);
    setPos({ top: rect.bottom + 8, right: Math.max(8, right) });
  }, [anchorRef]);

  // Esc and outside click close; focus returns to the trigger.
  useEffect(() => {
    if (closing) return;
    const close = () => { onClose(); anchorRef.current?.focus(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [anchorRef, onClose, closing]);

  const sortedCategories = useMemo(
    () => Object.keys(categories).sort((a, b) => catName(a).localeCompare(catName(b), 'de')),
    [categories, catName],
  );

  const setPrice = (bound: 'min' | 'max', raw: string) => {
    setPriceText((prev) => ({ ...prev, [bound]: raw }));
    patchFilter(bound === 'min' ? { priceMin: priceValue(raw) } : { priceMax: priceValue(raw) });
  };

  const reset = () => {
    setPriceText({ min: '', max: '' });
    setCurrent(EMPTY_LIST_FILTER);
    onReset();
    onClose();
  };

  return createPortal(
    <>
      <div className={`${styles.backdrop} ${closing ? styles.closing : ''}`} onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className={`${styles.panel} ${closing ? styles.closing : ''}`}
        role="dialog"
        aria-label="Filter"
        aria-hidden={closing || undefined}
        onAnimationEnd={onAnimationEnd}
        style={pos ? { '--panel-top': `${pos.top}px`, '--panel-right': `${pos.right}px` } as React.CSSProperties : undefined}
      >
        <div className={styles.dragArea} {...(isSheet ? swipe : {})}>
          <div className={styles.grabber} aria-hidden="true" />
          <div className={styles.header}>
            <span className={styles.title}>
              <UiIcon name="sliders" size="md" className={styles.titleIcon} />
              Ansicht &amp; Filter
            </span>
            <Segmented label="Ansicht">
              <SegmentButton active={tab === 'status'} onClick={() => setTab('status')}>
                Status &amp; Ansicht
              </SegmentButton>
              <SegmentButton active={tab === 'criteria'} onClick={() => setTab('criteria')}>
                Kriterien &amp; Sortierung
                {criteria > 0 && <span className={styles.tabDot} aria-label={`${criteria} aktiv`} />}
              </SegmentButton>
            </Segmented>
          </div>
        </div>

        {/* Criteria pane sets the height; the status list fills that box and scrolls (no resize on tab switch) */}
        <div className={styles.panes}>
          <div className={`${styles.statusGrid} ${tab !== 'status' ? styles.paneHidden : ''}`} inert={tab !== 'status'} aria-hidden={tab !== 'status'}>
            {FILTER_OPTIONS.map((opt) => {
              const count = counts[opt.countKey];
              return (
                <MenuItem
                  key={opt.label}
                  active={current.status === opt.value}
                  icon={<span className={styles.statusIcon}>{opt.icon}</span>}
                  trailing={<span className={styles.statusCount}>{count}</span>}
                  onClick={() => patchFilter({ status: opt.value, exact: false })}
                >
                  <span className={count === 0 ? styles.statusEmpty : undefined}>{opt.label}</span>
                </MenuItem>
              );
            })}
          </div>
          <div className={`${styles.criteria} ${tab !== 'criteria' ? styles.paneHidden : ''}`} inert={tab !== 'criteria'} aria-hidden={tab !== 'criteria'}>
            <div>
              <span className={styles.sectionTitle}>Sortieren nach</span>
              <Segmented label="Sortieren nach" size="sm" fill>
                {SORT_FIELDS.map((field) => {
                  const active = sortKey === field.key;
                  const label = sortFieldLabel(field.name, active, sortDir);
                  return (
                    <SegmentButton
                      key={field.key}
                      size="sm"
                      active={active}
                      ariaLabel={label}
                      title={label}
                      onClick={() => onSortChange(field.key, nextSortDir(field.key, sortKey, sortDir, field.first))}
                    >
                      {field.short}
                      {active && <span className="sortIconActive" aria-hidden="true">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </SegmentButton>
                  );
                })}
              </Segmented>
            </div>

            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <Select
                  compact
                  label="Kategorie"
                  value={current.category ?? ''}
                  onChange={(e) => patchFilter({ category: e.target.value || null })}
                  options={[{ value: '', label: `Alle Kategorien (${counts.all})` }, ...sortedCategories.map((id) => ({ value: id, label: `${catName(id)} (${categories[id]})` }))]}
                />
              </div>
              <div className={styles.field}>
                <Select
                  compact
                  label="Versandart"
                  value={current.shipping ?? ''}
                  onChange={(e) => patchFilter({ shipping: (e.target.value || null) as ShippingFilter | null })}
                  options={[{ value: '', label: 'Alle Versandarten' }, ...SHIPPING_OPTIONS.map((o) => ({ value: o.value, label: o.label }))]}
                />
              </div>
            </div>

            <div>
              <span className={styles.sectionTitle}>Preisspanne</span>
              <div className={styles.priceRow}>
                <Input compact inputMode="decimal" placeholder="Min" aria-label="Preis von" value={priceText.min} onChange={(e) => setPrice('min', e.target.value)} />
                <span className={styles.priceDash}>—</span>
                <Input compact inputMode="decimal" placeholder="Max" aria-label="Preis bis" value={priceText.max} onChange={(e) => setPrice('max', e.target.value)} />
              </div>
            </div>

            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <Select
                  compact
                  label="Preisreduktion (APR)"
                  value={current.apr ?? ''}
                  onChange={(e) => patchFilter({ apr: (e.target.value || null) as AprFilter | null })}
                  options={[{ value: '', label: 'Alle Anzeigen' }, ...APR_OPTIONS.map((o) => ({ value: o.value, label: o.label }))]}
                />
              </div>
              <div className={styles.field}>
                <Select
                  compact
                  label="Republication-Intervall"
                  value={current.interval ?? ''}
                  onChange={(e) => patchFilter({ interval: e.target.value ? Number(e.target.value) : null })}
                  options={[{ value: '', label: 'Alle Intervalle' }, ...intervals.map((d) => ({ value: String(d), label: intervalLabel(d) }))]}
                />
              </div>
            </div>
          </div>
        </div>

        <div className={styles.footer}>
          <div className={styles.footerMeta}>
            <Button type="button" variant="ghost" size="sm" onClick={reset}>
              Zurücksetzen
            </Button>
            {criteria > 0 && <Badge variant="warning">{criteria} {criteria === 1 ? 'Kriterium' : 'Kriterien'} aktiv</Badge>}
          </div>
          <Button type="button" variant="primary" size="sm" className={styles.footerAction} onClick={onClose}>
            Ergebnisse anzeigen ({resultCount})
          </Button>
        </div>
      </div>
    </>,
    document.body,
  );
}
