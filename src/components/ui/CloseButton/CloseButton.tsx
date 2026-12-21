import type { ButtonHTMLAttributes, ReactElement } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './CloseButton.module.scss';

/** Round × on a grey disc (the `iconSm` button size): closes a modal, panel, banner or popover. Same look everywhere. */
export function CloseButton({ className, type = 'button', 'aria-label': label = 'Schließen', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>): ReactElement {
  const classes = [styles.close, className].filter(Boolean).join(' ');
  return (
    <button type={type} aria-label={label} className={classes} {...rest}>
      <UiIcon name="close" size="xs" />
    </button>
  );
}
