'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useAiModels } from '@/lib/api/queries/system';
import { NoAccessState } from '@/components/shared/NoAccessState';
import { Input, Textarea, Select, Toggle, Button, PageContainer, PageLoader, Section, SectionToolbar, PageHeader, ActionDock, DockLabel, FieldHint, FieldLabel, useToast } from '@/components/ui';
import { AdMenuIcon, AD_MENU_ICONS } from '@/components/ads/adMenuIcons';
import { useOpenSections } from '@/hooks/useOpenSections';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';

import { useKleinanzeigenLoginReset } from '@/hooks/useKleinanzeigenLoginReset';
import { CarrierCard } from '@/components/shared/CarrierCard';
import { ShippingSizeCards } from '@/components/shared/ShippingSizeCards';
import { SHIPPING_SIZES } from '@/lib/shipping';
import type { AiModelOption } from '@/app/api/system/ai-models/route';
import { PublishLimitSection, type PublishLimitMeta, type StoredPublishLimit } from '@/components/settings/PublishLimitSection';
import { StorageSection } from '@/components/settings/StorageSection';
import { settingsSavedText } from '@/lib/publish-queue-text';
import styles from '@/styles/settingsForm.module.scss';

const MASKED_KEY = '••••••••';

interface ConfigData {
  deleting?: { after_delete?: string };
  publishing?: Record<string, unknown>;
  download?: Record<string, unknown>;
  ai?: Record<string, unknown>;
  diagnostics?: Record<string, unknown>;
  browser?: Record<string, unknown>;
  timeouts?: Record<string, unknown>;
  publish_limit?: StoredPublishLimit;
  publish_limit_meta?: PublishLimitMeta;
}

const PATH_RENAMING_OPTIONS = [
  { value: 'TEMPLATE_MATCH', label: 'Pfade synchron halten (empfohlen)' },
  { value: 'OFF', label: 'Aus (Pfade nie umbenennen)' },
];

const DELETE_OLD_ADS_OPTIONS = [
  { value: 'AFTER_PUBLISH', label: 'Nach dem Veröffentlichen (empfohlen)' },
  { value: 'BEFORE_PUBLISH', label: 'Vor dem Veröffentlichen' },
  { value: 'NEVER', label: 'Nie' },
];

const PACKAGE_SELECTION_OPTIONS = [
  { value: 'MANUAL', label: 'Manuell im Browser wählen' },
  { value: 'BASIS', label: 'Kostenloses Basis-Paket automatisch' },
];

const AFTER_DELETE_OPTIONS = [
  { value: 'NONE', label: 'Nichts (YAML unverändert)' },
  { value: 'RESET', label: 'Zurücksetzen (als neu einstellbar)' },
  { value: 'DISABLE', label: 'Deaktivieren (active: false)' },
];

// timeouts.multiplier of the bot: stretches every bot timeout (page load, image upload, login).
const TIMEOUT_FACTOR_OPTIONS = [
  { value: '1', label: '1× – Standard des Bots' },
  { value: '1.5', label: '1,5×' },
  { value: '2', label: '2× – langsamer Rechner' },
  { value: '3', label: '3× – sehr langsam (NAS, kleine VM)' },
  { value: '5', label: '5× – nur bei anhaltenden Zeitüberschreitungen' },
];

const SETTINGS_SECTIONS = ['publishing', 'publish_limit', 'deleting', 'download', 'ai', 'browser', 'diagnostics', 'storage'] as const;

const BROWSER_MODE_LABELS: Record<'auto' | 'headless' | 'visible', string> = {
  auto: 'Auto',
  headless: 'Unsichtbar',
  visible: 'Sichtbar (VNC)',
};

/** Format one OpenRouter model as a dropdown option (id + prompt price per 1M tokens). */
function modelToOption(m: AiModelOption): { value: string; label: string } {
  const price = m.pricePromptPerM != null ? ` — $${m.pricePromptPerM.toFixed(2)}/M` : '';
  return { value: m.id, label: `${m.id}${price}` };
}

/**
 * Build the Select options for a model field: recommended subset by default, full
 * list when showAll is on. Falls back to the full pool if no model is flagged
 * recommended, and always keeps the currently-saved value selectable.
 */
