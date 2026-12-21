import { reasonOf } from '@/lib/log/reason';
import fs from 'fs';
import { FALLBACK_VERSION, isVersionUpToDate } from '@/lib/update-check/pill-state';
import { fetchLatestGuiRelease } from '@/lib/update-check/release';
import { sendPush } from './send';
import { isPushDisabled } from './vapid';
import { readSubscriptions } from './store';
import { readPushState, updatePushState } from './state';
import { adminWorkspaces } from './workspaces';

/**
 * Daily: tell the admins when a newer GUI release exists, once per version. The release host is only contacted when at least
 * one admin device wants `gui_update`. Never throws; an unreachable host is silent.
 */
export async function checkGuiUpdate(): Promise<void> {
  if (isPushDisabled()) return;
  let targets: string[];
  try {
    targets = adminWorkspaces().filter((ws) => fs.existsSync(ws) && readSubscriptions(ws).some((s) => s.prefs?.gui_update === true));
  } catch (err) {
    console.warn('[push] gui update check:', reasonOf(err));
    return;
  }
  if (targets.length === 0) return;
  let latestVersion: string;
  try {
    ({ latestVersion } = await fetchLatestGuiRelease());
  } catch {
    return;
  }
  const current = process.env.NEXT_PUBLIC_APP_VERSION ?? FALLBACK_VERSION;
  if (isVersionUpToDate(current, latestVersion)) return;
  for (const ws of targets) {
    try {
      if (readPushState(ws).guiUpdateNotified === latestVersion) continue;
      // Marked only after a device was reached: quiet hours or a push outage must not lose the notice for good.
      const sent = await sendPush(ws, {
        type: 'gui_update',
        title: 'Update verfügbar',
        body: `Version ${latestVersion} ist da – Changelog im Profil unter „Über“`,
        url: '/',
        tag: 'gui-update',
      });
      if (sent.delivered === 0) continue;
      await updatePushState(ws, (state) => {
        state.guiUpdateNotified = latestVersion;
      });
    } catch (err) {
      console.warn('[push] gui update check:', reasonOf(err));
    }
  }
}
