import React, { useCallback, useMemo, useRef, useState } from 'react';

export type SortDir = 'asc' | 'desc';

/** Direction after a click on `key`: the active key flips its direction, another key starts with `firstDir`. */
export function nextSortDir<K extends string>(key: K, activeKey: K, activeDir: SortDir, firstDir: SortDir = 'asc'): SortDir {
  if (key !== activeKey) return firstDir;
  return activeDir === 'asc' ? 'desc' : 'asc';
}

/** Sorted copy of `items`; items without a value for the key (`isMissing`) stay last in both directions. */
export function sortItems<T, K extends string>(
  items: readonly T[],
  key: K,
  dir: SortDir,
  compareFn: (a: T, b: T, key: K) => number,
  isMissing?: (item: T, key: K) => boolean,
): T[] {
  const copy = [...items];
  copy.sort((a, b) => {
    if (isMissing) {
      const aMissing = isMissing(a, key);
      if (aMissing !== isMissing(b, key)) return aMissing ? 1 : -1;
    }
    const cmp = compareFn(a, b, key);
    return dir === 'asc' ? cmp : -cmp;
  });
  return copy;
}

/**
 * Generic sort hook for table columns.
 * compareFn receives (a, b, sortKey) and should return a number like Array.sort; `isMissing` keeps items without a
 * value for the key at the end in both directions.
 */
export function useSort<T, K extends string>(
  items: T[],
  defaultKey: K,
  compareFn: (a: T, b: T, key: K) => number,
  isMissing?: (item: T, key: K) => boolean,
) {
  const [sortKey, setSortKey] = useState<K>(defaultKey);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Stable refs so the useMemo below doesn't re-run when the function identities change
  const compareFnRef = useRef(compareFn);
  compareFnRef.current = compareFn;
  const isMissingRef = useRef(isMissing);
  isMissingRef.current = isMissing;

  const handleSort = useCallback((key: K) => {
    setSortDir((prev) => nextSortDir(key, sortKey, prev));
    setSortKey(key);
  }, [sortKey]);

  const sorted = useMemo(
    () => sortItems(items, sortKey, sortDir, compareFnRef.current, isMissingRef.current),
    [items, sortKey, sortDir],
  );

  // Returns a sort indicator icon element using global CSS classes (sortIcon / sortIconActive)
  const sortIcon = useCallback((col: K): React.ReactElement | null => {
    if (sortKey !== col) return null;
    return React.createElement('span', { className: 'sortIconActive' }, sortDir === 'asc' ? '↑' : '↓');
  }, [sortKey, sortDir]);

  return { sorted, sortKey, sortDir, handleSort, sortIcon };
}
