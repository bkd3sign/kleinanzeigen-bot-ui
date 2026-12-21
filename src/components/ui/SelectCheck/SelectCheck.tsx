import type { ButtonHTMLAttributes, ReactElement } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './SelectCheck.module.scss';

interface SelectCheckProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Whether the item is part of the selection; also sets aria-pressed. */
  checked: boolean;
  /** `photo`: round check on an image; `box`: quiet checkbox beside a table row title. */
  variant?: 'photo' | 'box';
}

/** Selection tick for cards and table rows. Position and reveal behaviour come from the caller's className. */
export function SelectCheck({ checked, variant = 'box', className, type = 'button', ...rest }: SelectCheckProps): ReactElement {
  const classes = [styles.check, variant === 'photo' ? styles.photo : styles.box, checked && styles.on, className].filter(Boolean).join(' ');
  const size = variant === 'photo' ? 'xs-minus' : '2xs';
  return (
    <button type={type} aria-pressed={checked} className={classes} {...rest}>
      <UiIcon name="tick" size={size} strokeWidth={variant === 'photo' ? 3 : 3.5} />
    </button>
  );
}
