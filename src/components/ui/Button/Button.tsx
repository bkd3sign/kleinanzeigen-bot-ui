import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { SampleLink } from '../SamplePreview/SampleLink';
import styles from './Button.module.scss';

/** `bare` draws nothing: the caller's class styles the whole control (rows, cards, tabs). */
export type ButtonVariant =
  | 'default' | 'primary' | 'secondary' | 'danger' | 'dangerSolid' | 'warning' | 'ghost' | 'outline'
  | 'raised' | 'success' | 'dark' | 'darkPrimary' | 'darkSecondary' | 'darkDanger' | 'bare';
/** Two heights only: `md` (default, `--control-height`) and `sm` (`--dock-control-size`); `icon`/`iconSm` are the square variants of the same heights. */
export type ButtonSize = 'md' | 'sm' | 'icon' | 'iconSm';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Shows an attention dot after the label (not on `primary`, same colour); say what it means in `aria-label`/`title` */
  marker?: boolean;
  /** Renders a real link (`<a>`) with the same look: middle click and „in neuem Tab öffnen“ work. In-app route unless `external`. */
  href?: string;
  /** With `href`: another site, opened in a new tab (`rel="noopener noreferrer"`). */
  external?: boolean;
  children?: ReactNode;
}

const variantClass: Record<ButtonVariant, string | undefined> = {
  default: undefined,
  primary: styles.btnPrimary,
  secondary: styles.btnOutline,
  danger: styles.btnDanger,
  dangerSolid: styles.btnDangerSolid,
  warning: styles.btnWarning,
  ghost: styles.btnGhost,
  outline: styles.btnOutline,
  raised: styles.btnRaised,
  success: styles.btnSuccess,
  dark: styles.btnDark,
  darkPrimary: styles.btnDarkPrimary,
  darkSecondary: styles.btnDarkSecondary,
  darkDanger: styles.btnDarkDanger,
  bare: undefined,
};

const sizeClass: Record<ButtonSize, string | undefined> = {
  md: undefined,
  sm: styles.btnSm,
  icon: styles.btnIcon,
  iconSm: styles.btnIconSm,
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'default',
      size = 'md',
      loading = false,
      marker = false,
      disabled,
      className,
      children,
      type = 'button',
      href,
      external = false,
      ...rest
    },
    ref,
  ) => {
    const classes = (variant === 'bare'
      ? [className]
      : [styles.btn, variantClass[variant], sizeClass[size], className])
      .filter(Boolean)
      .join(' ');

    if (href !== undefined) {
      const off = disabled || loading;
      // Anchors take the button's mouse handler; a busy link keeps focus but ignores the click
      const onClick = rest.onClick as unknown as ((e: MouseEvent<HTMLAnchorElement>) => void) | undefined;
      const anchorProps = {
        className: classes,
        'data-ui': variant === 'bare' ? undefined : 'button',
        'aria-disabled': off || undefined,
        tabIndex: off ? -1 : undefined,
        title: rest.title,
        'aria-label': rest['aria-label'],
        onClick: (e: MouseEvent<HTMLAnchorElement>) => {
          if (off) { e.preventDefault(); return; }
          onClick?.(e);
        },
      };
      const content = (
        <>
          {loading && <span className={styles.spinner} aria-hidden="true" />}
          {children}
          {marker && <span className={styles.marker} data-button-marker="" aria-hidden="true" />}
        </>
      );
      return external
        ? <a href={href} target="_blank" rel="noopener noreferrer" {...anchorProps}>{content}</a>
        : <SampleLink href={href} {...anchorProps}>{content}</SampleLink>;
    }

    return (
      <button
        ref={ref}
        type={type}
        data-ui={variant === 'bare' ? undefined : 'button'}
        className={classes}
        disabled={disabled || loading}
        {...rest}
      >
        {loading && <span className={styles.spinner} aria-hidden="true" />}
        {children}
        {marker && <span className={styles.marker} data-button-marker="" aria-hidden="true" />}
      </button>
    );
  },
);

Button.displayName = 'Button';
