// src/components/layout/AboutModal.tsx
'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { formatDay } from '@/lib/format-date';
import { Modal, ModalStack, Button, Select, Notice, type NoticeItem, TextLink, UiIcon, FieldHint, useToast } from '@/components/ui';
import { JobOutputModal } from '@/components/bot/JobOutputModal';
import type { Job } from '@/types/bot';
import type { CompatibilityResult } from '@/lib/bot/compatibility';
import type { BotChannel, ChannelUpdateState } from '@/lib/bot/bot-channel';
import type { GuiUpdateResult } from '@/lib/update-check/pill-state';
import { DEVICE_APP_SECTION_ID } from '@/lib/pwa/device-features';
import { useDeviceInstall } from '@/lib/pwa/install-prompt';
import { formatBytes } from '@/lib/pwa/storage';
import { lowDiskHint, storeHints } from '@/lib/store/health-hints';
import type { StoreHealth } from '@/types/storage';
import styles from './AboutModal.module.scss';

const CHANNEL_LABEL: Record<BotChannel, string> = { latest: 'Stabil', preview: 'Vorschau' };
const CHANNEL_OPTIONS = [
  { value: 'latest', label: 'Stabil (latest)' },
  { value: 'preview', label: 'Vorschau (preview)' },
];

interface ChannelBuild {
  state: ChannelUpdateState;
  commit: string | null;
  publishedAt: string | null;
}

interface ChannelStatus {
  installedChannel: BotChannel | null;
  /** Preselected channel; null = no channel has a different build (no choice shown). */
  defaultChoice: BotChannel | null;
  channels: Record<BotChannel, ChannelBuild>;
}

/** Date phrase including its preposition ("vom 01.01.2026" / "von unbekanntem Datum"). */
const formatBuildDate = (iso: string | null): string => (iso ? `vom ${formatDay(iso)}` : 'von unbekanntem Datum');

interface Props {
  open: boolean;
  onClose: () => void;
}

