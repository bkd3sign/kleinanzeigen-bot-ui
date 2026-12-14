import { forwardRef, useId, type SelectHTMLAttributes, type ReactNode } from 'react';
import styles from './Select.module.scss';
import type { SelectOption } from '@/types/ui';

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label?: ReactNode;
  /** Shown right-aligned on the label row (a live status of the chosen value). */
  labelAside?: ReactNode;
  error?: string;
  /** Plausibility hint in warning color; saving is not blocked. Shown instead of `hint`, never with `error`. */
  warning?: string;
  hint?: string;
  required?: boolean;
  /** Star and `aria-required` like `required`, but no native attribute: only the app's own validation decides (no browser bubble). */
  softRequired?: boolean;
  options: SelectOption[];
  placeholder?: string;
  /** Tight field for toolbars and popovers: 36px (touch screens keep the full height), 13px text, no bottom margin. */
  compact?: boolean;
  /** No bottom margin: the field sits in a row or grid that sets its own spacing. */
  flush?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  (
    { label, labelAside, error, warning, hint, required, softRequired, options, placeholder, compact, flush, className, id: externalId, ...rest },
    ref,
  ) => {
    const internalId = useId();
    const selectId = externalId ?? internalId;

    const labelClasses = [styles.formLabel, (required || softRequired) && styles.formLabelRequired]
      .filter(Boolean)
      .join(' ');

    const selectClasses = [styles.formSelect, compact && styles.formSelectCompact, error && styles.formSelectError, className]
      .filter(Boolean)
      .join(' ');

    return (
      <div className={compact || flush ? `${styles.formGroup} ${styles.formGroupFlush}` : styles.formGroup}>
        {label && !labelAside && (
          <label htmlFor={selectId} className={labelClasses}>
            {label}
          </label>
        )}
        {label && labelAside && (
          <div className={styles.labelRow}>
            <label htmlFor={selectId} className={labelClasses}>
              {label}
            </label>
            {labelAside}
          </div>
        )}
        <select
          ref={ref}
          id={selectId}
          className={selectClasses}
          aria-invalid={!!error}
          aria-describedby={[error ? `${selectId}-error` : warning ? `${selectId}-warning` : hint ? `${selectId}-hint` : null].filter(Boolean).join(' ') || undefined}
          required={required}
          aria-required={softRequired || undefined}
          {...rest}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {error && (
          <span id={`${selectId}-error`} className={styles.formError} role="alert">
            {error}
          </span>
        )}
        {warning && !error && (
          <span id={`${selectId}-warning`} className={styles.formWarning}>
            {warning}
          </span>
        )}
        {hint && !error && !warning && (
          <span id={`${selectId}-hint`} className={styles.formHint}>
            {hint}
          </span>
        )}
      </div>
    );
  },
);

Select.displayName = 'Select';
