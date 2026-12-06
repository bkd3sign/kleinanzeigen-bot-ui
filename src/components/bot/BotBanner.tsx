import type { ReactNode } from 'react';
import { UiIcon } from '@/components/ui';
import styles from './BotBanner.module.scss';

// Default warning icon — lock shape matches the MFA use-case; triangle suits login-required
const DefaultIcon = () => <UiIcon name="warning" size={20} />;

interface BotBannerProps {
  /** Custom icon to replace the default warning triangle */
  icon?: ReactNode;
  /** Bold heading line */
  title: ReactNode;
  /** Smaller description below the title */
  description?: ReactNode;
  /** Action area (buttons, inputs) rendered below the description */
  children?: ReactNode;
  /** Colour tone; defaults to warning */
  tone?: 'warning' | 'danger' | 'info';
}

const TONE_CLASS = { warning: '', danger: styles.bannerDanger, info: styles.bannerInfo } as const;

/**
 * Presentational banner shell shared by MfaCodeInput, the login-required banner in
 * JobOutputModal and the responder protection banners. Handles layout only — all
 * behavior lives in the caller.
 */
export function BotBanner({ icon, title, description, children, tone = 'warning' }: BotBannerProps) {
  return (
    <div className={`${styles.banner} ${TONE_CLASS[tone]}`}>
      <div className={styles.icon}>
        {icon ?? <DefaultIcon />}
      </div>
      <div className={styles.content}>
        <div className={styles.title}>{title}</div>
        {description && <div className={styles.desc}>{description}</div>}
        {children}
      </div>
    </div>
  );
}