function buildModelOptions(
  models: AiModelOption[],
  visionOnly: boolean,
  showAll: boolean,
  current: string,
): { value: string; label: string }[] {
  const pool = visionOnly ? models.filter((m) => m.vision) : models;
  const base = showAll
    ? pool
    : pool.filter((m) => (visionOnly ? m.recommendedVision : m.recommendedText));
  const list = base.length ? base : pool;
  const options = list.map(modelToOption);
  if (current && !options.some((o) => o.value === current)) {
    options.unshift({ value: current, label: `${current} (aktuell)` });
  }
  return options;
}

export default function SettingsPage() {
  const { toast } = useToast();
  const loginReset = useKleinanzeigenLoginReset();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Publishing — keep the raw object to preserve unknown sibling keys on write.
  const [publishingConfig, setPublishingConfig] = useState<Record<string, unknown>>({});
  const [pathRenaming, setPathRenaming] = useState('TEMPLATE_MATCH');
  const [deleteOldAds, setDeleteOldAds] = useState('AFTER_PUBLISH');
  const [deleteOldAdsByTitle, setDeleteOldAdsByTitle] = useState(true);
  const [packageSelection, setPackageSelection] = useState('MANUAL');

  // Deleting
  const [afterDelete, setAfterDelete] = useState('NONE');

  // Download — raw object preserves siblings (e.g. dir) on write.
  const [downloadConfig, setDownloadConfig] = useState<Record<string, unknown>>({});
  const [folderTemplate, setFolderTemplate] = useState('ad_{id}_{title}');
  const [adFileTemplate, setAdFileTemplate] = useState('ad_{id}');
  const [renameExisting, setRenameExisting] = useState(false);
  const [includeAllShipping, setIncludeAllShipping] = useState(false);
  const [excludedShipping, setExcludedShipping] = useState<string[]>([]);
  const [activeExclSize, setActiveExclSize] = useState<string | null>(null);
  const [preserveLocal, setPreserveLocal] = useState(true);
  const [folderMaxLength, setFolderMaxLength] = useState('100');

  // AI — raw object preserves siblings (referer, app_name) on write.
  const [aiConfig, setAiConfig] = useState<Record<string, unknown>>({});
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiModelVision, setAiModelVision] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiPromptVision, setAiPromptVision] = useState('');
  const [showAllModels, setShowAllModels] = useState(false);

  // Browser — raw object preserves siblings (arguments, binary_location, …) on write.
  const [browserConfig, setBrowserConfig] = useState<Record<string, unknown>>({});
  const [browserMode, setBrowserMode] = useState<'auto' | 'headless' | 'visible'>('auto');

  // Timeouts — raw object preserves the bot's per-step timeouts on write; we only own `multiplier`.
  const [timeoutsConfig, setTimeoutsConfig] = useState<Record<string, unknown>>({});
  const [timeoutFactor, setTimeoutFactor] = useState('1');

  // Publish limit — null while the server did not deliver it; `meta` carries read-only server facts.
  const [publishLimit, setPublishLimit] = useState<StoredPublishLimit | null>(null);
  const [savedPublishLimit, setSavedPublishLimit] = useState<StoredPublishLimit | null>(null);
  const [publishLimitMeta, setPublishLimitMeta] = useState<PublishLimitMeta | null>(null);
  // A hand-edited factor outside the list (e.g. 2.5) stays selectable.
  const timeoutFactorOptions = useMemo(() => (
    TIMEOUT_FACTOR_OPTIONS.some((o) => o.value === timeoutFactor)
      ? TIMEOUT_FACTOR_OPTIONS
      : [...TIMEOUT_FACTOR_OPTIONS, { value: timeoutFactor, label: `${timeoutFactor.replace('.', ',')}× – eigener Wert` }]
  ), [timeoutFactor]);


  // Diagnostics — raw object preserves siblings (capture_log_copy, output_dir, …) on write.
  const [diagnosticsConfig, setDiagnosticsConfig] = useState<Record<string, unknown>>({});
  const [captureLoginDetection, setCaptureLoginDetection] = useState(false);
  const [capturePublish, setCapturePublish] = useState(false);
  const [captureLogCopy, setCaptureLogCopy] = useState(false);
  const [timingCollection, setTimingCollection] = useState(false);

  const sections = useOpenSections();

  // One serialization of every field the form owns (the PUT payload shape; `excluded_shipping_options` sorted
  // so a re-toggled order is no change). The baseline is taken after the GET filled the form and after every save.
  const snapshot = useMemo(() => JSON.stringify({
    after_delete: afterDelete,
    publishing: {
      ...publishingConfig,
      local_path_renaming: { ...((publishingConfig.local_path_renaming as Record<string, unknown>) ?? {}), mode: pathRenaming },
      delete_old_ads: deleteOldAds,
      delete_old_ads_by_title: deleteOldAds === 'BEFORE_PUBLISH' && deleteOldAdsByTitle,
      package_selection: packageSelection,
    },
    download: {
      ...downloadConfig,
      folder_name_template: folderTemplate,
      ad_file_name_template: adFileTemplate,
      rename_existing_folders: renameExisting,
      include_all_matching_shipping_options: includeAllShipping,
      excluded_shipping_options: [...excludedShipping].sort(),
      preserve_local_settings: preserveLocal,
      folder_name_max_length: parseInt(folderMaxLength) || 100,
    },
    ai: { ...aiConfig, api_key: aiApiKey, model: aiModel, model_vision: aiModelVision, prompt: aiPrompt, prompt_vision: aiPromptVision },
    diagnostics: {
      ...diagnosticsConfig,
      capture_log_copy: captureLogCopy,
      timing_collection: timingCollection,
      capture_on: { ...((diagnosticsConfig.capture_on as Record<string, unknown>) ?? {}), login_detection: captureLoginDetection, publish: capturePublish },
    },
    browser: { ...browserConfig, mode: browserMode },
    timeouts: { ...timeoutsConfig, multiplier: Number(timeoutFactor) },
    ...(publishLimit ? { publish_limit: publishLimit } : {}),
  }), [afterDelete, publishingConfig, pathRenaming, deleteOldAds, deleteOldAdsByTitle, packageSelection, downloadConfig, folderTemplate, adFileTemplate, renameExisting, includeAllShipping, excludedShipping, preserveLocal, folderMaxLength, aiConfig, aiApiKey, aiModel, aiModelVision, aiPrompt, aiPromptVision, diagnosticsConfig, captureLoginDetection, capturePublish, captureLogCopy, timingCollection, browserConfig, browserMode, timeoutsConfig, timeoutFactor, publishLimit]);

  const [baseline, setBaseline] = useState('');
  // The ref keeps the current snapshot readable from the save handler without re-creating it.
  const snapshotRef = useRef('');
  snapshotRef.current = snapshot;
  // The GET fills every field (loading flips false afterwards); the baseline is the snapshot of that filled form.
  useEffect(() => { if (!loading) setBaseline(snapshotRef.current); }, [loading]); // once per load
  // Dirty: any field differs from the baseline (taken after loading and after saving).
  const isDirty = snapshot !== baseline;
  useLeaveGuard(isDirty, { title: 'Änderungen verwerfen?', message: 'Deine Einstellungen auf dieser Seite sind noch nicht gespeichert.' });

  const toggleExcludedShipping = useCallback((id: string) => {
    setExcludedShipping((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const { data: aiModelsData } = useAiModels(isAdmin);
  const models = useMemo(() => aiModelsData?.models ?? [], [aiModelsData]);
  const modelsAvailable = models.length > 0;
  const textModelOptions = useMemo(() => buildModelOptions(models, false, showAllModels, aiModel), [models, showAllModels, aiModel]);
  const visionModelOptions = useMemo(() => buildModelOptions(models, true, showAllModels, aiModelVision), [models, showAllModels, aiModelVision]);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    api.get<ConfigData>('/api/system/config')
      .then((data) => {
        setAfterDelete((data.deleting?.after_delete as string) ?? 'NONE');

        const publishing = data.publishing ?? {};
        setPublishingConfig(publishing);
        setPathRenaming(((publishing.local_path_renaming as Record<string, unknown>)?.mode as string) ?? 'TEMPLATE_MATCH');
        setDeleteOldAds((publishing.delete_old_ads as string) ?? 'AFTER_PUBLISH');
        setDeleteOldAdsByTitle(publishing.delete_old_ads_by_title !== false);
        setPackageSelection((publishing.package_selection as string) ?? 'MANUAL');

        const download = data.download ?? {};
        setDownloadConfig(download);
        setFolderTemplate((download.folder_name_template as string) ?? 'ad_{id}_{title}');
        setAdFileTemplate((download.ad_file_name_template as string) ?? 'ad_{id}');
        setRenameExisting(!!download.rename_existing_folders);
        setIncludeAllShipping(!!download.include_all_matching_shipping_options);
        setExcludedShipping(Array.isArray(download.excluded_shipping_options) ? (download.excluded_shipping_options as string[]) : []);
        setPreserveLocal(download.preserve_local_settings !== false);
        setFolderMaxLength(String(download.folder_name_max_length ?? 100));

        const ai = data.ai ?? {};
        setAiConfig(ai);
        setAiApiKey((ai.api_key as string) ?? '');
        setAiModel((ai.model as string) ?? '');
        setAiModelVision((ai.model_vision as string) ?? '');
        setAiPrompt((ai.prompt as string) ?? '');
        setAiPromptVision((ai.prompt_vision as string) ?? '');

        const browser = data.browser ?? {};
        setBrowserConfig(browser);
        const rawMode = browser.mode as string;
        setBrowserMode(rawMode === 'headless' || rawMode === 'visible' ? rawMode : 'auto');

        const timeouts = data.timeouts ?? {};
        setTimeoutsConfig(timeouts);
        const multiplier = Number(timeouts.multiplier);
        setTimeoutFactor(Number.isFinite(multiplier) && multiplier > 0 ? String(multiplier) : '1');

        const diagnostics = data.diagnostics ?? {};
        setDiagnosticsConfig(diagnostics);
        const captureOn = (diagnostics.capture_on as Record<string, unknown>) ?? {};
        setCaptureLoginDetection(!!captureOn.login_detection);
        setCapturePublish(!!captureOn.publish);
        setCaptureLogCopy(!!diagnostics.capture_log_copy);
        setTimingCollection(!!diagnostics.timing_collection);

        if (data.publish_limit && data.publish_limit_meta) {
          setSavedPublishLimit(data.publish_limit);
          setPublishLimit(data.publish_limit);
          setPublishLimitMeta(data.publish_limit_meta);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isAdmin]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      const result: { started?: number } = await api.put('/api/system/config', {
        deleting: { after_delete: afterDelete },
        publishing: {
          ...publishingConfig,
          // Nested-spread so any sibling keys the bot stores under
          // local_path_renaming survive — we only own the `mode`.
          local_path_renaming: {
            ...((publishingConfig.local_path_renaming as Record<string, unknown>) ?? {}),
            mode: pathRenaming,
          },
          delete_old_ads: deleteOldAds,
          // The "by title" lookup only applies to BEFORE_PUBLISH; never persist a
          // stale true when the strategy changed and its toggle is hidden.
          delete_old_ads_by_title: deleteOldAds === 'BEFORE_PUBLISH' && deleteOldAdsByTitle,
          package_selection: packageSelection,
        },
        download: {
          ...downloadConfig,
          folder_name_template: folderTemplate,
          ad_file_name_template: adFileTemplate,
          rename_existing_folders: renameExisting,
          include_all_matching_shipping_options: includeAllShipping,
          excluded_shipping_options: excludedShipping,
          preserve_local_settings: preserveLocal,
          folder_name_max_length: parseInt(folderMaxLength) || 100,
        },
        ai: {
          ...aiConfig,
          api_key: aiApiKey,
          model: aiModel,
          model_vision: aiModelVision,
          prompt: aiPrompt,
          prompt_vision: aiPromptVision,
        },
        diagnostics: {
          ...diagnosticsConfig,
          capture_log_copy: captureLogCopy,
          timing_collection: timingCollection,
          capture_on: {
            ...((diagnosticsConfig.capture_on as Record<string, unknown>) ?? {}),
            login_detection: captureLoginDetection,
            publish: capturePublish,
          },
        },
        // Spread siblings so unknown browser keys (arguments, binary_location, …)
        // survive a round-trip through the settings form.
        browser: { ...browserConfig, mode: browserMode },
        timeouts: { ...timeoutsConfig, multiplier: Number(timeoutFactor) },
        ...(publishLimit ? { publish_limit: publishLimit } : {}),
      });
      toast('success', settingsSavedText(result.started));
      if (publishLimit) setSavedPublishLimit(publishLimit);
      // The saved state is the new baseline; the leave guard passes until the next edit.
      setBaseline(snapshotRef.current);
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  }, [afterDelete, publishingConfig, pathRenaming, deleteOldAds, deleteOldAdsByTitle, packageSelection, downloadConfig, folderTemplate, adFileTemplate, renameExisting, includeAllShipping, excludedShipping, preserveLocal, folderMaxLength, aiConfig, aiApiKey, aiModel, aiModelVision, aiPrompt, aiPromptVision, diagnosticsConfig, captureLoginDetection, capturePublish, captureLogCopy, timingCollection, browserConfig, browserMode, timeoutsConfig, timeoutFactor, publishLimit, toast]);

  if (!isAdmin) {
    return <NoAccessState message="Diese Einstellungen gelten für alle Workspaces und sind nur für Administratoren zugänglich." />;
  }

  if (loading) {
    return <PageLoader />;
  }

  return (
    <PageContainer width="subpage" className="animFadeIn">
      <PageHeader
        eyebrow="Einstellungen & System"
        title="Globale Einstellungen"
        subtitle="Bot-weite Standardwerte — gelten für alle Workspaces."
      />

      <SectionToolbar
        count={SETTINGS_SECTIONS.length}
        note="Nur für Administratoren"
        onOpenAll={() => sections.setOpen(SETTINGS_SECTIONS)}
        onCloseAll={() => sections.setOpen([])}
      />
      <div className={styles.form}>
        <Section icon="publish" title="Veröffentlichung" desc="Verhalten beim Einstellen und Neu-Veröffentlichen von Anzeigen." meta={`${deleteOldAds === 'BEFORE_PUBLISH' ? 4 : 3} Parameter`} open={sections.isOpen('publishing')} onToggle={() => sections.toggle('publishing')}>
          <Select
            label={<>Alte Anzeigen löschen <InfoTip text="Beim Neu-Veröffentlichen vergibt Kleinanzeigen eine neue ID. Nach dem Veröffentlichen: Die alte Anzeige wird gelöscht, sobald die neue online ist (empfohlen, kein Doppel). Vor dem Veröffentlichen: Erst löschen, dann neu einstellen. Nie: Alte Anzeigen bleiben bestehen (Gefahr von Duplikaten)." /></>}
            options={DELETE_OLD_ADS_OPTIONS}
            value={deleteOldAds}
            onChange={(e) => setDeleteOldAds(e.target.value)}
          />
          {deleteOldAds === 'BEFORE_PUBLISH' && (
            <Toggle label={<>Alte Anzeigen per Titel finden <InfoTip text="Findet die zu löschende alte Anzeige anhand des Titels statt der ID. Wirkt nur mit der Option Vor dem Veröffentlichen. Nützlich, wenn die alte ID nicht mehr bekannt ist." /></>} checked={deleteOldAdsByTitle} onChange={setDeleteOldAdsByTitle} />
          )}
          <Select
            label={<>Lokale Pfade synchron halten <InfoTip text="Beim Neu-Veröffentlichen vergibt Kleinanzeigen eine neue Anzeigen-ID. Synchron halten benennt dann die lokalen Datei- und Ordnernamen automatisch auf die neue ID um, sodass sie zur Kleinanzeigen-ID passen. Es wird nur der ID-Teil ersetzt — manuell vergebene Titel bleiben erhalten, und Namen, die nicht zu deinen Download-Vorlagen passen, werden nicht angefasst. Aus lässt die Pfade unverändert, die alte ID bleibt dann im Namen." /></>}
            options={PATH_RENAMING_OPTIONS}
            value={pathRenaming}
            onChange={(e) => setPathRenaming(e.target.value)}
          />
          <Select
            label={<>Paketauswahl <InfoTip text="Bei Immobilien, Autos und Motorrädern fragt Kleinanzeigen vor dem Einstellen nach einem Anzeigenpaket. Manuell: Du wählst das Paket selbst im Browser – das geht nur bei sichtbarem Browser über „Chrome öffnen“, im Headless-Lauf bricht der Bot für diese Anzeigen ab. Basis: Der Bot wählt automatisch das kostenlose Basis-Paket und bricht ab, falls es nicht eindeutig kostenlos ist." /></>}
            options={PACKAGE_SELECTION_OPTIONS}
            value={packageSelection}
            onChange={(e) => setPackageSelection(e.target.value)}
          />
        </Section>

        {publishLimit && publishLimitMeta && (
          <PublishLimitSection
            value={publishLimit}
            saved={savedPublishLimit ?? publishLimit}
            onChange={setPublishLimit}
            meta={publishLimitMeta}
            open={sections.isOpen('publish_limit')}
            onToggle={() => sections.toggle('publish_limit')}
          />
        )}

        <Section icon="trash" title="Löschen" desc="Verhalten nach dem Löschen einer Anzeige per delete-Befehl." meta={AFTER_DELETE_OPTIONS.find((o) => o.value === afterDelete)?.label} open={sections.isOpen('deleting')} onToggle={() => sections.toggle('deleting')}>
          <Select
            label={<>Nach dem Löschen <InfoTip text="Was soll nach dem Löschen einer Anzeige passieren? Nichts: Die Anzeige bleibt unverändert gespeichert. Zurücksetzen: Sie wird beim nächsten Publish wie eine neue Anzeige behandelt. Deaktivieren: Sie wird nicht mehr automatisch eingestellt, bis du sie manuell reaktivierst." /></>}
            options={AFTER_DELETE_OPTIONS}
            value={afterDelete}
            onChange={(e) => setAfterDelete(e.target.value)}
          />
        </Section>

        <Section icon="download" title="Download" desc="Verhalten beim Herunterladen von Anzeigen (download-Befehl)." meta={`Vorlage: ${folderTemplate || '–'}`} open={sections.isOpen('download')} onToggle={() => sections.toggle('download')}>
          <Input label={<>Ordnername-Vorlage <InfoTip text="Vorlage für heruntergeladene Anzeigen-Ordner. Platzhalter {id} (Pflicht) und {title} (optional). Text außerhalb der Platzhalter wird wörtlich übernommen. Beispiel: ad_{id}_{title}" /></>} value={folderTemplate} onChange={(e) => setFolderTemplate(e.target.value)} placeholder="ad_{id}_{title}" />
          <Input label={<>Dateiname-Vorlage <InfoTip text="Vorlage für die heruntergeladene YAML-Datei und den Bild-Prefix. Platzhalter {id} (Pflicht) und {title} (optional). Beispiel: ad_{id}" /></>} value={adFileTemplate} onChange={(e) => setAdFileTemplate(e.target.value)} placeholder="ad_{id}" />
          <Input label={<>Max. Ordnernamen-Länge <InfoTip text="Maximale Länge für heruntergeladene Ordnernamen (10–255, Standard 100). Begrenzt nicht die Dateinamen." /></>} type="number" min="10" max="255" value={folderMaxLength} onChange={(e) => setFolderMaxLength(e.target.value)} />
          <Toggle label={<>Bestehende Ordner umbenennen <InfoTip text="Benennt bestehende Ordner ohne Titel beim erneuten Download um, sodass sie den Titel enthalten." /></>} checked={renameExisting} onChange={setRenameExisting} />
          <Toggle label={<>Lokale Einstellungen erhalten <InfoTip text="Bewahrt lokale Werte (Preisreduktion, Republication-Intervall, Repost-/Reduktions-Zähler, Online-Status und Ablaufdatum aus sync-status) beim erneuten Download einer bereits gespeicherten Anzeige. Nützlich, um Live-Änderungen zu übernehmen ohne lokale Konfiguration zu verlieren." /></>} checked={preserveLocal} onChange={setPreserveLocal} />
          <Toggle label={<>Alle passenden Versandoptionen <InfoTip text="Wenn aktiv, werden alle zur Paketgröße passenden Versandoptionen übernommen statt nur der günstigsten." /></>} checked={includeAllShipping} onChange={setIncludeAllShipping} />
          <div>
            <FieldLabel>Ausgeschlossene Versandoptionen <InfoTip text="Aktivierte Optionen werden beim Download nie übernommen — auch wenn sie zur Paketgröße passen. Nützlich, wenn du z.B. keinen Hermes-Shop in der Nähe hast. Es lassen sich nur Optionen aus EINER Größengruppe kombinieren (S, M oder L)." /></FieldLabel>
            {(() => {
              const summary = SHIPPING_SIZES
                .map((s) => ({
                  label: s.label,
                  names: s.carriers.filter((c) => excludedShipping.includes(c.value)).map((c) => c.name),
                }))
                .filter((g) => g.names.length > 0);
              return (
                <FieldHint className={styles.exclSummary}>
                  {summary.length > 0
                    ? summary.map((g) => (
                        <span key={g.label}>
                          <strong>{g.label}:</strong> {g.names.join(', ')}
                        </span>
                      ))
                    : 'Noch keine Versandoption ausgeschlossen.'}
                </FieldHint>
              );
            })()}
            <div className={styles.exclSizes}>
              <ShippingSizeCards
                options={SHIPPING_SIZES.map((s) => ({ id: s.id, label: s.label, example: s.example }))}
                activeId={activeExclSize}
                onSelect={(id) => setActiveExclSize((prev) => (prev === id ? null : id))}
              />
            </div>
            {SHIPPING_SIZES.filter((s) => s.id === activeExclSize).map((group) => (
              <div key={group.id} className={styles.optionGroup}>
                {group.carriers.map((c) => (
                  <CarrierCard
                    key={c.value}
                    name={c.name}
                    detail={c.detail}
                    tracking={c.tracking}
                    price={c.price}
                    checked={excludedShipping.includes(c.value)}
                    onToggle={() => toggleExcludedShipping(c.value)}
                  />
                ))}
              </div>
            ))}
          </div>
        </Section>

        <Section icon="sparkle" title="KI" desc="OpenRouter-Zugang und Prompts für die KI-Anzeigenerstellung." meta={aiApiKey ? 'Key hinterlegt' : 'Kein Key'} open={sections.isOpen('ai')} onToggle={() => sections.toggle('ai')}>
          <div className={styles.row}>
            <Input
              label={<>OpenRouter API-Key <InfoTip text="API-Key von openrouter.ai für alle KI-Funktionen (Anzeigentexte, Bildanalyse, KI-Nachrichten). Gilt für alle Workspaces. Wird verschlüsselt gespeichert und nie im Klartext angezeigt." /></>}
              type="password"
              value={aiApiKey}
              onChange={(e) => setAiApiKey(e.target.value)}
              onFocus={() => { if (aiApiKey === MASKED_KEY) setAiApiKey(''); }}
              placeholder="sk-or-…"
            />
            {modelsAvailable && (
              <Toggle fieldLabel="Modellauswahl" label={<>Alle Modelle anzeigen <InfoTip text="Standardmäßig wird eine kuratierte Auswahl gängiger, günstiger Modelle gezeigt. Aktiviere dies, um die komplette OpenRouter-Liste (340 Modelle) zu durchsuchen." /></>} checked={showAllModels} onChange={setShowAllModels} />
            )}
          </div>
          <div className={styles.row}>
            {modelsAvailable ? (
              <>
                <Select label={<>Text-Modell <InfoTip text="OpenRouter-Modell für Anzeigentexte. Preis = Prompt-Kosten pro 1 Mio. Tokens. Beispiel: openai/gpt-4.1-nano" /></>} options={textModelOptions} value={aiModel} onChange={(e) => setAiModel(e.target.value)} />
                <Select label={<>Vision-Modell <InfoTip text="OpenRouter-Modell für die Bildanalyse. Nur bildfähige Modelle werden gelistet. Beispiel: openai/gpt-4.1-mini" /></>} options={visionModelOptions} value={aiModelVision} onChange={(e) => setAiModelVision(e.target.value)} />
              </>
            ) : (
              <>
                <Input label={<>Text-Modell <InfoTip text="OpenRouter-Modell für Anzeigentexte. Beispiel: openai/gpt-4.1-nano" /></>} value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder="openai/gpt-4.1-nano" />
                <Input label={<>Vision-Modell <InfoTip text="OpenRouter-Modell für die Bildanalyse. Beispiel: openai/gpt-4.1-mini" /></>} value={aiModelVision} onChange={(e) => setAiModelVision(e.target.value)} placeholder="openai/gpt-4.1-mini" />
              </>
            )}
          </div>
          <Textarea label={<>Prompt (Anzeigentext) <InfoTip text="System-Prompt für die KI-Anzeigenerstellung. Steuert Stil, Struktur und Format der generierten Beschreibung." /></>} value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} rows={8} />
          <Textarea label={<>Prompt (Bildanalyse) <InfoTip text="System-Prompt für die Bildanalyse. Steuert, welche Artikelinformationen die KI aus hochgeladenen Bildern extrahiert." /></>} value={aiPromptVision} onChange={(e) => setAiPromptVision(e.target.value)} rows={6} />
        </Section>

        <Section icon="browser" title="Browser" desc="Modus und Wartezeiten des Browser-Bots." meta={BROWSER_MODE_LABELS[browserMode]} open={sections.isOpen('browser')} onToggle={() => sections.toggle('browser')}>
          <Select
            label={<>Browser-Modus <InfoTip text={`Auto (empfohlen): läuft unsichtbar; bei Login-Bedarf öffnet ein Anmelde-Fenster. Lehnt Kleinanzeigen den unsichtbaren Browser ab, wiederholt Auto den Job einmal sichtbar und startet danach 7 Tage lang direkt sichtbar.

Immer unsichtbar: läuft komplett im Hintergrund; bricht ab, wenn ein Login nötig ist.

Immer sichtbar: Der Bot öffnet für jeden Job ein eigenes Fenster zum Mitschauen (auf dem Server über „Chrome öffnen“); braucht mehr Leistung.`} /></>}
            options={[
              { value: 'auto', label: 'Auto (empfohlen)' },
              { value: 'headless', label: 'Immer unsichtbar (headless)' },
              { value: 'visible', label: 'Immer sichtbar (VNC)' },
            ]}
            value={browserMode}
            onChange={(e) => setBrowserMode(e.target.value as 'auto' | 'headless' | 'visible')}
          />
          <Select
            label={<>Zeitfaktor <InfoTip text="Verlängert alle Wartezeiten des Bots (Seitenladen, Bild-Upload, Login) um diesen Faktor. Hilft, wenn Jobs mit „Zeitüberschreitung“ oder „Page did not finish loading“ scheitern. Höhere Werte machen Läufe langsamer, aber stabiler." /></>}
            options={timeoutFactorOptions}
            value={timeoutFactor}
            onChange={(e) => setTimeoutFactor(e.target.value)}
          />
          {/* Action with its explanation as a footnote underneath */}
          <div className={styles.actionWithHint}>
            <Button variant="danger" size="sm" loading={loginReset.pending} onClick={() => { void loginReset.reset({ restart: false }); }}>
              Kleinanzeigen-Login zurücksetzen
            </Button>
            <FieldHint>
              Anmeldung bei Kleinanzeigen hängt oder klappt nicht mehr (z. B. „zu oft weitergeleitet“)? Das löscht die gespeicherte Anmeldung und die Login-Daten des Bot-Browsers, nicht den ganzen Browser. Danach einmal neu anmelden. Nicht möglich, solange ein Bot-Lauf aktiv ist.
            </FieldHint>
          </div>
        </Section>

        <Section icon="diagnose" title="Diagnose" desc="Fehlerdiagnose-Aufnahmen bei Bot-Problemen (Screenshots, HTML, JSON)." meta={`${[captureLoginDetection, capturePublish, timingCollection, captureLogCopy].filter(Boolean).length} von 4 aktiv`} open={sections.isOpen('diagnostics')} onToggle={() => sections.toggle('diagnostics')}>
          <Toggle label={<>Login-Erkennung aufzeichnen <InfoTip text="Erstellt Screenshot und HTML, wenn die Erkennung des Login-Status fehlschlägt. Hilft beim Debuggen von Login-Problemen." /></>} checked={captureLoginDetection} onChange={setCaptureLoginDetection} />
          <Toggle label={<>Veröffentlichung aufzeichnen <InfoTip text="Erstellt Screenshot, HTML und JSON, wenn das Veröffentlichen einer Anzeige fehlschlägt. Hilft bei der Fehlersuche." /></>} checked={capturePublish} onChange={setCapturePublish} />
          <Toggle label={<>Timeout-Timing erfassen <InfoTip text="Sammelt lokale Timeout-Zeitdaten und schreibt sie in die Diagnose-JSON. Nützlich zum Troubleshooting und Feinjustieren von Timeouts." /></>} checked={timingCollection} onChange={setTimingCollection} />
          <Toggle label={<>Log-Kopie in Diagnose <InfoTip text="Kopiert beim Erstellen einer Diagnose-Aufnahme die komplette Bot-Logdatei mit hinein. Kann Log-Inhalte duplizieren, hilft aber bei der Fehlersuche." /></>} checked={captureLogCopy} onChange={setCaptureLogCopy} />
        </Section>

        <StorageSection admin open={sections.isOpen('storage')} onToggle={() => sections.toggle('storage')} />
      </div>

      <ActionDock status="Gilt für alle Workspaces">
        <Button variant="darkPrimary" size="sm" onClick={handleSave} loading={saving} aria-label="Einstellungen speichern" title="Einstellungen speichern">
          {!saving && <AdMenuIcon paths={AD_MENU_ICONS.Vorlage} />}
          <DockLabel>Einstellungen speichern</DockLabel>
        </Button>
      </ActionDock>
    </PageContainer>
  );
}
