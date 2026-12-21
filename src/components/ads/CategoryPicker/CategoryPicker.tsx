'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Input, Modal, UiIcon } from '@/components/ui';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { categoryLabel } from '@/lib/ads/category-path';
import {
  buildPickerCatalog,
  INITIAL_PICKER_STATE,
  pickerColumns,
  pickerKey,
  pickerSuggestion,
  pickerSearch,
  searchNav,
  reducePicker,
  resolveOpenRequest,
  type PickerAction,
  type PickerCatalog,
  type PickerState,
} from '@/lib/ads/category-picker';
import { CategoryPickerFooter, CategoryPickerHeader, CategoryPickerNotice, CategoryPickerPanel, hitId } from './CategoryPickerPanel';
import styles from './CategoryPicker.module.scss';

interface CategoryPickerProps {
  value: string;
  onChange: (value: string) => void;
  label?: ReactNode;
  disabled?: boolean;
  /** ID prefix of the level to open (e.g. where the AI walk stopped, or a suggestion chip's level). */
  startAt?: string;
  /** Changes with every request to open at `startAt`, so the same level can be asked for twice. */
  startAtSignal?: number;
  /** The request came from the user (chip click), so the focus moves into the dialog; automatic opens keep it. */
  startAtFocus?: boolean;
}

type LoadState = 'idle' | 'loading' | 'error';

const MODAL_MAX_WIDTH = 1024;

let catalogCache: PickerCatalog | null = null;

// A failed load is not cached: the next open tries again.
async function loadPickerCatalog(): Promise<PickerCatalog | null> {
  if (catalogCache) return catalogCache;
  try {
    catalogCache = buildPickerCatalog((await loadCatalog()).categories);
    return catalogCache;
  } catch {
    return null;
  }
}

