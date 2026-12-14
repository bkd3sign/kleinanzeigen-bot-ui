import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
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
      ...rest
    },
    ref,
  ) => {
    const classes = (variant === 'bare'
      ? [className]
      : [styles.btn, variantClass[variant], sizeClass[size], className])
      .filter(Boolean)
      .join(' ');

    return (
      <button
        ref={ref}
        type={type}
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
