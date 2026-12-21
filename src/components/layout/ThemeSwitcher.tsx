'use client';

import { useThemeToggle } from '@/hooks/useThemeToggle';
import type { Theme } from '@/hooks/useTheme';
import { Button } from '@/components/ui/Button/Button';
import { UiIcon, type UiIconName } from '@/components/ui';
import styles from './ThemeSwitcher.module.scss';

interface ThemeSwitcherProps {
  className?: string;
  iconClassName?: string;
}

/** Icon of a theme choice (also used by the phone drawer's theme control). */
export const THEME_ICON: Record<Theme, UiIconName> = { light: 'sun', dark: 'moon', system: 'monitor' };

/** Name of a theme choice in labels. */
const THEME_LABEL: Record<Theme, string> = { light: 'Light-Mode', dark: 'Dark-Mode', system: 'System' };

export function ThemeSwitcher({ className, iconClassName }: ThemeSwitcherProps) {
  const { theme, next, animating, toggle } = useThemeToggle();

  return (
    <Button
      variant="bare"
      className={`${className || ''} ${animating ? styles.animating : ''}`}
      onClick={(e) => toggle(e.currentTarget)}
      aria-label={`${THEME_LABEL[theme]}, wechseln zu ${THEME_LABEL[next]}`}
      title={`${THEME_LABEL[theme]} (Klick: ${THEME_LABEL[next]})`}
    >
      <span className={iconClassName}>
        <UiIcon name={THEME_ICON[theme]} bare className={styles.icon} />
      </span>
      <span className={styles.label}>Theme</span>
    </Button>
  );
}
