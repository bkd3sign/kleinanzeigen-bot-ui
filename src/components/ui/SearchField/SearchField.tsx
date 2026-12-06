import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { CloseButton } from '../CloseButton/CloseButton';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './SearchField.module.scss';

interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className'> {
  value: string;
  onChange: (value: string) => void;
  /** Shows a × („Suche leeren“) while there is text; called instead of clearing locally. */
  onClear?: () => void;
  /** Shown at the right end while the field is empty (e.g. a ⌘K hint). */
  hint?: ReactNode;
  /** Layout only (width, flex). */
  className?: string;
}

/** The one search field: white round pill with a magnifier, accent focus ring, optional clear button. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
  ({ value, onChange, onClear, hint, className, type = 'search', ...rest }, ref) => (
    <div className={className ? `${styles.wrap} ${className}` : styles.wrap}>
      <UiIcon name="searchPath" className={styles.icon} />
      <input ref={ref} type={type} className={styles.input} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
      {value && onClear ? <CloseButton onClick={onClear} aria-label="Suche leeren" /> : hint}
    </div>
  ),
);

SearchField.displayName = 'SearchField';
