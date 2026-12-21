'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, FieldHint, Notice, Section, useToast } from '@/components/ui';
import { InstallHelpModal } from '@/components/pwa/InstallHelpModal';
import { useAuth } from '@/hooks/useAuth';
import { uploadDraftsNow } from '@/lib/pwa/draft-store';
import { useDeviceDraftCount } from '@/hooks/useDeviceDraftCount';
import { DEVICE_APP_SECTION_ID, deviceFeatureRows, readDeviceCaps, type DeviceCaps, type FeatureRow } from '@/lib/pwa/device-features';
import { draftUploadToast } from '@/lib/pwa/draft-upload-toast';
import { promptInstall, useDeviceInstall } from '@/lib/pwa/install-prompt';
import { formatBytes, getStorageInfo, type StorageInfo } from '@/lib/pwa/storage';
import formStyles from '@/styles/settingsForm.module.scss';
import styles from './PwaSettings.module.scss';

/** A secure context is not always HTTPS: `http://localhost` counts as secure too, and that is what the copy must say. */
export function connectionLabel(secure: boolean, protocol: string): string {
  if (!secure) return 'Nicht gesichert (HTTP)';
  return protocol === 'https:' ? 'Gesichert (HTTPS)' : 'Lokal (localhost)';
}

/** What the app does in situations the user may wonder about (copy fixed by the PWA spec). */
const EXPLANATIONS: ReadonlyArray<{ when: string; what: string }> = [
  {
    when: '… du offline bist?',
    what: 'Neue Anzeigen speicherst du als Offline-Entwurf auf diesem Gerät. Sobald wieder Internet da ist, werden sie hochgeladen – auf Android auch im Hintergrund, auf dem iPhone beim nächsten Öffnen der App. Danach findest du sie über der Anzeigenliste unter „Offline“.',
  },
  {
    when: '… du dich abmeldest?',
    what: 'Noch nicht hochgeladene Offline-Entwürfe: Du wirst gefragt, ob sie hochgeladen oder gelöscht werden sollen. Benachrichtigungen für dieses Gerät werden ausgeschaltet.',
  },
  {
    when: '… sich jemand anderes auf diesem Gerät anmeldet?',
    what: 'Deine Benachrichtigungen kommen hier nicht mehr an, deine Offline-Entwürfe bleiben für andere unsichtbar.',
  },
  {
    when: '… du dein Passwort änderst?',
    what: 'Alle deine Geräte bekommen keine Benachrichtigungen mehr, bis du sie dort wieder einschaltest – praktisch, wenn ein Handy verloren ging.',
  },
  {
    when: '… Ruhezeiten aktiv sind?',
    what: 'Es kommen nur Meldungen, bei denen der Bot dich sofort braucht (MFA, Login).',
  },
  {
    when: '… eine neue Version erscheint?',
    what: 'Du bekommst den Hinweis „Neue Version verfügbar“ und lädst neu, wenn es dir passt.',
  },
  {
    when: '… du die App auf dem iPhone nicht installierst?',
    what: 'Benachrichtigungen gibt es dann nicht, und Safari kann Offline-Entwürfe nach etwa 7 Tagen ohne Nutzung löschen.',
  },
  {
    when: '… du Nachrichten auf einem anderen Gerät liest?',
    what: 'Die Zahl am App-Icon dieses Geräts aktualisiert sich erst mit der nächsten Benachrichtigung oder wenn du die App hier öffnest – vor allem auf dem iPhone bleibt sie so lange stehen.',
  },
  {
    when: '… der Server neu gestartet wurde?',
    what: 'Benachrichtigungen über neue Nachrichten kommen erst wieder, wenn du die Nachrichten einmal geöffnet hast.',
  },
];

