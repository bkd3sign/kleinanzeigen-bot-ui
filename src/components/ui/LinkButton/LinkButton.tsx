import { SampleLink as Link } from '../SamplePreview/SampleLink';
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react';
import styles from './LinkButton.module.scss';

type Tone = 'accent' | 'muted';

interface LinkButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `muted` for links inside coloured banners; default accent. */
  tone?: Tone;
}

const classes = (tone: Tone, className?: string) =>
  [styles.link, tone === 'muted' && styles.muted, className].filter(Boolean).join(' ');

/** A button that reads like an inline text link (underlined) — for actions inside running text. */
export function LinkButton({ tone = 'accent', className, type = 'button', ...rest }: LinkButtonProps): ReactElement {
  return <button type={type} className={classes(tone, className)} {...rest} />;
}

/** Same look as `LinkButton` for navigation: in-app route, or `external` (new tab) for another site. */
export function TextLink({ href, tone = 'accent', className, onClick, external = false, children }: { href: string; tone?: Tone; className?: string; onClick?: () => void; external?: boolean; children: ReactNode }): ReactElement {
  if (external) return <a href={href} target="_blank" rel="noopener noreferrer" className={classes(tone, className)} onClick={onClick}>{children}</a>;
  return <Link href={href} className={classes(tone, className)} onClick={onClick}>{children}</Link>;
}
