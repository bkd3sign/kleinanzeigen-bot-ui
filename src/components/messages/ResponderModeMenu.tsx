'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { DropdownMenu, useToast } from '@/components/ui';
import { AdMenuIcon } from '@/components/ads/adMenuIcons';
import { useResponderStatus } from '@/hooks/useMessages';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useAuth } from '@/hooks/useAuth';
import { aiKeyHint } from '@/lib/ai/key-hint';
import type { ResponderMode } from '@/lib/messaging/responderBadge';
import type { ResponderStatus } from '@/types/message';
import { confirmResponderMode, RESPONDER_MODES } from './responderMode';

/** Short name of a mode for the header pill and the phone menu row. */
export const RESPONDER_MODE_SHORT: Record<ResponderMode, string> = {
  off: 'Aus',
  out_of_office: 'Abwesend',
  review: 'Review',
  auto: 'Auto',
};

/** Icon per mode (pause, moon, checklist, sparkles): menu entries and the header pill. */
export const RESPONDER_MODE_ICON: Record<ResponderMode, readonly string[]> = {
  off: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M10 9v6', 'M14 9v6'],
  out_of_office: ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'],
  review: ['M9 11l3 3L22 4', 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'],
  auto: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', 'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z'],
};

/**
 * Switch the KI reply mode from anywhere (header pill, phone menu): same choices and confirmations as
 * Konto → KI-Nachrichten, saved through the same route. `open(anchor)` shows the menu under the anchor.
 */
export function useResponderModeMenu(): { mode: ResponderMode; open: (anchor: HTMLElement) => void; menu: ReactNode } {
  const { data: status } = useResponderStatus();
  const { isAiAvailable } = useAiAvailable();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const anchorRef = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const mode: ResponderMode = status?.mode ?? 'off';

  const select = async (next: ResponderMode): Promise<void> => {
    if (next === mode) return;
    // KI modes are listed always, so the choice is visible; without a key they cannot answer
    if ((next === 'review' || next === 'auto') && !isAiAvailable) {
      toast('error', `Review und Automatisch brauchen einen OpenRouter API-Key. ${aiKeyHint(user?.role === 'admin')}`);
      return;
    }
    if (!(await confirmResponderMode(next, mode))) return;
    try {
      await api.put('/api/messages/responder/config', { mode: next });
      // Show the new mode at once; the refetch below brings the rest of the status
      queryClient.setQueryData<ResponderStatus>(['responder-status'], (old) => (old ? { ...old, mode: next } : old));
      toast('success', `KI-Antworten: ${RESPONDER_MODE_SHORT[next]}`);
    } catch (err) {
      // e.g. „Abwesenheitsmodus benötigt eine Abwesenheits-Nachricht“ (set it in Konto → KI-Nachrichten)
      toast('error', (err as Error).message);
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['responder-status'] });
    }
  };

  const open = (anchor: HTMLElement): void => {
    if (pos) { setPos(null); return; }
    anchorRef.current = anchor;
    const r = anchor.getBoundingClientRect();
    setPos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
  };

  const menu = pos && (
    <DropdownMenu
      pos={pos}
      anchorRef={anchorRef}
      onClose={() => setPos(null)}
      items={RESPONDER_MODES.map((o) => ({
        label: o.label,
        icon: <AdMenuIcon paths={RESPONDER_MODE_ICON[o.value]} />,
        active: o.value === mode,
        onClick: () => { void select(o.value); },
      }))}
    />
  );

  return { mode, open, menu };
}