function FeatureList({ rows }: { rows: FeatureRow[] }) {
  return (
    <ul className={styles.featureList}>
      {rows.map((r) => (
        <li key={r.key} className={styles.feature}>
          <span className={`${styles.featureMark} ${r.ok ? styles.featureOk : styles.featureMissing}`} role="img" aria-label={r.ok ? 'verfügbar' : 'nicht verfügbar'}>
            {r.ok ? '✓' : '✗'}
          </span>
          <span>
            <span className={styles.featureLabel}>{r.label}</span>
            <span className={styles.featureHint}> – {r.hint}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function storageValue(info: StorageInfo | null): string {
  if (!info) return '…';
  const persisted = info.persisted ? 'dauerhaft gespeichert: ja' : 'dauerhaft gespeichert: nein';
  if (info.usage === null || info.quota === null) return persisted;
  return `${formatBytes(info.usage)} von ${formatBytes(info.quota)} belegt · ${persisted}`;
}

function draftCountValue(count: number): string {
  if (count === 0) return 'Keine';
  return count === 1 ? '1 Entwurf' : `${count} Entwürfe`;
}

/** „App auf diesem Gerät“: installation, connection, offline drafts and storage of this device.
 *  `open`/`onToggle` let the page's „Alle öffnen/schließen“ control it; without them it keeps its own state. */
export function DeviceAppSection({ open: openProp, onToggle }: { open?: boolean; onToggle?: () => void } = {}) {
  const device = useDeviceInstall();
  const { toast } = useToast();
  const { user } = useAuth();
  const userId = user?.id;
  const [ownOpen, setOwnOpen] = useState(true);
  const open = openProp ?? ownOpen;
  const [helpOpen, setHelpOpen] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(true);
  // Read after mount: the capabilities come from the browser and would differ from the server render.
  const [caps, setCaps] = useState<DeviceCaps | null>(null);
  useEffect(() => { setCaps(readDeviceCaps(device.installed, device.secure)); }, [device.installed, device.secure]);
  const features = useMemo(() => (caps ? deviceFeatureRows(caps) : null), [caps]);
  const { count: draftCount, refresh: refreshDrafts } = useDeviceDraftCount(userId);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => { void getStorageInfo().then(setStorage); }, []);
  // The page shows a loader first, so the browser's own anchor scroll finds nothing: scroll once the section exists.
  useEffect(() => {
    if (window.location.hash === `#${DEVICE_APP_SECTION_ID}`) document.getElementById(DEVICE_APP_SECTION_ID)?.scrollIntoView({ block: 'start' });
  }, []);

  const uploadNow = async () => {
    setUploading(true);
    try {
      const { type, message } = draftUploadToast(await uploadDraftsNow());
      toast(type, message);
    } finally {
      setUploading(false);
      setStorage(await getStorageInfo());
      await refreshDrafts();
    }
  };

  const install = async () => {
    if (await promptInstall()) toast('success', 'Kleinanzeigen Bot UI wird installiert');
  };

  const installedValue = () => {
    if (device.installed) return 'Ja – läuft als App';
    if (!device.secure) return 'Nein – die Installation braucht HTTPS';
    if (device.method === null) return 'Nein – dieser Browser kann Kleinanzeigen Bot UI nicht als App installieren';
    return 'Nein';
  };

  const installAction = () => {
    if (device.installed || !device.secure || device.method === null) return null;
    if (device.method === 'prompt' && device.canPrompt) {
      return <Button variant="primary" size="sm" className="touchTarget" onClick={() => { void install(); }}>Installieren</Button>;
    }
    return <Button variant="outline" size="sm" className="touchTarget" onClick={() => setHelpOpen(true)}>{"So geht's"}</Button>;
  };

  return (
    <div id={DEVICE_APP_SECTION_ID}>
      <Section
        icon="device"
        title="App auf diesem Gerät"
        desc="Installation, Verbindung, Offline-Entwürfe und Speicher dieses Geräts."
        meta={device.installed ? 'Installiert' : 'Nicht installiert'}
        open={open}
        onToggle={onToggle ?? (() => setOwnOpen((v) => !v))}
      >
        <div className={styles.fieldRow}>
          <span className={styles.fieldLabel}>Installiert</span>
          <span className={styles.fieldValue}>{installedValue()}</span>
          {installAction()}
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldLabel}>Verbindung</span>
          <span className={styles.fieldValue}>
            {connectionLabel(device.secure, typeof window === 'undefined' ? '' : window.location.protocol)}
          </span>
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldLabel}>Offline-Entwürfe auf diesem Gerät</span>
          <span className={styles.fieldValue}>{draftCountValue(draftCount)}</span>
          {draftCount > 0 && (
            <Button variant="outline" size="sm" className="touchTarget" loading={uploading} onClick={() => { void uploadNow(); }}>Jetzt hochladen</Button>
          )}
        </div>
        <div className={styles.fieldRow}>
          <span className={styles.fieldLabel}>Speicher</span>
          <span className={styles.fieldValue}>{storageValue(storage)}</span>
        </div>
        {!device.secure && (
          <Notice silent bordered compact tone="info" className={formStyles.noticeGap}>
            Benachrichtigungen und die Installation als App brauchen HTTPS. Öffne Kleinanzeigen Bot UI über eine https://-Adresse, zum Beispiel hinter einem Reverse-Proxy mit Zertifikat.
          </Notice>
        )}
        {device.method !== null && (
          <InstallHelpModal method={device.method} open={helpOpen} onClose={() => setHelpOpen(false)} />
        )}
        <Section title="Funktionen auf diesem Gerät" desc="Was die App hier kann – und was fehlt." open={featuresOpen} onToggle={() => setFeaturesOpen((v) => !v)} nested>
          {features ? <FeatureList rows={features} /> : <FieldHint>Wird geprüft …</FieldHint>}
        </Section>
        <Section title="Was passiert, wenn …" open={explainOpen} onToggle={() => setExplainOpen((v) => !v)} nested>
          <dl className={styles.explanations}>
            {EXPLANATIONS.map((entry) => (
              <div key={entry.when} className={styles.explanation}>
                <dt className={styles.explanationWhen}>{entry.when}</dt>
                <dd className={styles.explanationWhat}>{entry.what}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </Section>
    </div>
  );
}
