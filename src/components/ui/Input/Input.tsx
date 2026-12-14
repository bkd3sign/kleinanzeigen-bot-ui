import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { FieldLabelRow, type FieldCount } from '../FieldCounter/FieldCounter';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './Input.module.scss';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  error?: string;
  /** Red border and `aria-invalid` without a message (the message sits under another field). */
  invalid?: boolean;
  hint?: string;
  /** Plausibility hint in warning color; saving is not blocked. Shown instead of `hint`, never with `error`. */
  warning?: string;
  required?: boolean;
  /** Star and `aria-required` like `required`, but no native attribute: only the app's own validation decides (no browser bubble). */
  softRequired?: boolean;
  /** Unit shown inside the field at the right edge (e.g. "m²"). */
  suffix?: string;
  /** Character count in the label row („51 / 65 Zeichen“). */
  count?: FieldCount;
  /** Tight field for toolbars and popovers: 36px (touch screens keep the full height), 13px text, no bottom margin. */
  compact?: boolean;
  /** No bottom margin: the field sits in a row or grid that sets its own spacing. */
  flush?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, invalid, hint, warning, required, softRequired, suffix, count, compact, flush, className, id: externalId, ...rest }, ref) => {
    const internalId = useId();
    const inputId = externalId ?? internalId;
    // A password field gets the eye toggle; every password input in the app goes through this component.
    const isPassword = rest.type === 'password';
    const [reveal, setReveal] = useState(false);
    const revealRef = useRef<HTMLButtonElement>(null);

    // Hide the password again on submit, so it is never left readable and password managers see a password field.
    useEffect(() => {
      const form = revealRef.current?.form;
      if (!form || !reveal) return;
      const hide = () => setReveal(false);
      form.addEventListener('submit', hide);
      return () => form.removeEventListener('submit', hide);
    }, [reveal]);

    const labelClasses = [styles.formLabel, (required || softRequired) && styles.formLabelRequired]
      .filter(Boolean)
      .join(' ');

    const inputClasses = [styles.formInput, compact && styles.formInputCompact, (error || invalid) && styles.formInputError, (suffix || isPassword) && styles.formInputWithSuffix, className]
      .filter(Boolean)
      .join(' ');

    const field = (
      <input
        ref={ref}
        id={inputId}
        className={inputClasses}
        aria-invalid={!!error || !!invalid}
        aria-describedby={[error ? `${inputId}-error` : warning ? `${inputId}-warning` : hint ? `${inputId}-hint` : null, suffix ? `${inputId}-unit` : null].filter(Boolean).join(' ') || undefined}
        required={required}
        aria-required={softRequired || undefined}
        {...rest}
        type={isPassword && reveal ? 'text' : rest.type}
      />
    );

    return (
      <div className={compact || flush ? `${styles.formGroup} ${styles.formGroupFlush}` : styles.formGroup}>
        {label && (
          <FieldLabelRow label={label} labelClassName={labelClasses} htmlFor={inputId} count={count} />
        )}
        {isPassword ? (
          <div className={styles.inputWrap}>
            {field}
            {/* preventDefault on mousedown keeps focus and caret in the field while toggling */}
            <button ref={revealRef} type="button" className={styles.revealButton} onMouseDown={(e) => e.preventDefault()} onClick={() => setReveal((v) => !v)} aria-label={reveal ? 'Passwort verbergen' : 'Passwort anzeigen'} disabled={rest.disabled}>
              <UiIcon name={reveal ? 'eyeOff' : 'eye'} size={18} />
            </button>
          </div>
        ) : suffix ? (
          <div className={styles.inputWrap}>
            {field}
            <span id={`${inputId}-unit`} className="srOnly">Einheit: {suffix}</span>
            <span className={styles.inputSuffix} aria-hidden="true">{suffix}</span>
          </div>
        ) : field}
        {error && (
          <span id={`${inputId}-error`} className={styles.formError} role="alert">
            {error}
          </span>
        )}
        {warning && !error && (
          <span id={`${inputId}-warning`} className={styles.formWarning}>
            {warning}
          </span>
        )}
        {hint && !error && !warning && (
          <span id={`${inputId}-hint`} className={styles.formHint}>
            {hint}
          </span>
        )}
      </div>
    );
  },
);

Input.displayName = 'Input';
