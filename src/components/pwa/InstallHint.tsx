'use client';

import { useEffect, useState } from 'react';
import { Button, PopoverHint } from '@/components/ui';
import { dismissInstallHint, recordVisit, shouldShowInstallHint, snoozeInstallHint } from '@/lib/pwa/install-hint';
import { promptInstall, useDeviceInstall } from '@/lib/pwa/install-prompt';
import type { InstallMethod } from '@/lib/pwa/platform';
import { InstallHelpModal } from './InstallHelpModal';
import hintStyles from '@/components/ui/PopoverHint/PopoverHint.module.scss';

const TEXT: Record<InstallMethod, string> = {
  prompt: 'Schneller Zugriff vom Home-Bildschirm bzw. aus dem Dock/Startmenü – ohne Browserleiste.',
  'ios-share': 'Tippe auf Teilen → „Zum Home-Bildschirm“.',
  'mac-dock': 'In Safari: Ablage → „Zum Dock hinzufügen“.',
};

/** Offers the install from the second day of use on: a bottom sheet on phones, a small card bottom right on desktop. */
export function InstallHint() {
  const device = useDeviceInstall();
  const [visible, setVisible] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => { recordVisit(); }, []);

  const { method } = device;
  // Chromium offers the dialog only after it fired beforeinstallprompt; without it there is nothing to press.
  const eligible = device.secure && !device.installed && method !== null && (method !== 'prompt' || device.canPrompt);

  useEffect(() => {
    setVisible(eligible && shouldShowInstallHint());
  }, [eligible]);

  if (!visible || method === null) return null;

  const later = () => { snoozeInstallHint(); setVisible(false); };
  const never = () => { dismissInstallHint(); setVisible(false); };
  const install = async () => {
    await promptInstall();
    setVisible(false);
  };

  return (
    <>
      <PopoverHint
        label="App installieren"
        title="Kleinanzeigen Bot UI als App nutzen?"
        onClose={later}
        closeLabel="Später erinnern"
        actions={(
          <>
            {method === 'prompt' && <Button variant="primary" size="sm" className={hintStyles.action} onClick={() => { void install(); }}>Installieren</Button>}
            {method === 'ios-share' && <Button variant="primary" size="sm" className={hintStyles.action} onClick={() => setHelpOpen(true)}>{"So geht's"}</Button>}
            <Button variant="outline" size="sm" className={hintStyles.action} onClick={later}>Später</Button>
            <Button variant="ghost" size="sm" className={hintStyles.action} onClick={never}>Nicht mehr anzeigen</Button>
          </>
        )}
      >
        {TEXT[method]}
      </PopoverHint>
      <InstallHelpModal method={method} open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}
