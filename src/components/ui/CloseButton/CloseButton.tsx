import type { ButtonHTMLAttributes, ReactElement } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './CloseButton.module.scss';

/** Round × on a grey disc: closes a modal, panel, banner or popover. Same look everywhere; `size="sm"` (24px) for
 *  one-line inline notices. */
export function CloseButton({ className, type = 'button', size = 'md', 'aria-label': label = 'Schließen', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { size?: 'md' | 'sm' }): ReactElement {
  const classes = [styles.close, size === 'sm' && styles.closeSm, className].filter(Boolean).join(' ');
  return (
    <button type={type} aria-label={label} className={classes} {...rest}>
      <UiIcon name="close" size={size === 'sm' ? 12 : 14} />
    </button>
  );
}
