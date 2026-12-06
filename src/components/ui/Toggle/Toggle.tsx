import { useId, type ChangeEvent, type ReactElement, type ReactNode } from 'react';
import styles from './Toggle.module.scss';

interface ToggleProps {
  label?: ReactNode;
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  /** Field label above the panel, like Input/Select: the toggle then sits in a form row beside them, same label line and box height. */
  fieldLabel?: ReactNode;
}

export function Toggle({
  label,
  checked = false,
  onChange,
  disabled = false,
  id: externalId,
  fieldLabel,
}: ToggleProps): ReactElement {
  const internalId = useId();
  const toggleId = externalId ?? internalId;

  function handleChange(e: ChangeEvent<HTMLInputElement>): void {
    onChange?.(e.target.checked);
  }

  const wrapperClasses = [styles.toggle, label && styles.toggleRow, label && fieldLabel && styles.toggleRowField, disabled && styles.toggleDisabled]
    .filter(Boolean)
    .join(' ');

  const trackClasses = [styles.toggleTrack, checked && styles.toggleTrackChecked]
    .filter(Boolean)
    .join(' ');

  const thumbClasses = [styles.toggleThumb, checked && styles.toggleThumbChecked]
    .filter(Boolean)
    .join(' ');

  const toggle = (
    <label htmlFor={toggleId} className={wrapperClasses}>
      {label && <span className={styles.toggleLabel}>{label}</span>}
      <input
        id={toggleId}
        type="checkbox"
        className={styles.toggleInput}
        checked={checked}
        onChange={handleChange}
        disabled={disabled}
        role="switch"
        aria-checked={checked}
      />
      <span className={trackClasses}>
        <span className={thumbClasses} />
      </span>
    </label>
  );

  if (!fieldLabel) return toggle;
  return (
    <div className={styles.toggleField} role="group" aria-labelledby={`${toggleId}-field`}>
      <span id={`${toggleId}-field`} className={styles.toggleFieldLabel}>{fieldLabel}</span>
      {toggle}
    </div>
  );
}
