'use client';

import type { ReactNode } from 'react';
import { Button, Modal, ModalSteps, UiIcon } from '@/components/ui';
import type { ModalStep } from '@/components/ui/Modal/Modal';
import { isIpad, isTouchMac, type InstallMethod } from '@/lib/pwa/platform';

const HOME_SCREEN_STEPS = [
  'Wähle „Zum Home-Bildschirm“.',
  'Öffne Kleinanzeigen Bot UI danach vom Home-Bildschirm – erst dort lassen sich Benachrichtigungen einschalten.',
];

/** iPhone and iPad differ in where Safari keeps „Teilen“ (iOS 26: behind „…“ in the bottom bar on the iPhone). */
export const IOS_STEPS = {
  iphone: ['Tippe in Safari unten auf „Teilen“ (ab iOS 26: unten auf „…“ und dann auf „Teilen“).', ...HOME_SCREEN_STEPS],
  ipad: ['Tippe in Safari oben rechts auf „Teilen“.', ...HOME_SCREEN_STEPS],
};

const STEPS: Record<Exclude<InstallMethod, 'ios-share'>, string[]> = {
  'mac-dock': [
    'Öffne in Safari das Menü „Ablage“.',
    'Wähle „Zum Dock hinzufügen“.',
  ],
  prompt: [
    'Öffne das Menü deines Browsers.',
    'Wähle „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.',
  ],
};

const SHARE_ICON = <UiIcon name="shareIos" size={null} />;
const ADD_ICON = <UiIcon name="plusSquare" size={null} />;
const MENU_ICON = <UiIcon name="menuPath" size={null} />;
const APP_ICON = <UiIcon name="phonePath" size={null} />;

// Glyph per step, in step order (last iOS step is the one that finishes the install).
const STEP_ICONS: Record<InstallMethod, ReactNode[]> = {
  'ios-share': [SHARE_ICON, ADD_ICON, APP_ICON],
  'mac-dock': [MENU_ICON, ADD_ICON],
  prompt: [MENU_ICON, ADD_ICON],
};

function stepsFor(method: InstallMethod): ModalStep[] {
  const texts = method !== 'ios-share' ? STEPS[method] : isIpad(navigator.userAgent, isTouchMac()) ? IOS_STEPS.ipad : IOS_STEPS.iphone;
  return texts.map((text, i) => ({ text, icon: STEP_ICONS[method][i], emphasis: method === 'ios-share' && i === texts.length - 1 }));
}

/** The same explanation behind „So geht's“ in the install hint and in the settings. */
export function InstallHelpModal({ method, open, onClose }: { method: InstallMethod; open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Kleinanzeigen Bot UI als App installieren"
      description="So legst du die App auf deinem Gerät ab."
      icon={<UiIcon name="phone" size={null} />}
      footer={<Button variant="primary" size="sm" className="touchTarget" onClick={onClose}>Verstanden</Button>}
    >
      <ModalSteps steps={open ? stepsFor(method) : []} />
    </Modal>
  );
}
