'use client';

import { useEffect, useMemo, useState } from 'react';
import { getLabel, formatAttrValue, DERIVED_ATTRIBUTES, shortKey } from '@/lib/ads/category-attributes';
import { loadCatalog, buildAttrDisplayMap, buildAttrMeta, type AttrMeta } from '@/lib/ads/category-attributes-client';
import { requiredMissing } from '@/lib/ads/attribute-checks';
import type { Catalog } from '@/types/catalog';
import { UiIcon } from '@/components/ui';
import styles from './AttributeChips.module.scss';

interface Props {
  attrs: Record<string, unknown>;
  categoryId?: string;
  plainAttrs?: string[];
}

export function AttributeChips({ attrs, categoryId, plainAttrs }: Props) {
  const [displayMap, setDisplayMap] = useState<Record<string, Record<string, string>>>({});
  const [meta, setMeta] = useState<AttrMeta>({ units: {}, labels: {} });
  const [catalog, setCatalog] = useState<Catalog | null>(null);

  useEffect(() => {
    if (!categoryId) return;
    loadCatalog()
      .then((data) => {
        setCatalog(data);
        setDisplayMap(buildAttrDisplayMap(categoryId, data));
        setMeta(buildAttrMeta(categoryId, data));
      })
      .catch(() => {});
  }, [categoryId]);

  // Derived attributes (Versand) come from a regular ad field, not from special_attributes.
  const isShown = (k: string) => !(shortKey(k) in DERIVED_ATTRIBUTES);
  const entries = Object.entries(attrs).filter(([k, v]) => v != null && v !== '' && isShown(k));

  // Required fields left empty are flagged as gaps: the same rule as the form and the API (dependencies and
  // pinned values count), without Versand, which comes from a regular ad field. A month/year pair is one gap,
  // named by the pair's label (e.g. „Erstzulassung“).
  const missing = useMemo(() => {
    if (!catalog || !categoryId) return [];
    return requiredMissing({ category: categoryId, special_attributes: attrs }, catalog)
      .filter((a) => !(shortKey(a.key) in DERIVED_ATTRIBUTES))
      .map((a) => ({ key: shortKey(a.key), label: a.label }));
  }, [catalog, categoryId, attrs]);

  const labelOf = (k: string) => meta.labels[shortKey(k)] ?? getLabel(k);

  if (!entries.length && !plainAttrs?.length && !missing.length) return null;

  return (
    <div className={styles.root}>
      {plainAttrs?.map((label) => {
        const colonIdx = label.indexOf(': ');
        if (colonIdx !== -1) {
          const prefix = label.slice(0, colonIdx);
          const value = label.slice(colonIdx + 2);
          return (
            <span key={label} className={styles.chip}>
              <span className={styles.chipLabel}>{prefix}:</span>
              {value}
            </span>
          );
        }
        return (
          <span key={label} className={styles.chip}>
            {label}
          </span>
        );
      })}
      {entries.map(([k, v]) => {
        const rawVal = String(v);
        if (rawVal === 'true' || rawVal === 'false') {
          const isTrue = rawVal === 'true';
          return (
            <span key={k} className={styles.chip}>
              <span className={styles.chipLabel}>{labelOf(k)}</span>
              {isTrue ? (
                <UiIcon name="tick12" size={11} viewBox="0 0 12 12" className={styles.chipBoolTrue} />
              ) : (
                <UiIcon name="close12" size={11} viewBox="0 0 12 12" className={styles.chipBoolFalse} />
              )}
            </span>
          );
        }
        const displayVal = displayMap[k]?.[rawVal] ?? formatAttrValue(rawVal, meta.units[shortKey(k)]);
        return (
          <span key={k} className={styles.chip}>
            <span className={styles.chipLabel}>{labelOf(k)}:</span>
            {displayVal}
          </span>
        );
      })}
      {missing.map(({ key, label }) => (
        <span key={`missing-${key}`} className={`${styles.chip} ${styles.chipMissing}`}>
          <span className={`${styles.chipLabel} ${styles.chipLabelMissing}`}>{label}:</span>
          –
        </span>
      ))}
    </div>
  );
}
