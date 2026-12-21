import type { Ref } from 'react';
import {
  PICKER_COLUMN_TITLES,
  splitMatches,
  type PickerColumn,
  type PickerSearch,
  type PickerSuggestion,
  type SearchHit,
} from '@/lib/ads/category-picker';
import { categoryIconPaths } from '@/lib/ads/category-icons';
import { Button, CloseButton, SearchField, UiIcon } from '@/components/ui';
import styles from './CategoryPicker.module.scss';

const BACK_LABEL = 'Eine Ebene zurück';
const COLUMN_SLOTS = PICKER_COLUMN_TITLES.length;
/** Columns of the path shown beside the results: the deepest ones. */
const TREE_COLUMNS = 3;

const LOADING_TEXT = 'Kategorien werden geladen…';
const ERROR_TEXT = 'Kategorien konnten nicht geladen werden – bitte erneut versuchen';

function cx(...names: (string | false)[]): string {
  return names.filter(Boolean).join(' ');
}

/** DOM id of a result row, for aria-activedescendant. */
export function hitId(listboxId: string, leaf: string): string {
  return `${listboxId}-${leaf.replace(/\//g, '_')}`;
}

// Text with the query's occurrences in the accent colour.
function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {splitMatches(text, query).map((part, i) => (
        part.match ? <mark key={i} className={styles.match}>{part.text}</mark> : part.text
      ))}
    </>
  );
}

interface CategoryPickerHeaderProps {
  query: string;
  /** The catalog is not there yet (or failed to load), so there is nothing to search. */
  searchDisabled: boolean;
  /** Id of the result list and of the highlighted row while results are shown (combobox wiring). */
  listboxId?: string;
  activeOptionId?: string;
  onSearch: (query: string) => void;
  onClose: () => void;
}

// Header row: title and subtitle on the left; compact search and the close button on the right.
export function CategoryPickerHeader({ query, searchDisabled, listboxId, activeOptionId, onSearch, onClose }: CategoryPickerHeaderProps) {
  return (
    <div className={styles.header}>
      <div className={styles.headerTitleBlock}>
        <h2 className={styles.headerTitle}>Kategorie wählen</h2>
        <p className={styles.headerSubtitle}>Wähle die passende Rubrik für dein Inserat</p>
      </div>
      <div className={styles.headerActions}>
        <SearchField
          type="text"
          role="combobox"
          className={styles.search}
          placeholder="Suchen…"
          value={query}
          disabled={searchDisabled}
          onChange={onSearch}
          onClear={() => onSearch('')}
          autoComplete="off"
          aria-label="Kategorien durchsuchen"
          aria-expanded={listboxId !== undefined}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
        />
        <CloseButton onClick={onClose} />
      </div>
    </div>
  );
}

interface CategoryPickerNoticeProps {
  status: 'loading' | 'error';
}

// Shown instead of the columns while the catalog loads, or when loading failed (retry sits in the footer).
export function CategoryPickerNotice({ status }: CategoryPickerNoticeProps) {
  return (
    <div className={styles.notice} role={status === 'error' ? 'alert' : 'status'}>
      {status === 'error' ? ERROR_TEXT : LOADING_TEXT}
    </div>
  );
}

interface CategoryPickerFooterProps {
  status: 'ready' | 'loading' | 'error';
  canApply: boolean;
  /** Results are shown: the keyboard hint appears on the left (not on touch screens). */
  searching?: boolean;
  onApply: () => void;
  onRetry: () => void;
  onCancel: () => void;
}

// Cancel always; „Kategorie bestätigen“ when the columns are shown, a retry when loading failed.
export function CategoryPickerFooter({ status, canApply, searching = false, onApply, onRetry, onCancel }: CategoryPickerFooterProps) {
  return (
    <>
      {searching && status === 'ready' && <span className={styles.footerHint}>↑↓ wählen · Enter übernehmen</span>}
      <Button variant="ghost" size="sm" onClick={onCancel}>Abbrechen</Button>
      {status === 'ready' && (
        <Button variant="primary" size="sm" disabled={!canApply} onClick={onApply}>Kategorie bestätigen</Button>
      )}
      {status === 'error' && (
        <Button variant="primary" size="sm" onClick={onRetry}>Erneut versuchen</Button>
      )}
    </>
  );
}

interface LevelColumnProps {
  column: PickerColumn;
  className?: string;
  onEnter: (prefix: string) => void;
  onPickLeaf: (leaf: string) => void;
}

