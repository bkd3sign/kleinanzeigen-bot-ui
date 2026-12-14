'use client';

import { showConfirm } from '@/components/ui';
import { useAboutModal } from '@/contexts/AboutModalContext';
import { useBotCommands } from '@/hooks/useBotCommands';

/**
 * The one user-facing gate for actions the installed bot lacks. Call before running a command
 * or feature: resolves true when the installed binary supports it (or the capabilities are
 * unknown — the 409 route answer is the fallback then), false when the „Bot veraltet“ modal
 * was shown instead („Bot aktualisieren“ confirmed opens the About update flow). Every menu
 * entry stays visible; only the click checks the binary, so this works from any component:
 * menus, docks, dialogs, forms.
 *
 *   const guard = useUnsupportedCommandGuard();
 *   if (!(await guard('reserve', 'Reservieren'))) return;                    // CLI command check
 *   if (!(await guard.feature('download-drafts', 'Entwürfe laden'))) return; // optional bot feature check
 */
export function useUnsupportedCommandGuard(): ((command: string, label: string) => Promise<boolean>) & { feature: (feature: string, label: string) => Promise<boolean> } {
  const { supports, hasFeature, known } = useBotCommands();
  const { openAbout } = useAboutModal();

  const check = async (supported: boolean, name: string, label: string, kind: 'command' | 'feature'): Promise<boolean> => {
    // Unknown binary (capabilities null): let the action through, the 409 route answer is the fallback.
    if (!known() || supported) return true;
    const ok = await showConfirm(
      'Bot veraltet',
      `„${label}“ braucht einen neueren Bot: Die installierte Bot-Version ${kind === 'command' ? `kennt den Befehl „${name}“` : `unterstützt „${name}“`} noch nicht – der Bot muss aktualisiert werden.`,
      'Bot aktualisieren',
      'Schließen',
    );
    if (ok) openAbout();
    return false;
  };

  const guard = (command: string, label: string): Promise<boolean> => check(supports(command), command, label, 'command');
  guard.feature = (feature: string, label: string): Promise<boolean> => check(hasFeature(feature), feature, label, 'feature');
  return guard;
}
