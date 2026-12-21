'use client';

import type { ReactElement } from 'react';
import { Badge, UiIcon } from '@/components/ui';
import { AdMenuIcon } from '@/components/ads/adMenuIcons';
import { useUnreadCount, useResponderStatus } from '@/hooks/useMessages';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { getResponderBadge, canLoadInbox, responderProtectionState } from '@/lib/messaging/responderBadge';
import { RESPONDER_MODE_ICON, RESPONDER_MODE_SHORT, useResponderModeMenu } from './ResponderModeMenu';

/**
 * KI mode pill: its status colour (Pausiert, Login, Limit …) and a menu to switch the mode.
 * `className` on the wrapper decides where it shows (header nav from tablets up, inbox list on phones).
 * `modeOnly`: always the mode's own name and colour, for pages that show the problem themselves.
 */
export function ResponderModePill({ className, modeOnly = false }: { className?: string; modeOnly?: boolean }): ReactElement {
  const { data } = useUnreadCount();
  const { data: responder } = useResponderStatus();
  const { isAiAvailable } = useAiAvailable();
  const { mode, open, menu } = useResponderModeMenu();
  const protection = modeOnly ? undefined : responderProtectionState(responder);
  const inboxOk = modeOnly || canLoadInbox(data?.status, data?.userId != null);
  const badge = getResponderBadge(responder?.mode, isAiAvailable, inboxOk, protection);
  // The mode's own name; a problem (Pausiert, Login, Limit) replaces it until solved
  const label = badge && (protection || !inboxOk) ? badge.short : RESPONDER_MODE_SHORT[mode];

  return (
    <span className={className}>
      <Badge variant={badge?.variant ?? 'muted'} onClick={(e) => open(e.currentTarget)} ariaLabel={`KI-Antworten: ${badge?.long ?? RESPONDER_MODE_SHORT[mode]} – Modus ändern`}>
        <AdMenuIcon paths={RESPONDER_MODE_ICON[mode]} size="xs-minus" />
        {label}
        <UiIcon name="chevronDown" size="2xs" />
      </Badge>
      {menu}
    </span>
  );
}
