import { useSyncExternalStore } from 'react';
import { detectPlatform, installMethod, isTouchMac, type InstallMethod, type Platform } from './platform';

/** Chromium's install offer; it fires once per page load, so it is kept here until a button uses it. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface InstallState {
  /** Installed during this session (`appinstalled`). */
  installed: boolean;
  /** A browser install dialog can be opened (Chromium fired `beforeinstallprompt`). */
  canPrompt: boolean;
}

let deferred: BeforeInstallPromptEvent | null = null;
let installedNow = false;
let state: InstallState = { installed: false, canPrompt: false };
const listeners = new Set<() => void>();
let capturing = false;

function publish(): void {
  state = { installed: installedNow, canPrompt: deferred !== null };
  for (const listener of listeners) listener();
}

function startCapture(): void {
  if (capturing || typeof window === 'undefined') return;
  capturing = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    publish();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installedNow = true;
    publish();
  });
}

// At module load: the event fires once, possibly before any component has mounted.
startCapture();

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/** Opens the browser's install dialog; false when none is available or the user declined. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred;
  if (!event) return false;
  // A deferred prompt works once.
  deferred = null;
  publish();
  await event.prompt();
  const choice = await event.userChoice;
  return choice.outcome === 'accepted';
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(
    (onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange); }; },
    () => state,
    () => state,
  );
}

export interface DeviceInstall {
  platform: Platform;
  method: InstallMethod | null;
  secure: boolean;
  /** Running as the installed app, or installed just now. */
  installed: boolean;
  canPrompt: boolean;
}

/** What this device can do about installing, derived from the UA, the display mode and the captured prompt. */
export function useDeviceInstall(): DeviceInstall {
  const { installed, canPrompt } = useInstallState();
  const standalone = installed || isStandalone();
  const platform = detectPlatform(typeof navigator === 'undefined' ? '' : navigator.userAgent, standalone, isTouchMac());
  return {
    platform,
    method: installMethod(platform),
    secure: typeof window !== 'undefined' && window.isSecureContext,
    installed: standalone,
    canPrompt,
  };
}
