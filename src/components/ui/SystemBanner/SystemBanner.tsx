'use client';

import type { ReactNode } from 'react';
import styles from './SystemBanner.module.scss';

interface SystemBannerProps {
  /** Content of the bar: one centered line (link or text). */
  children: ReactNode;
}

/** Full-width system bar above the header (offline state, maintenance): centered content, hairline bottom border.
 *  It owns the notch inset as the topmost element in the installed app; the header drops its own --safe-top
 *  while it is mounted (AppShell sets html[data-offline]). */
export function SystemBanner({ children }: SystemBannerProps) {
  return (
    <div className={styles.banner} role="status">
      {children}
    </div>
  );
}
