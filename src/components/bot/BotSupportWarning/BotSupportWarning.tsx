'use client';

import type { ReactNode } from 'react';
import { useBotCommands } from '@/hooks/useBotCommands';

/** The download drafts feature a command's "--ads=drafts" flag needs; shared by every support check. */
export const DRAFTS_DOWNLOAD_FEATURE = { id: 'download-drafts', flag: '--ads=drafts', label: 'Online-Entwürfe (drafts)' } as const;

interface BotSupportFeature {
  id: string;
  flag: string;
  label?: string;
}

interface BotSupportWarningProps {
  /** Full command string with flags, e.g. "draft --ads=new". The base command is checked against the installed binary. */
  command: string;
  /** Optional feature the command's flags may need, e.g. DRAFTS_DOWNLOAD_FEATURE for "--ads=drafts". */
  feature?: BotSupportFeature;
  /** Render prop: the warning text (undefined when supported/unknown) and whether the command is supported. */
  children: (result: { warning: string | undefined; supported: boolean }) => ReactNode;
}

/** True when the installed binary supports the command (and its optional feature). Unknown binary → true. */
export function useBotSupport(command: string, feature?: Pick<BotSupportFeature, 'id' | 'flag'>): boolean {
  const { supports, hasFeature, known } = useBotCommands();
  if (!known()) return true;
  const [base, ...flags] = command.split(' ');
  if (!supports(base)) return false;
  if (feature && flags.includes(feature.flag) && !hasFeature(feature.id)) return false;
  return true;
}

/**
 * Checks whether the installed bot binary supports a command (and an optional feature its flags need)
 * and passes the result to a render function — so any field (Select, Input, …) can show the warning
 * as a hint under the control, and callers can disable saving while the binary lacks the command.
 * No warning while the capabilities are still loading or the binary is unreachable (the route answer is the fallback then).
 */
export function BotSupportWarning({ command, feature, children }: BotSupportWarningProps) {
  const supported = useBotSupport(command, feature);
  const { supports, known } = useBotCommands();
  const warning = (): string | undefined => {
    if (supported || !known()) return undefined;
    const [base] = command.split(' ');
    // The base command decides the wording; only a supported command can lack just the feature.
    return supports(base)
      ? `Dein installierter Bot unterstützt ${feature?.label} noch nicht – der Lauf schlägt fehl, bis der Bot aktualisiert wird.`
      : `Dein installierter Bot kennt „${base}“ noch nicht – der Lauf schlägt fehl, bis der Bot aktualisiert wird.`;
  };
  return <>{children({ warning: warning(), supported })}</>;
}