export function AboutModal({ open, onClose }: Props) {
  const { toast } = useToast();

  const [botVersion, setBotVersion] = useState<string | null>(null);
  // LEGACY — remove with src/lib/bot/legacy/inactive-ids.ts.
  const [legacyInactiveIds, setLegacyInactiveIds] = useState(false);
  const [installedChannel, setInstalledChannel] = useState<BotChannel | null>(null);
  const [channel, setChannel] = useState<BotChannel>('latest');
  const [channelStatus, setChannelStatus] = useState<ChannelStatus | 'error' | null>(null);
  // The route's own reason text (release host unreachable vs. no checked asset for this platform).
  const [channelError, setChannelError] = useState<string | null>(null);
  const [guiUpdateResult, setGuiUpdateResult] = useState<GuiUpdateResult | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [compatResult, setCompatResult] = useState<CompatibilityResult | null>(null);
  const [checkingCompat, setCheckingCompat] = useState(false);
  const [updatingBot, setUpdatingBot] = useState(false);
  const [updateDone, setUpdateDone] = useState<string | null>(null);
  // Free bytes while the disk is nearly full (admins only); null otherwise.
  const [lowDisk, setLowDisk] = useState<number | null>(null);
  // Warning rows of the data store (failed migration, unreadable file, failed write, unreliable locks).
  const [storeWarnings, setStoreWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setBotVersion(null);
    setLegacyInactiveIds(false);
    setChannelStatus(null);
    setInstalledChannel(null);
    setGuiUpdateResult(null);
    setCompatResult(null);
    setUpdateDone(null);
    api.get<{ output?: string; legacyInactiveIds?: boolean; installedChannel?: BotChannel | null }>('/api/bot/version')
      .then((r) => {
        setBotVersion(r.output || JSON.stringify(r));
        setLegacyInactiveIds(r.legacyInactiveIds === true);
        // A check may have resolved first; its digest-based channel is more accurate than the record.
        setInstalledChannel((prev) => prev ?? r.installedChannel ?? null);
      })
      .catch(() => setBotVersion('Nicht verfügbar'));
    api.get<{ low: boolean; freeBytes: number | null }>('/api/system/disk-warning')
      .then((r) => setLowDisk(r.low && r.freeBytes !== null ? r.freeBytes : null))
      .catch(() => setLowDisk(null));
    api.get<StoreHealth>('/api/system/store-health')
      .then((r) => setStoreWarnings(storeHints(r)))
      .catch(() => setStoreWarnings([]));
  }, [open]);

  const checkBotUpdate = useCallback(async () => {
    try {
      const result = await api.get<ChannelStatus>('/api/bot/channel-status');
      setChannelStatus(result);
      setInstalledChannel(result.installedChannel);
      setChannel(result.defaultChoice ?? result.installedChannel ?? 'latest');
    } catch (err) {
      setChannelError(err instanceof Error && err.message ? err.message : null);
      setChannelStatus('error');
    }
  }, []);

  const checkGuiUpdate = useCallback(async () => {
    try {
      const result = await api.get<GuiUpdateResult>('/api/system/gui-version-check');
      setGuiUpdateResult(result);
    } catch {
      // Silently ignore — the release host may be unreachable
    }
  }, []);

  const handleCheckAll = useCallback(async () => {
    if (checkingAll) return;
    setCheckingAll(true);
    setChannelStatus(null);
    setGuiUpdateResult(null);
    setCompatResult(null);
    setUpdateDone(null);
    await Promise.all([checkBotUpdate(), checkGuiUpdate()]);
    setCheckingAll(false);
  }, [checkingAll, checkBotUpdate, checkGuiUpdate]);

  const handleCheckCompat = useCallback(async () => {
    setCheckingCompat(true);
    setCompatResult(null);
    try {
      // The check reads the bot's sources/schemas at the selected channel's tag; the version is a label.
      const version = (channelStatus !== 'error' && channelStatus?.channels[channel].commit) || channel;
      const result = await api.get<CompatibilityResult>(
        `/api/system/compatibility?mode=upstream&channel=${channel}&version=${encodeURIComponent(version)}`
      );
      setCompatResult(result);
    } catch {
      toast('error', 'Kompatibilitätsprüfung fehlgeschlagen');
    } finally {
      setCheckingCompat(false);
    }
  }, [channelStatus, channel, toast]);

  const handleUpdateBot = useCallback(async () => {
    setUpdatingBot(true);
    try {
      const job = await api.post<Job>('/api/bot/update-bot', { channel });
      let finished = false;
      for (let i = 0; i < 60; i++) {
        await new Promise<void>((r) => setTimeout(r, 1000));
        try {
          const j = await api.get<Job>(`/api/jobs/${job.job_id}`);
          if (j.status !== 'running') {
            finished = true;
            if (j.status === 'completed') {
              const match = j.output?.match(/Bot aktualisiert:.*?→\s*(\S+)/);
              const newVersion = match?.[1] || 'aktualisiert';
              setUpdateDone(newVersion);
              setBotVersion(newVersion);
              setLegacyInactiveIds(false);
              setInstalledChannel(channel);
              toast('success', `Bot aktualisiert auf ${newVersion}`);
            } else {
              toast('error', 'Bot-Update fehlgeschlagen — siehe Job-Verlauf');
            }
            onClose();
            setJobId(job.job_id);
            break;
          }
        } catch { break; }
      }
      if (!finished) {
        toast('info', 'Das Bot-Update läuft noch — den Fortschritt siehst du im Job-Verlauf');
        onClose();
        setJobId(job.job_id);
      }
    } catch (err) {
      toast('error', err instanceof Error && err.message ? err.message : 'Bot-Update konnte nicht gestartet werden');
    } finally {
      setUpdatingBot(false);
    }
  }, [channel, onClose, toast]);

  const status = channelStatus !== 'error' ? channelStatus : null;
  const selected = status?.channels[channel] ?? null;
  // The channel choice appears only after a check found a different build in at least one channel.
  const showChoice = status !== null && status.defaultChoice !== null;
  // update / switch / install all lead to "install this build"; only the wording differs.
  const isBotUpdate = showChoice && selected !== null && selected.state !== 'current';
  const installLabel = selected?.state === 'switch' ? `Auf ${CHANNEL_LABEL[channel]} wechseln`
    : selected?.state === 'install' ? 'Diesen Build installieren'
    : 'Bot aktualisieren';
  const buildLabel = selected ? `${selected.commit ?? 'unbekannt'} ${formatBuildDate(selected.publishedAt)}` : '';

  const handleChannelChange = useCallback((next: BotChannel) => {
    setChannel(next);
    setCompatResult(null);
    setUpdateDone(null);
  }, []);
  const canUpdateBot = compatResult !== null &&
    (compatResult.overallStatus !== 'error' ||
      (compatResult.commands.length === 0 && compatResult.flags.length === 0));

  const compatHasIssues = compatResult !== null && (
    compatResult.commands.some((c) => c.status !== 'ok') ||
    compatResult.flags.some((f) => f.status !== 'ok') ||
    (compatResult.schemas?.some((s) => s.status !== 'ok') ?? false)
  );

  const device = useDeviceInstall();
  const appMode = device.installed ? 'Installiert' : !device.secure ? 'HTTPS fehlt' : 'Browser';

  const compatTone = compatResult?.overallStatus === 'ok' ? 'success' : compatResult?.overallStatus === 'warning' ? 'warning' : 'danger';
  const compatNoUpdate = compatResult?.overallStatus === 'error' &&
    (compatResult.commands.length > 0 || compatResult.flags.length > 0 || (compatResult.schemas?.length ?? 0) > 0);
  // One entry per command, flag or schema field that is not ok, in the tone of its own status
  const pointTone = (status: string) => (status === 'warning' ? 'warning' : 'danger') as 'warning' | 'danger';
  const compatItems: NoticeItem[] = compatResult === null ? [] : [
    ...compatResult.commands.filter((c) => c.status !== 'ok').map((c) => ({
      tone: pointTone(c.status),
      text: <span key={c.command}><strong>{c.command}</strong> — {c.message}</span>,
    })),
    ...compatResult.flags.filter((f) => f.status !== 'ok').map((f) => ({
      tone: pointTone(f.status),
      text: <span key={`${f.command}-${f.flag}`}><strong>{f.command} {f.flag}</strong> — {f.message}</span>,
    })),
    ...(compatResult.schemas ?? []).filter((s) => s.status !== 'ok').map((s) => ({
      tone: pointTone(s.status),
      text: (
        <span key={`${s.schema}-${s.field}`}>
          <strong>{s.schema}.schema: {s.field}</strong> — {s.message}
          {s.detail && (
            <span className={styles.compatItemDetail}>
              {s.detail.type && <span>Typ: <code>{s.detail.type}</code></span>}
              {s.detail.enum && <span> | Werte: <code>{s.detail.enum.join(', ')}</code></span>}
              {s.detail.default !== undefined && <span> | Default: <code>{JSON.stringify(s.detail.default)}</code></span>}
            </span>
          )}
        </span>
      ),
    })),
  ];

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Über Kleinanzeigen Bot UI"
        description="Web-Interface für kleinanzeigen-bot"
        icon={
          <UiIcon name="info" size={null} />
        }
      >
        <ModalStack>

          {/* Version block */}
          <Notice
            tone="info"
            silent
            bordered
            compact
            extra={showChoice && (
              <div className={styles.channelChoice}>
                <Select
                  label="Bot-Version"
                  value={channel}
                  onChange={(e) => handleChannelChange(e.target.value as BotChannel)}
                  options={CHANNEL_OPTIONS}
                  disabled={updatingBot}
                />
                <FieldHint className={styles.channelHint}>ⓘ Vorschau enthält Fixes früher, kann aber instabil sein. Zurück auf Stabil geht jederzeit.</FieldHint>
              </div>
            )}
            actions={
              <>
                {isBotUpdate && !updateDone && compatResult === null ? (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={checkingCompat}
                    disabled={checkingCompat}
                    onClick={handleCheckCompat}
                  >
                    Kompatibilität prüfen
                  </Button>
                ) : isBotUpdate && !updateDone && canUpdateBot ? (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={updatingBot}
                    disabled={updatingBot}
                    onClick={handleUpdateBot}
                  >
                    {installLabel}
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={checkingAll}
                    disabled={checkingAll}
                    onClick={handleCheckAll}
                  >
                    Prüfen
                  </Button>
                )}
              </>
            }
          >
            <div className={styles.versionText}>
              <span>Bot: <strong>{botVersion ?? 'Wird geladen…'}</strong>{installedChannel && ` · ${CHANNEL_LABEL[installedChannel]}`}</span>
              <span>GUI: <strong>v{process.env.NEXT_PUBLIC_APP_VERSION}</strong></span>
              {legacyInactiveIds && (
                <span>Kompatibilitätsmodus: Bot älter als d211ca4 – inaktive Anzeigen werden für Aktionen per ID kurz aktiviert. Bot aktualisieren beendet ihn.</span>
              )}
            </div>
          </Notice>

          {/* App mode of this device; the link opens the feature list on the „Profil“ page */}
          <Notice tone="info" silent bordered compact actions={<TextLink href={`/account#${DEVICE_APP_SECTION_ID}`} onClick={onClose}>Funktionen auf diesem Gerät</TextLink>}>
            App-Modus: <strong>{appMode}</strong>
          </Notice>

          {lowDisk !== null && (
            <Notice tone="warning" compact>{lowDiskHint(formatBytes(lowDisk))}</Notice>
          )}

          {storeWarnings.map((text) => (
            <Notice key={text} tone="warning" compact>{text}</Notice>
          ))}

          {/* Bot channel result */}
          {channelStatus === 'error' && (
            <Notice tone="info" silent bordered compact>
              Bot-Prüfung fehlgeschlagen – {channelError ?? 'GitHub nicht erreichbar.'}
            </Notice>
          )}
          {status && !showChoice && !updateDone && (
            <Notice tone="info" silent bordered compact>
              ✓ Bot aktuell – weder Stabil noch Vorschau haben einen anderen Build.
            </Notice>
          )}
          {showChoice && selected?.state === 'current' && !updateDone && (
            <Notice tone="info" silent bordered compact>
              ✓ Der installierte Bot entspricht dem {CHANNEL_LABEL[channel]}-Build {buildLabel}.
            </Notice>
          )}
          {showChoice && selected?.state === 'update' && !updateDone && (
            <Notice tone="info" compact>Neuer {CHANNEL_LABEL[channel]}-Build verfügbar: {buildLabel}</Notice>
          )}
          {showChoice && selected?.state === 'switch' && !updateDone && status?.installedChannel && (
            <Notice tone="warning" compact>
              Wechsel von {CHANNEL_LABEL[status.installedChannel]} auf {CHANNEL_LABEL[channel]}: Build {buildLabel}. Das kann ein älterer Stand sein als der installierte.
            </Notice>
          )}
          {showChoice && selected?.state === 'install' && !updateDone && (
            <Notice tone="info" compact>
              {botVersion === 'Nicht verfügbar'
                ? 'Es ist kein Bot installiert.'
                : 'Der installierte Build gehört zu keinem aktuellen Kanal (älterer Stand).'}{' '}{CHANNEL_LABEL[channel]}-Build {buildLabel} ist verfügbar.
            </Notice>
          )}
          {updateDone && (
            <Notice tone="success" compact>Bot erfolgreich aktualisiert auf {updateDone}</Notice>
          )}

          {/* Compat result */}
          {compatResult && !updateDone && (
            <Notice tone={compatTone} compact title={compatResult.summary} items={compatHasIssues ? compatItems : undefined}>
              {compatNoUpdate && compatHasIssues && 'Update nicht empfohlen — GUI muss zuerst angepasst werden.'}
            </Notice>
          )}

          {/* GUI update result */}
          {guiUpdateResult !== null && (
            guiUpdateResult.upToDate ? (
              <Notice tone="info" silent bordered compact>GUI bereits aktuell</Notice>
            ) : (
              <Notice tone="info" compact actions={<TextLink href={guiUpdateResult.releaseUrl} external>Details</TextLink>}>
                GUI-Update:{' '}
                <TextLink href={guiUpdateResult.releaseUrl} external>v{guiUpdateResult.latestVersion}</TextLink>
              </Notice>
            )
          )}

          {/* Footer */}
          <div className={styles.footer}>
            Powered by{' '}
            <a
              href="https://github.com/Second-Hand-Friends/kleinanzeigen-bot"
              target="_blank"
              rel="noopener noreferrer"
            >
              kleinanzeigen-bot
            </a>
            {' · '}
            <a
              href="https://github.com/bkd3sign/kleinanzeigen-bot-ui"
              target="_blank"
              rel="noopener noreferrer"
            >
              UI by BKD3sign
            </a>
          </div>
        </ModalStack>
      </Modal>

      {jobId && <JobOutputModal jobId={jobId} onClose={() => setJobId(null)} />}
    </>
  );
}