export function CategoryPicker({
  value,
  onChange,
  label = 'Kategorie',
  disabled = false,
  startAt,
  startAtSignal,
  startAtFocus = false,
}: CategoryPickerProps) {
  const [catalog, setCatalog] = useState<PickerCatalog | null>(catalogCache);
  const [state, setState] = useState<PickerState>(INITIAL_PICKER_STATE);
  const [isOpen, setIsOpen] = useState(false);
  const [load, setLoad] = useState<LoadState>('idle');
  // Level a suggestion (AI, chip) asked for; null when the user opened the dialog himself.
  const [suggestedAt, setSuggestedAt] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const listboxId = useId();
  const [focusOnOpen, setFocusOnOpen] = useState(true);
  const contentRef = useRef<HTMLDivElement>(null);
  const lastRequest = useRef({ at: '', suggested: false });
  const handledSignal = useRef<number | undefined>(startAtSignal);

  useEffect(() => {
    loadPickerCatalog().then((c) => { if (c) setCatalog(c); });
  }, []);

  const act = useCallback(
    (action: PickerAction) => { if (catalog) setState((s) => reducePicker(catalog, s, action)); },
    [catalog],
  );

  // Opens at a level; without a catalog (load failed or still running) it loads it first and says so.
  // `moveFocus`: the user asked for it (click, Enter, chip, retry), so the focus goes into the dialog.
  const openAt = useCallback((at: string, moveFocus: boolean, suggested = false) => {
    lastRequest.current = { at, suggested };
    setFocusOnOpen(moveFocus);
    setSuggestedAt(suggested ? at : null);
    setIsOpen(true);
    if (catalog) {
      setState((s) => reducePicker(catalog, s, { type: 'open', at }));
      return;
    }
    setLoad('loading');
    loadPickerCatalog().then((loaded) => {
      if (!loaded) {
        setLoad('error');
        return;
      }
      setCatalog(loaded);
      setState((s) => reducePicker(loaded, s, { type: 'open', at }));
      setLoad('idle');
    });
  }, [catalog]);

  // The modal restores the focus to the field and closes on ESC and on a click beside the dialog.
  const close = useCallback(() => setIsOpen(false), []);

  // A new request to open at a level (failed AI walk, suggestion chip); never resets an open dialog.
  useEffect(() => {
    if (disabled || startAt === undefined) return;
    const request = resolveOpenRequest(startAtSignal, handledSignal.current, isOpen);
    handledSignal.current = request.handled;
    if (request.open) openAt(startAt, startAtFocus, true);
  }, [disabled, startAt, startAtSignal, startAtFocus, isOpen, openAt]);

  // Resolve current value to display text; a level the catalog lacks shows under its known parent. The raw
  // id stays out of the visible text (the ellipsis would cut it first) and goes into the tooltip.
  const displayValue = useMemo(() => {
    if (!value) return '';
    return categoryLabel(value, (id) => catalog?.categories[id]?.category_name) || value;
  }, [value, catalog]);

  const columns = useMemo(() => (catalog ? pickerColumns(catalog, state) : []), [catalog, state]);
  // The search runs over the whole catalog, whatever level is shown behind it.
  const search = useMemo(() => (catalog ? pickerSearch(catalog, state.query) : null), [catalog, state.query]);
  // The highlighted result: the arrow keys' / last click's, else the first one.
  const activeLeaf = search ? (highlight ?? search.flat[0]?.leaf ?? null) : null;
  // The path of the highlighted result as level columns (the chosen one when nothing is highlighted).
  const pathColumns = useMemo(() => {
    const leaf = activeLeaf ?? (search ? state.pending : null);
    if (!catalog || !leaf) return [];
    return pickerColumns(catalog, { within: leaf.split('/').slice(0, -1).join('/'), pending: leaf, query: '' });
  }, [catalog, search, activeLeaf, state.pending]);
  const suggestion = useMemo(
    () => (catalog && suggestedAt !== null ? pickerSuggestion(catalog, suggestedAt) : null),
    [catalog, suggestedAt],
  );

  // The path, the pending leaf and the highlighted result stay in view in their (possibly long) lists.
  useEffect(() => {
    if (!isOpen) return;
    contentRef.current?.querySelectorAll('[data-active="true"], [data-highlight="true"]').forEach((el) => el.scrollIntoView?.({ block: 'nearest' }));
  }, [isOpen, columns, pathColumns, activeLeaf]);

  const onSearch = (query: string) => {
    setHighlight(null);
    act({ type: 'search', query });
  };

  // A result clicked in the list or in the path: it becomes the highlighted and the pending one.
  const onSelect = (leaf: string) => {
    setHighlight(leaf);
    act({ type: 'select', leaf });
  };

  const apply = (leaf: string | null) => {
    if (!leaf) return;
    onChange(leaf);
    close();
  };

  // React bubbles key events of the portal'd dialog up to this wrapper too (Escape is the modal's job).
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return;
    const onInput = (e.target as HTMLElement).tagName === 'INPUT';
    // With results shown the search field walks them: arrows move the highlight, Enter marks, then applies.
    if (isOpen && search && onInput) {
      const nav = searchNav(e.key, { flat: search.flat.map((h) => h.leaf), active: activeLeaf, pending: state.pending });
      if (nav.prevent) {
        e.preventDefault();
        setHighlight(nav.active);
        if (nav.action === 'select' && nav.active) act({ type: 'select', leaf: nav.active });
        else if (nav.action === 'apply') apply(state.pending);
        return;
      }
    }
    const { action, prevent } = pickerKey(e.key, {
      isOpen,
      hasValue: value !== '',
      hasPending: state.pending !== null,
      onInput,
    });
    if (prevent) e.preventDefault();
    if (action === 'open') openAt(value, true);
    else if (action === 'clear') onChange('');
    else if (action === 'apply') apply(state.pending);
  };

  const status = !catalog ? (load === 'error' ? 'error' : 'loading') : 'ready';

  return (
    <div className={styles.wrapper} onKeyDown={handleKeyDown}>
      <div className={styles.inputWrap}>
        <Input
          label={label}
          placeholder="Kategorie wählen…"
          value={displayValue}
          title={value && displayValue !== value ? value : undefined}
          className={styles.categoryInput}
          readOnly
          onClick={disabled || isOpen ? undefined : () => openAt(value, true)}
          autoComplete="off"
          disabled={disabled}
        />
        <UiIcon name="caretDownPoly" size="xs-minus" className={styles.chevron} />
      </div>

      <Modal
        open={isOpen}
        onClose={close}
        title="Kategorie wählen"
        maxWidth={MODAL_MAX_WIDTH}
        fullScreenMobile
        autoFocus={focusOnOpen}
        sheet
        header={(
          <CategoryPickerHeader
            query={state.query}
            searchDisabled={!catalog}
            listboxId={search && search.flat.length > 0 ? listboxId : undefined}
            activeOptionId={search && activeLeaf ? hitId(listboxId, activeLeaf) : undefined}
            onSearch={onSearch}
            onClose={close}
          />
        )}
        footer={(
          <CategoryPickerFooter
            status={status}
            canApply={state.pending !== null}
            searching={search !== null}
            onApply={() => apply(state.pending)}
            onRetry={() => openAt(lastRequest.current.at, true, lastRequest.current.suggested)}
            onCancel={close}
          />
        )}
      >
        {catalog ? (
          <CategoryPickerPanel
            ref={contentRef}
            columns={columns}
            search={search}
            activeLeaf={activeLeaf}
            pending={state.pending}
            listboxId={listboxId}
            pathColumns={pathColumns}
            suggestion={suggestion}
            canGoBack={state.within !== '' || state.query !== ''}
            onEnter={(prefix) => { setHighlight(null); act({ type: 'enter', prefix }); }}
            onPickLeaf={(leaf) => (search ? onSelect(leaf) : act({ type: 'open', at: leaf }))}
            onSelect={onSelect}
            onBack={() => { setHighlight(null); act({ type: 'back' }); }}
            onApplySuggestion={apply}
          />
        ) : (
          <CategoryPickerNotice status={status === 'error' ? 'error' : 'loading'} />
        )}
      </Modal>
    </div>
  );
}