// One level of the catalog: title and its rows (icon, name, child count and chevron; a check on the chosen leaf).
function LevelColumn({ column, className, onEnter, onPickLeaf }: LevelColumnProps) {
  return (
    <div role="group" aria-label={column.title} className={cx(styles.column, className ?? false)}>
      <div className={styles.columnTitle}>{column.title}</div>
      <div className={styles.columnList}>
        {column.options.map((option) => {
          const isLeaf = option.leaf !== null;
          const rowClass = option.active ? (isLeaf ? styles.optionLeafActive : styles.optionActive) : styles.option;
          return (
            <Button
              key={option.prefix}
              variant="bare"
              className={rowClass}
              aria-pressed={isLeaf ? option.active : undefined}
              aria-current={!isLeaf && option.active ? 'true' : undefined}
              data-active={option.active ? 'true' : undefined}
              onClick={() => (option.leaf !== null ? onPickLeaf(option.leaf) : onEnter(option.prefix))}
            >
              <span className={styles.optionLabel}>
                <UiIcon paths={categoryIconPaths(option.prefix, option.label)} size="xs" strokeWidth={1.7} className={styles.optionIcon} />
                <span className={styles.optionName}>{option.label}</span>
              </span>
              {option.count !== null && (
                <span className={styles.optionMeta}>
                  <span className={styles.optionCount} aria-hidden="true">{option.count}</span>
                  <UiIcon name="chevronRightLine" size="xs" strokeWidth={1.8} className={styles.optionChevron} />
                </span>
              )}
              {isLeaf && option.active && <UiIcon name="checkPath" size="xs" strokeWidth={2.5} className={styles.optionIconActive} />}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

interface HitRowProps {
  hit: SearchHit;
  query: string;
  id: string;
  pending: boolean;
  highlighted: boolean;
  onSelect: (leaf: string) => void;
}

// A result: the leaf's name (matches in accent), below it the path to its parent. Path matches show only
// when the name itself does not match.
function HitRow({ hit, query, id, pending, highlighted, onSelect }: HitRowProps) {
  const nameMatches = splitMatches(hit.name, query).some((part) => part.match);
  const rowClass = pending ? styles.optionLeafActive : highlighted ? styles.optionHighlight : styles.option;
  return (
    <Button
      id={id}
      variant="bare"
      role="option"
      tabIndex={-1}
      className={rowClass}
      aria-selected={pending}
      data-highlight={highlighted ? 'true' : undefined}
      onClick={() => onSelect(hit.leaf)}
    >
      <span className={styles.hitText}>
        <span className={styles.hitName}><Highlighted text={hit.name} query={query} /></span>
        {hit.path.length > 0 && (
          <span className={styles.hitPath}>
            {nameMatches ? hit.path.join(' › ') : <Highlighted text={hit.path.join(' › ')} query={query} />}
          </span>
        )}
      </span>
      {pending && <UiIcon name="checkPath" size="xs" strokeWidth={2.5} className={styles.optionIconActive} />}
    </Button>
  );
}

interface CategoryPickerPanelProps {
  ref?: Ref<HTMLDivElement>;
  columns: PickerColumn[];
  /** Ranked, grouped matches of the query; null while no query is set (the level columns show). */
  search: PickerSearch | null;
  /** The highlighted result (arrow keys, last click) and the one marked for „Kategorie bestätigen“. */
  activeLeaf: string | null;
  pending: string | null;
  listboxId: string;
  /** Level columns of the highlighted result's path, shown beside the results on desktop. */
  pathColumns: PickerColumn[];
  suggestion: PickerSuggestion | null;
  canGoBack: boolean;
  /** Opens the next column below a non-leaf option (leaves the search). */
  onEnter: (prefix: string) => void;
  /** A leaf chosen in a column. */
  onPickLeaf: (leaf: string) => void;
  /** A leaf chosen in the result list. */
  onSelect: (leaf: string) => void;
  onBack: () => void;
  onApplySuggestion: (leaf: string) => void;
}

// The four columns of the catalog, or the search results (list, plus the path of the highlighted one on desktop),
// under the suggestion row. Stateless; the state lives in `reducePicker`. Only leaves can be applied.
export function CategoryPickerPanel({
  ref,
  columns,
  search,
  activeLeaf,
  pending,
  listboxId,
  pathColumns,
  suggestion,
  canGoBack,
  onEnter,
  onPickLeaf,
  onSelect,
  onBack,
  onApplySuggestion,
}: CategoryPickerPanelProps) {
  const slots = Math.max(columns.length, COLUMN_SLOTS);
  const lastLabel = suggestion ? suggestion.labels.length - 1 : -1;
  const treeColumns = pathColumns.slice(-TREE_COLUMNS);
  // The path of levels entered so far (a chosen leaf is not a level), one crumb per column.
  const crumbs = columns.flatMap((column) => column.options.filter((o) => o.active && o.leaf === null));
  const leftPane = Math.max(columns.length - 2, 0);
  return (
    <div ref={ref} className={styles.content}>
      {suggestion && (
        <div className={styles.suggestion}>
          <div className={styles.suggestionPath}>
            <span className={styles.suggestionDot} aria-hidden="true" />
            <span className={styles.suggestionLabel}>Vorschlag:</span>
            {suggestion.labels.map((label, i) => (
              <span key={`${i}-${label}`} className={styles.suggestionStep}>
                {i > 0 && <span className={styles.suggestionSep} aria-hidden="true">›</span>}
                <span className={i === lastLabel ? styles.suggestionLast : styles.suggestionName}>{label}</span>
              </span>
            ))}
          </div>
          {suggestion.leaf !== null && (
            <Button variant="primary" size="sm" className={styles.suggestionApply} onClick={() => onApplySuggestion(suggestion.leaf as string)}>
              Übernehmen
            </Button>
          )}
        </div>
      )}

      <nav className={styles.crumbBar} aria-label="Kategoriepfad">
        <Button variant="outline" size="iconSm" className={cx('touchTarget', styles.crumbBack)} aria-label={BACK_LABEL} disabled={!canGoBack} onClick={onBack}>
          <UiIcon name="chevronLeft" size="xs" />
        </Button>
        {!search && crumbs.map((crumb, i) => (
          <span key={crumb.prefix} className={styles.crumbItem}>
            {i > 0 && <UiIcon name="chevronRight" size="xs-minus" />}
            {i === crumbs.length - 1 ? (
              <span className={styles.crumbCurrent} aria-current="true">{crumb.label}</span>
            ) : (
              <Button variant="bare" className={styles.crumb} onClick={() => onEnter(crumb.prefix)}>{crumb.label}</Button>
            )}
          </span>
        ))}
      </nav>

      {search ? (
        <div className={styles.columns}>
          <div className={cx(styles.column, styles.columnSearch)}>
            <div className={styles.columnTitle}>Treffer{search.total > 0 && ` (${search.total})`}</div>
            <div id={listboxId} role="listbox" aria-label="Treffer" className={styles.columnList}>
              {search.flat.length === 0 ? (
                <div className={styles.empty}>Keine Kategorien gefunden.</div>
              ) : (
                search.groups.map((group) => (
                  <div key={group.topId} role="group" aria-label={group.label} className={styles.hitGroup}>
                    <div className={styles.groupHeader} aria-hidden="true">
                      <UiIcon paths={categoryIconPaths(group.topId, group.label)} size="xs" strokeWidth={1.7} className={styles.optionIcon} />
                      <span>{group.label}</span>
                      <span className={styles.groupCount}>· {group.hits.length}</span>
                    </div>
                    {group.hits.map((hit) => (
                      <HitRow
                        key={hit.leaf}
                        hit={hit}
                        query={search.query}
                        id={hitId(listboxId, hit.leaf)}
                        pending={hit.leaf === pending}
                        highlighted={hit.leaf === activeLeaf}
                        onSelect={onSelect}
                      />
                    ))}
                  </div>
                ))
              )}
              {search.hidden > 0 && (
                <div className={styles.empty}>{search.hidden} weitere Treffer – Suche verfeinern.</div>
              )}
            </div>
          </div>
          <div className={styles.searchTree}>
            {treeColumns.length === 0 ? (
              <div className={styles.column}>
                <div className={styles.empty}>Treffer wählen, um ihn im Kategoriebaum zu sehen.</div>
              </div>
            ) : (
              treeColumns.map((column, i) => (
                <LevelColumn key={`${column.title}-${i}`} column={column} onEnter={onEnter} onPickLeaf={onPickLeaf} />
              ))
            )}
          </div>
        </div>
      ) : (
        <div className={styles.columns}>
          {Array.from({ length: slots }, (_, i) => {
            const column = columns[i];
            // Tablet shows two panes (the level before the last, or the first, and the one after it); phones only the
            // deepest level, one column at full width.
            const pane = cx(
              i === leftPane ? styles.paneLeft : i === leftPane + 1 ? styles.paneRight : styles.columnHideNarrow,
              i !== columns.length - 1 && styles.columnHidePhone,
            );
            if (!column) {
              return (
                <div key={i} className={cx(styles.column, pane)}>
                  <div className={styles.columnTitle}>{PICKER_COLUMN_TITLES[i]}</div>
                  <div className={styles.empty}>Wähle links eine Rubrik.</div>
                </div>
              );
            }
            return <LevelColumn key={i} column={column} className={pane} onEnter={onEnter} onPickLeaf={onPickLeaf} />;
          })}
        </div>
      )}
    </div>
  );
}
