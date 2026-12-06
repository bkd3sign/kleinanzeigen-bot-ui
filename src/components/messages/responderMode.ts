import { showConfirm } from '@/components/ui/Modal/Modal';
import type { ResponderMode } from '@/lib/messaging/responderBadge';

/** The KI reply modes in menu order with their names (header menu, Konto → KI-Nachrichten). */
export const RESPONDER_MODES: readonly { value: ResponderMode; label: string }[] = [
  { value: 'off', label: 'Aus' },
  { value: 'out_of_office', label: 'Abwesenheitsnotiz' },
  { value: 'review', label: 'Review' },
  { value: 'auto', label: 'Automatisch' },
];

/** Choices of the Konto select: KI modes only with an OpenRouter key. */
export function responderModeOptions(isAiAvailable: boolean): { value: ResponderMode; label: string }[] {
  return RESPONDER_MODES.filter((m) => isAiAvailable || (m.value !== 'review' && m.value !== 'auto'));
}

/**
 * Modes that send to buyers without per-message confirmation (KI Auto, Abwesenheit) ask before a switch into
 * them; review and off never ask. Resolves true when the switch may go ahead.
 */
export async function confirmResponderMode(next: string, current: string): Promise<boolean> {
  if (next === current) return true;
  if (next === 'out_of_office') {
    return showConfirm(
      'Abwesenheitsmodus aktivieren?',
      'Das System sendet deine feste Abwesenheitsnotiz automatisch an jeden Käufer, der dir ab jetzt schreibt — einmal pro Konversation.',
      'Aktivieren', 'Abbrechen', undefined, 'accent',
    );
  }
  if (next === 'auto') {
    return showConfirm(
      'KI-Auto-Modus aktivieren?',
      'Die KI beantwortet eingehende Käufer-Nachrichten automatisch und sendet sofort — ohne dass du sie vorher bestätigst.',
      'Aktivieren', 'Abbrechen', undefined, 'accent',
    );
  }
  return true;
}
