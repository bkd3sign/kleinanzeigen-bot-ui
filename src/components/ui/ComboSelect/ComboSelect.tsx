'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import selectStyles from '../Select/Select.module.scss';
import styles from './ComboSelect.module.scss';
import type { SelectOption } from '@/types/ui';
import { filterOptions, firstMatchIndex, hasMatches, isSearchable, placeList, typeAheadIndex, type ListPlacement } from './combo-logic';

const px = (n: number | undefined) => (n === undefined ? undefined : `${n}px`);

export interface ComboSelectProps {
  label?: ReactNode;
  error?: string;
  hint?: string;
  required?: boolean;
  /** Star and `aria-required` like `required`; a button has no native validation, so both only mark the field. */
  softRequired?: boolean;
  options: SelectOption[];
  value: string;
  /** Same shape as the change event of `Select`, so callers switch without changes. */
  onChange: (e: { target: { value: string } }) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Dropdown with the same field look as `Select`. The list opens in a portal under the field; with more than
 * SEARCH_THRESHOLD options it starts with a search field. The empty choice and the selected option stay
 * in the list while filtering.
 */
export function ComboSelect({ label, error, hint, required, softRequired, options, value, onChange, disabled, id: externalId, className }: ComboSelectProps) {
  const internalId = useId();
  const id = externalId ?? internalId;
  const listId = `${id}-list`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [placement, setPlacement] = useState<ListPlacement | null>(null);

  const searchable = isSearchable(options);
  const shown = useMemo(() => (searchable ? filterOptions(options, query, value) : options), [options, query, value, searchable]);
  const noHits = searchable && !hasMatches(options, query);
  const selected = options.find((o) => o.value === value);

  const close = useCallback((restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const open = (seed = '') => {
    if (disabled) return;
    const list = isSearchable(options) ? filterOptions(options, seed, value) : options;
    setQuery(seed);
    setActive(seed ? firstMatchIndex(list, seed) : Math.max(0, list.findIndex((o) => o.value === value)));
    setIsOpen(true);
  };

  const choose = (option: SelectOption | undefined) => {
    if (!option) return;
    onChange({ target: { value: option.value } });
    close(true);
  };

  const updatePlacement = useCallback(() => {
    const field = triggerRef.current?.getBoundingClientRect();
    if (!field) return;
    const vv = window.visualViewport;
    const headerBottom = document.querySelector('[data-app-header]')?.getBoundingClientRect().bottom ?? 0;
    setPlacement(placeList(field, {
      top: Math.max(vv ? vv.offsetTop : 0, headerBottom),
      bottom: vv ? vv.offsetTop + vv.height : window.innerHeight,
      height: window.innerHeight,
    }));
  }, []);

  // Follows the field while the page scrolls or the viewport (keyboard) changes.
  useLayoutEffect(() => {
    if (!isOpen) {
      setPlacement(null);
      return;
    }
    updatePlacement();
    window.addEventListener('resize', updatePlacement);
    window.addEventListener('scroll', updatePlacement, true);
    window.visualViewport?.addEventListener('resize', updatePlacement);
    window.visualViewport?.addEventListener('scroll', updatePlacement);
    return () => {
      window.removeEventListener('resize', updatePlacement);
      window.removeEventListener('scroll', updatePlacement, true);
      window.visualViewport?.removeEventListener('resize', updatePlacement);
      window.visualViewport?.removeEventListener('scroll', updatePlacement);
    };
  }, [isOpen, updatePlacement]);

  // Focus goes to the search field as soon as the list is placed.
  const placed = placement !== null;
  useEffect(() => {
    if (isOpen && placed) searchRef.current?.focus({ preventScroll: true });
  }, [isOpen, placed]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) panelRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, active, placed]);

  // A disabled field cannot stay open.
  useEffect(() => {
    if (disabled) setIsOpen(false);
  }, [disabled]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const inSearch = e.target === searchRef.current;
    const last = shown.length - 1;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault();
        if (!isOpen) return open();
        setActive((a) => Math.min(last, Math.max(0, a + (e.key === 'ArrowDown' ? 1 : -1))));
        return;
      }
      case 'Home':
      case 'End':
        if (inSearch) return;
        e.preventDefault();
        if (!isOpen) return open();
        setActive(e.key === 'Home' ? 0 : last);
        return;
      case 'Enter':
        // Never submits the surrounding form.
        e.preventDefault();
        if (isOpen) choose(shown[active]);
        else open();
        return;
      case ' ':
        if (inSearch) return;
        e.preventDefault();
        if (isOpen) choose(shown[active]);
        else open();
        return;
      case 'Escape':
        if (!isOpen) return;
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      case 'Tab':
        if (isOpen) close(false);
        return;
      default:
        if (inSearch || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        if (searchable) return open(e.key);
        if (!isOpen) open();
        setActive((a) => {
          const at = typeAheadIndex(shown, e.key, a);
          return at >= 0 ? at : a;
        });
    }
  };

