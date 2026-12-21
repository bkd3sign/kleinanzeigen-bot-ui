import { Spinner } from '@/components/ui/Spinner/Spinner';
import { FieldHint } from '@/components/ui/FieldHint/FieldHint';
import { CATEGORY_SPINNER_TEXT, categorySourceLabel } from '@/lib/ads/category-source';
import type { ResolveResult } from '@/lib/ads/resolve-category-attributes';
import styles from './AdForm.module.scss';

export type CategoryHint =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'chosen'; source: ResolveResult['category_source'] };

// Status line under the category field: spinner while the AI works, the source of a chosen
// category, or the hint to pick one by hand. Kleinanzeigen's chips are the answer when there are
// any, so the hint to pick by hand appears only without them.
export function CategorySuggestHint({ hint, hasKaChips = false }: { hint: CategoryHint; hasKaChips?: boolean }) {
  if (hint.kind === 'none' && hasKaChips) return null;
  if (hint.kind === 'chosen') {
    const label = categorySourceLabel(hint.source);
    return label ? <FieldHint status className={styles.hugStatus}>{label}</FieldHint> : null;
  }
  return (
    <FieldHint status className={styles.hugStatus}>
      {hint.kind === 'loading'
        ? <><Spinner size="sm" />{CATEGORY_SPINNER_TEXT}</>
        : 'Keine passende Kategorie gefunden – bitte selbst wählen.'}
    </FieldHint>
  );
}
