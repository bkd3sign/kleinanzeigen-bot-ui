import type { ReactNode } from 'react';
import { formatInt } from '@/lib/format-number';
import styles from './FieldCounter.module.scss';

export interface FieldCount {
  /** Current length of the value. */
  value: number;
  max: number;
  /** Shown as „· min. N“ (warning colour) while a non-empty value is shorter. */
  min?: number;
  /** Short form „58/65“ for compact cards; default is the full sentence. */
  compact?: boolean;
}

/** Label row of a field: the label left, „223 Zeichen (2.777 Zeichen übrig)“ right (shared by Input and Textarea). */
export function FieldLabelRow({ label, labelClassName, htmlFor, count }: {
  label: ReactNode;
  labelClassName: string;
  htmlFor: string;
  count?: FieldCount;
}) {
  const tooShort = count?.min != null && count.value > 0 && count.value < count.min;
  const nearMax = count != null && count.max - count.value < Math.max(5, Math.round(count.max * 0.05));
  return (
    <div className={styles.row}>
      <label htmlFor={htmlFor} className={labelClassName}>{label}</label>
      {count && (
        <span className={`${styles.count} ${tooShort || nearMax ? styles.countWarning : ''}`} aria-live="polite">
          {count.compact ? `${formatInt(count.value)}/${formatInt(count.max)}` : `${formatInt(count.value)} Zeichen (${formatInt(count.max - count.value)} Zeichen übrig)`}{tooShort ? ` · min. ${count.min}` : ''}
        </span>
      )}
    </div>
  );
}