  const labelClasses = [selectStyles.formLabel, (required || softRequired) && selectStyles.formLabelRequired].filter(Boolean).join(' ');
  const triggerClasses = [selectStyles.formSelect, styles.trigger, isOpen && styles.triggerOpen, !value && styles.triggerEmpty, error && selectStyles.formSelectError, className]
    .filter(Boolean)
    .join(' ');

  const activeId = isOpen && shown[active] ? `${id}-opt-${active}` : undefined;

  return (
    <div className={selectStyles.formGroup}>
      {label && (
        <label htmlFor={id} className={labelClasses}>
          {label}
        </label>
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        className={triggerClasses}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={searchable ? undefined : activeId}
        aria-invalid={!!error}
        aria-required={required || softRequired || undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        data-value={value}
        data-option-labels={options.map((o) => o.label).join(' · ')}
        onClick={() => (isOpen ? close(false) : open())}
        onKeyDown={onKeyDown}
      >
        {selected?.label ?? ''}
      </button>
      {isOpen &&
        createPortal(
          <div
            ref={panelRef}
            className={`${styles.panel}${placement ? ` ${styles.panelPlaced}` : ''}`}
            style={{
              '--panel-left': px(placement?.left),
              '--panel-width': px(placement?.width),
              '--panel-top': px(placement?.top),
              '--panel-bottom': px(placement?.bottom),
              '--panel-max-height': px(placement?.maxHeight),
            } as CSSProperties}
          >
            {searchable && (
              <div className={styles.searchRow}>
                <input
                  ref={searchRef}
                  type="search"
                  className={styles.search}
                  placeholder="Suchen …"
                  aria-label={`${typeof label === 'string' ? label : 'Auswahl'} durchsuchen`}
                  aria-controls={listId}
                  aria-activedescendant={activeId}
                  autoComplete="off"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(firstMatchIndex(filterOptions(options, e.target.value, value), e.target.value));
                  }}
                  onKeyDown={onKeyDown}
                />
              </div>
            )}
            <div className={styles.scroll}>
              <ul id={listId} role="listbox" className={styles.list} aria-label={typeof label === 'string' ? label : undefined}>
                {shown.map((o, i) => (
                  <li
                    key={o.value}
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={o.value === value}
                    data-active={i === active}
                    className={[styles.option, i === active && styles.optionActive, o.value === value && styles.optionSelected].filter(Boolean).join(' ')}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose(o)}
                  >
                    <span className={styles.optionText}>{o.label}</span>
                  </li>
                ))}
              </ul>
              {noHits && <div className={styles.noHits}>Keine Treffer</div>}
            </div>
          </div>,
          document.body,
        )}
      {error && (
        <span id={`${id}-error`} className={selectStyles.formError} role="alert">
          {error}
        </span>
      )}
      {hint && !error && (
        <span id={`${id}-hint`} className={selectStyles.formHint}>
          {hint}
        </span>
      )}
    </div>
  );
}
