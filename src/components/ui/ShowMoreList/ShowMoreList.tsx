'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '../Button/Button';
import { LinkButton } from '../LinkButton/LinkButton';
import styles from './ShowMoreList.module.scss';

export const SHOW_MORE_INITIAL = 5;

/** Footer row with the one show-more button; also used alone for lists that load more from the server. */
export function ShowMoreButton({
  label,
  onClick,
  expanded,
  controls,
  loading,
}: {
  label: string;
  onClick: () => void;
  /** Set for a list that folds in place (adds `aria-expanded`); omit for load-more buttons. */
  expanded?: boolean;
  /** Id of the list the button reveals. */
  controls?: string;
  loading?: boolean;
}) {
  return (
    <div className={styles.footer}>
      <Button variant="secondary" size="sm" aria-expanded={expanded} aria-controls={controls} loading={loading} onClick={onClick}>
        {label}
      </Button>
    </div>
  );
}

interface ShowMoreListProps<T> {
  items: readonly T[];
  /** Id for the list element when something else already refers to it; generated otherwise. */
  id?: string;
  /** Entries shown while folded (default 5). */
  initial?: number;
  /** Renders the list for the visible entries; put `listId` on the element that holds them. */
  children: (visible: readonly T[], listId: string) => ReactNode;
  /** Text of the folded control; defaults to the show-all text with the count. */
  moreLabel?: (hidden: number, total: number) => string;
  /** Text of the unfolded control; defaults to the show-less text. */
  lessLabel?: string;
  /** `button` (default): a row below the list. `link`: an inline text link right after the entries, after `separator`. */
  control?: 'button' | 'link';
  separator?: ReactNode;
}

/** Shows the first entries of a list and folds the rest behind a show-all / show-less control. */
export function ShowMoreList<T>({
  items,
  id,
  initial = SHOW_MORE_INITIAL,
  children,
  moreLabel = (_hidden, total) => `Alle ${total} anzeigen`,
  lessLabel = 'Weniger anzeigen',
  control = 'button',
  separator,
}: ShowMoreListProps<T>) {
  const generatedId = useId();
  const listId = id ?? generatedId;
  const [expanded, setExpanded] = useState(false);

  if (items.length <= initial) return <>{children(items, listId)}</>;

  const visible = expanded ? items : items.slice(0, initial);
  const label = expanded ? lessLabel : moreLabel(items.length - initial, items.length);
  const toggle = () => setExpanded((v) => !v);

  return (
    <>
      {children(visible, listId)}
      {control === 'link' ? (
        <>
          {separator}
          <LinkButton aria-expanded={expanded} aria-controls={listId} onClick={toggle}>{label}</LinkButton>
        </>
      ) : (
        <ShowMoreButton label={label} expanded={expanded} controls={listId} onClick={toggle} />
      )}
    </>
  );
}
