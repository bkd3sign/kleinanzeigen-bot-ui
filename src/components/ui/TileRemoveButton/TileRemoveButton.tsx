import type { ButtonHTMLAttributes, ReactElement } from 'react';
import styles from './TileRemoveButton.module.scss';

/** The × in a photo tile's corner (gallery, camera strip, offline draft, AI thumbnails). Needs `aria-label`;
 *  the tile must be `position: relative`. `size="sm"` for small tiles (attachments in a chat composer). */
export function TileRemoveButton({ className, type = 'button', size, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { 'aria-label': string; size?: 'sm' }): ReactElement {
  const classes = [styles.remove, size === 'sm' && styles.removeSm, className].filter(Boolean).join(' ');
  return <button type={type} className={classes} {...rest} />;
}
