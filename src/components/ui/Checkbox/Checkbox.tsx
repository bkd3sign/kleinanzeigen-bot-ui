import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './Checkbox.module.scss';

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label: ReactNode;
  /** `lg`: a larger, more prominent box for a checkbox as a row's main control (e.g. in a ChoiceItem). */
  boxSize?: 'md' | 'lg';
}

/**
 * Checkbox with its label in the app's look (the square of SelectCheck). The native input stays in the DOM for
 * keyboard, screen readers and forms (`register()` works as on a plain input); `className` is for layout only.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ label, boxSize = 'md', className, ...rest }, ref) {
  const classes = [styles.checkbox, boxSize === 'lg' && styles.lg, className].filter(Boolean).join(' ');
  return (
    <label className={classes}>
      <input ref={ref} type="checkbox" className={styles.input} {...rest} />
      <span className={styles.box} aria-hidden="true">
        <UiIcon name="tick" size="2xs" strokeWidth={3.5} />
      </span>
      <span>{label}</span>
    </label>
  );
});
